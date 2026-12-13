using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public sealed class BilingualGroceryPostgresTests(ITestOutputHelper output)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Guid Onion = Guid.Parse("ac9818ee-4c30-4f91-a4ea-0aa4fc7265ee");
    private static readonly DateOnly Monday = new(2026, 10, 12);

    internal Task WithHousehold(Func<TestWebApplicationFactory, Task> check, bool seedPlans = true) => new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
    {
        var provider = new Mock<IChatClient>(MockBehavior.Strict);
        var network = new Mock<IHttpClientFactory>(MockBehavior.Strict);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(new DeploymentCalendarIntegrationTests.CalendarClock(), new()
        { ["Calendar:TimeZone"] = "America/Toronto", ["Tests:PostgresConnectionString"] = settings.ConnectionString, ["Tests:LocalRecipeStore"] = "true" },
            configureServices: registrations =>
            {
                registrations.RemoveAll<IChatClient>();
                registrations.AddSingleton(provider.Object);
                registrations.RemoveAll<IHttpClientFactory>();
                registrations.AddSingleton(network.Object);
            });
        if (seedPlans) await TomorrowPushPostgresTests.Seed(factory);
        using (var scope = factory.Services.CreateScope())
        {
            var bytes = BoundedVocabularyInput.Bytes();
            await scope.ServiceProvider.GetRequiredService<FoodVocabularyStore>().PublishReviewedAsync(bytes, null, Guid.NewGuid(), "test-review:native-grocery-consumers");
            if (!seedPlans)
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                db.SupperServings.AddRange(Enumerable.Range(0, 7).Select(day =>
                    new SupperServing { Date = Monday.AddDays(day), OverrideServings = 4 }));
                await db.SaveChangesAsync();
            }
        }
        await check(factory);
        Assert.Empty(provider.Invocations);
        Assert.Empty(network.Invocations);
    });

    private static async Task<Guid> SeedMapped(TestWebApplicationFactory factory, string name, string amount = "1", string unit = "g", RecipePackageDto? package = null)
    {
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<RecipeDbContext>();
        var id = Guid.NewGuid();
        var revision = Guid.NewGuid().ToString("N");
        var row = new RecipeIngredientLineDto
        {
            Id = Guid.NewGuid(),
            Description = name,
            Amount = QuantityMath.Parse(amount),
            AmountText = amount,
            Unit = new(unit, null),
            Scaling = "proportional",
            Package = package,
            Shopping = new(name, null, null),
            Provenance = new("source", revision, [])
        };
        var source = JsonSerializer.Serialize(new
        {
            name,
            recipeYield = "4 servings",
            recipeIngredient = new[] { StructuredRecipeContentStore.Render(row) },
            supply = new[] { new { name, requiredQuantity = new { value = double.Parse(amount, System.Globalization.CultureInfo.InvariantCulture), unitText = unit } } }
        }, Json);
        var content = new StructuredRecipeContent(2, Guid.NewGuid().ToString("N"), revision, 4, [row], []);
        var mapped = FoodMappingQualification.Prepare(new(id, content, source), await services.GetRequiredService<FoodVocabularyStore>().CaptureAuthorityAsync(null), Guid.NewGuid());
        Assert.NotNull(Assert.Single(mapped.Export.Content.IngredientLines).Shopping.FoodId);
        db.Recipes.Add(new()
        {
            Id = id,
            Name = name,
            Servings = 4,
            IsReady = true,
            StructuredContent = JsonSerializer.Serialize(mapped.Export.Content, Json),
            FoodMappingEvidence = mapped.Evidence,
            RawMetadata = source,
            Ingredients = JsonSerializer.Serialize(new[] { StructuredRecipeContentStore.Render(row) }),
            CreatedAt = services.GetRequiredService<IClock>().UtcNow,
            UpdatedAt = services.GetRequiredService<IClock>().UtcNow
        });
        await db.SaveChangesAsync();
        return id;
    }

    internal static async Task Assign(TestWebApplicationFactory factory, Guid id, int day)
    {
        using var client = factory.CreateAuthenticatedClient();
        using var response = await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Monday:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = day, recipeId = id });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    internal static async Task<WeeklyPlan> Plan(TestWebApplicationFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().WeeklyPlans.AsNoTracking().SingleAsync(x => x.WeekStartDate == Monday);
    }

    [PostgresFact]
    public Task FoodCategoryCorrection_RevisionRaceKeepsOneWinnerPrivateAliasesAndExtraOccurrence() => WithHousehold(async factory =>
    {
        var en = await SeedMapped(factory, "onion"); var fr = await SeedMapped(factory, "oignon");
        await Assign(factory, en, 0); await Assign(factory, fr, 1);
        Guid extraId;
        using (var setup = factory.Services.CreateScope())
        {
            var db = setup.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.IngredientCategories.AddRange(new IngredientCategory { NormalizedKey = "onion", GrocerySection = "Pantry", Source = "manual" },
                new IngredientCategory { NormalizedKey = "oignon", GrocerySection = "Produce", Source = "manual" });
            extraId = Guid.NewGuid();
            db.GroceryExtraOccurrences.Add(GroceryExtraOccurrence.Create(extraId, extraId, Monday, "onion", "onion", "Frozen", setup.ServiceProvider.GetRequiredService<IClock>().UtcNow));
            await db.SaveChangesAsync();
            await setup.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(Monday, default);
        }
        using var first = factory.CreateAuthenticatedClient(); using var second = factory.CreateAuthenticatedClient();
        using var initial = await first.PatchAsJsonAsync($"/api/foods/{Onion}/category", new { grocerySection = "Bakery", expectedCategoryRevision = (string?)null });
        Assert.Equal(HttpStatusCode.NoContent, initial.StatusCode);
        string revision;
        using (var read = factory.Services.CreateScope()) revision = (await read.ServiceProvider.GetRequiredService<RecipeDbContext>().HouseholdFoodOverrides.AsNoTracking().SingleAsync()).Revision;
        var results = await Task.WhenAll(first.PatchAsJsonAsync($"/api/foods/{Onion}/category", new { grocerySection = "Deli", expectedCategoryRevision = revision }),
            second.PatchAsJsonAsync($"/api/foods/{Onion}/category", new { grocerySection = "Beverages", expectedCategoryRevision = revision }));
        Assert.Single(results, result => result.StatusCode == HttpStatusCode.NoContent);
        Assert.Single(results, result => result.StatusCode == HttpStatusCode.Conflict);
        foreach (var result in results) result.Dispose();
        using var final = factory.Services.CreateScope();
        var stored = final.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var correction = await stored.HouseholdFoodOverrides.AsNoTracking().SingleAsync();
        Assert.Contains(correction.GrocerySection, new[] { "Deli", "Beverages" });
        Assert.Equal("2", correction.PresentationSequence);
        Assert.Equal("Pantry", (await stored.IngredientCategories.AsNoTracking().SingleAsync(x => x.NormalizedKey == "onion")).GrocerySection);
        Assert.Equal("Produce", (await stored.IngredientCategories.AsNoTracking().SingleAsync(x => x.NormalizedKey == "oignon")).GrocerySection);
        Assert.Equal("Frozen", (await stored.GroceryExtraOccurrences.AsNoTracking().SingleAsync(x => x.Id == extraId)).GrocerySection);
        var feed = await final.ServiceProvider.GetRequiredService<HouseholdFoodOverrideStore>().ReadRecoveryFeedAsync(Guid.Parse("0ab45f44-78d8-4322-a96e-678ff29abe73"));
        var captured = Assert.Single(feed.Overrides);
        Assert.Equal(correction.Revision, captured.Revision);
        Assert.Equal(correction.DocumentSha256, captured.Document!.Sha256);
        Assert.Equal("2", captured.PresentationSequence);
    });
}
