using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class SupperServingsPostgresTests
{
    private static readonly JsonSerializerOptions ProjectionWebJson = new(JsonSerializerDefaults.Web);

    private static RecipeIngredientLineDto ProjectionLine(string description, string? amount, string? unit = null, string? shoppingName = null) => new()
    {
        Id = Guid.NewGuid(),
        Description = description,
        Amount = amount is null ? null : QuantityMath.Parse(amount),
        AmountText = amount,
        Unit = unit is null ? null : new(unit, null),
        Scaling = "proportional",
        Package = null,
        Shopping = new(shoppingName ?? description, null, null),
        Provenance = new("source", "source-v1", [])
    };

    private static string BuildProjectionCanonical(int? basis, params RecipeIngredientLineDto[] lines) =>
        JsonSerializer.Serialize(new StructuredRecipeContent(2, Guid.NewGuid().ToString("N"), "source-v1", basis, lines, []), ProjectionWebJson);

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task SupperServings_Projection_ProposedDateUsesSavedFourThenSixWithoutWrites()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var recipe = new Recipe
            {
                Name = "Pasta",
                Servings = 2,
                Ingredients = "[\"200 g pasta\",\"Salt to taste\"]",
                RawMetadata = "{\"recipeIngredient\":[\"200 g pasta\",\"Salt to taste\"],\"supply\":[{\"name\":\"pasta\",\"requiredQuantity\":{\"value\":200,\"unitText\":\"g\"}},{\"name\":\"Salt\",\"requiredQuantity\":null}]}",
                StructuredContent = BuildProjectionCanonical(2, ProjectionLine("pasta", "200", "g"), ProjectionLine("Salt to taste", null))
            };
            db.Recipes.Add(recipe);
            db.FamilySettings.Add(new FamilySetting { Key = "supper_servings_default", Value = JsonSerializer.SerializeToElement(new { servings = 4 }) });
            db.SupperServings.Add(new SupperServing { Date = Wednesday.AddDays(2), OverrideServings = 6 });
            await db.SaveChangesAsync();
            using var client = factory.CreateAuthenticatedClient();
            async Task<JsonElement> Project(string date)
            {
                var response = await client.GetAsync($"/api/recipes/{recipe.Id}/ingredient-projection?supperDate={date}&context=proposed");
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
            }
            var four = await Project("2026-10-14");
            Assert.Equal(4, four.GetProperty("targetServings").GetInt32());
            Assert.Equal(400, four.GetProperty("lines")[0].GetProperty("quantity").GetDouble());
            Assert.Equal("unquantified", four.GetProperty("lines")[1].GetProperty("status").GetString());
            Assert.Equal(0, four.GetProperty("lines")[1].GetProperty("issues").GetArrayLength());
            var six = await Project("2026-10-16");
            Assert.Equal(600, six.GetProperty("lines")[0].GetProperty("quantity").GetDouble());
            Assert.NotEqual(four.GetProperty("version").GetString(), six.GetProperty("version").GetString());
            db.ChangeTracker.Clear();
            Assert.Empty(await db.CalendarEvents.ToListAsync());
            Assert.Empty(await db.WeeklyPlans.ToListAsync());
            Assert.Empty(await db.WorkflowInstances.ToListAsync());
            Assert.Single(await db.SupperServings.ToListAsync());
            Assert.Equal(2, (await db.Recipes.SingleAsync()).Servings);
            Assert.Equal(new[] { "200 g pasta", "Salt to taste" }, JsonSerializer.Deserialize<string[]>((await db.Recipes.SingleAsync()).Ingredients!));
        });
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task SupperServings_Projection_ValidatesContextAndCapturedOccurrence()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var recipe = new Recipe { Name = "Pasta", Servings = 2, Ingredients = "[]" };
            var occurrence = new CalendarEvent { Date = Wednesday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) };
            db.Recipes.Add(recipe); db.CalendarEvents.Add(occurrence); await db.SaveChangesAsync();
            using var client = factory.CreateAuthenticatedClient();
            using var scheduleRead = JsonDocument.Parse(await client.GetStringAsync("/api/schedule?weekOffset=0&referenceWeekStartDate=2026-10-12"));
            Assert.Equal(occurrence.Id, scheduleRead.RootElement.GetProperty("data").GetProperty("days")[2].GetProperty("occurrenceId").GetGuid());
            var path = $"/api/recipes/{recipe.Id}/ingredient-projection";
            foreach (var query in new[] { "?context=proposed", "?supperDate=not-a-date&context=proposed", "?supperDate=2026-10-14&context=other", "?supperDate=2026-10-14&context=assigned", "?supperDate=2026-10-14&context=proposed&targetServings=100" })
                Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync(path + query)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync(path + $"?supperDate=2026-10-14&context=assigned&occurrenceId={Guid.NewGuid()}")).StatusCode);
            var response = await client.GetAsync(path + $"?supperDate=2026-10-14&context=assigned&occurrenceId={occurrence.Id}");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
            Assert.Equal(occurrence.Id, result.GetProperty("occurrenceId").GetGuid());
            Assert.Equal("scaled", result.GetProperty("status").GetString());
            Assert.Equal(1, result.GetProperty("targetServings").GetInt32());
            Assert.Equal(0.5, result.GetProperty("factor").GetDouble());
            db.CalendarEvents.Remove(occurrence);
            var recreated = new CalendarEvent {Date = Wednesday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id)};
            db.CalendarEvents.Add(recreated); await db.SaveChangesAsync();
            Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync(path + $"?supperDate=2026-10-14&context=assigned&occurrenceId={occurrence.Id}")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(path + $"?supperDate=2026-10-14&context=assigned&occurrenceId={recreated.Id}")).StatusCode);
            db.ChangeTracker.Clear();
            Assert.Empty(await db.SupperServings.ToListAsync()); Assert.Empty(await db.WeeklyPlans.ToListAsync());
        });
    }
    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task SupperServings_Projection_GroceriesShareCoherenceAndExposeIncompleteKnownSubtotal()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var known = new Recipe { Name = "Known", Servings = 2, Ingredients = "[\"200 g pasta\",\"Salt to taste\"]", RawMetadata = "{\"recipeIngredient\":[\"200 g pasta\",\"Salt to taste\"],\"supply\":[{\"name\":\"pasta\",\"quantity\":200,\"unitText\":\"g\"},{\"name\":\"salt\"}]}", StructuredContent = BuildProjectionCanonical(2, ProjectionLine("pasta", "200", "g"), ProjectionLine("Salt to taste", null, shoppingName: "salt")) };
            var unknown = new Recipe { Name = "Unknown", Servings = 2, Ingredients = "[\"pasta\"]", RawMetadata = "{\"recipeIngredient\":[\"pasta\"],\"supply\":[{\"name\":\"pasta\",\"unitText\":\"g\"}]}", StructuredContent = BuildProjectionCanonical(2, ProjectionLine("pasta", null, "g")) };
            var stale = new Recipe { Name = "Stale", Servings = 2, Ingredients = "[\"current sauce\"]", RawMetadata = "{\"recipeIngredient\":[\"old sauce\"],\"supply\":[{\"name\":\"old sauce\",\"quantity\":100,\"unitText\":\"g\"}]}", StructuredContent = BuildProjectionCanonical(2, ProjectionLine("current sauce", null)) };
            db.Recipes.AddRange(known, unknown, stale);
            db.CalendarEvents.AddRange(new CalendarEvent { Date = Wednesday, Dishes = SupperDishTestHelpers.SingleDish(known.Id) }, new CalendarEvent { Date = Wednesday.AddDays(1), Dishes = SupperDishTestHelpers.SingleDish(unknown.Id) }, new CalendarEvent { Date = Wednesday.AddDays(2), Dishes = SupperDishTestHelpers.SingleDish(stale.Id) });
            db.FamilySettings.Add(new FamilySetting { Key = "supper_servings_default", Value = JsonSerializer.SerializeToElement(new { servings = 4 }) });
            await db.SaveChangesAsync();
            await scope.ServiceProvider.GetRequiredService<RecipeApi.Services.GroceryRecomputeService>().RecomputeForWeekAsync(Wednesday.AddDays(-2), default);
            db.ChangeTracker.Clear();
            var plan = await db.WeeklyPlans.SingleAsync();
            var rows = JsonDocument.Parse(plan.GroceryItems).RootElement.EnumerateArray().ToList();
            var pasta = rows.Single(x => x.GetProperty("normalizedKey").GetString() == "pasta");
            Assert.Equal(400, pasta.GetProperty("quantity").ExactScalar());
            Assert.False(pasta.GetProperty("quantityComplete").GetBoolean());
            Assert.False(rows.Single(x => x.GetProperty("normalizedKey").GetString() == "salt").GetProperty("quantityComplete").GetBoolean());
            Assert.DoesNotContain(rows, x => x.GetProperty("displayName").GetString() == "old sauce");
            var sauce = rows.Single(x => x.GetProperty("displayName").GetString() == "current sauce");
            Assert.Equal(JsonValueKind.Null, sauce.GetProperty("quantity").ValueKind);
            Assert.False(sauce.GetProperty("quantityComplete").GetBoolean());
        });
    }

}
