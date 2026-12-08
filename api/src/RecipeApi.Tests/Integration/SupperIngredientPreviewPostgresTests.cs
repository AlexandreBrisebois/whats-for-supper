using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public class SupperIngredientPreviewPostgresTests(ITestOutputHelper output)
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static RecipeIngredientLineDto Line(string description, string? amount, string? unit = null, string? shoppingName = null, RecipePackageDto? package = null) => new()
    {
        Id = Guid.NewGuid(),
        Description = description,
        Amount = amount is null ? null : QuantityMath.Parse(amount),
        AmountText = amount,
        Unit = unit is null ? null : new(unit, null),
        Scaling = "proportional",
        Package = package,
        Shopping = new(shoppingName ?? description, null, null),
        Provenance = new("source", "source-v1", [])
    };

    private static string BuildCanonical(int? basis, params RecipeIngredientLineDto[] lines) =>
        JsonSerializer.Serialize(new StructuredRecipeContent(2, Guid.NewGuid().ToString("N"), "source-v1", basis, lines, []), WebJson);

    internal static Recipe LegacyShells()
    {
        string[] lines = ["12 coquilles géantes", "1 oignon haché", "450 g Bœuf haché mi-maigre", "500 ml Sauce marinara", "80 ml Parmesan râpé", "30 ml d'huile d'olive", "30 ml de basilic haché", "sel", "poivre"];
        string[] names = ["coquilles géantes", "oignon haché", "Bœuf haché mi-maigre", "Sauce marinara", "Parmesan râpé", "huile d'olive", "basilic haché"];
        double[] amounts = [12, 1, 450, 500, 80, 30, 30];
        string?[] units = [null, null, "g", "ml", "ml", "ml", "ml"];
        var canonicalLines = new[]
        {
            Line("coquilles géantes", "12"),
            Line("oignon haché", "1"),
            Line("Bœuf haché mi-maigre", "450", "g"),
            Line("Sauce marinara", "500", "ml"),
            Line("Parmesan râpé", "80", "ml"),
            Line("d'huile d'olive", "30", "ml", "huile d'olive"),
            Line("de basilic haché", "30", "ml", "basilic haché"),
            Line("sel", null),
            Line("poivre", null)
        };
        return new Recipe {
            Name = "Coquilles farcies au bœuf", IsReady = true, Servings = 4,
            Ingredients = JsonSerializer.Serialize(lines),
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = lines,
                supply = names.Select((name, i) => new { name, requiredQuantity = new { value = amounts[i], unitText = units[i] } }) }),
            StructuredContent = BuildCanonical(4, canonicalLines)
        };
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task Preview_Postgres_LegacyAlignmentMatchesDatedCookingAndGroceryContributions()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings => {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var recipe = LegacyShells(); var date = new DateOnly(2026, 10, 14);
            var occurrence = new CalendarEvent { Date = date, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.Planned };
            db.Recipes.Add(recipe); db.CalendarEvents.Add(occurrence);
            db.FamilySettings.Add(new FamilySetting { Key = SupperServingsService.DefaultKey, Value = JsonSerializer.SerializeToElement(new { servings = 6 }) });
            await db.SaveChangesAsync();
            await scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(new(2026, 10, 12), default);
            using var client = factory.CreateAuthenticatedClient();
            using var preview = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{recipe.Id}/ingredient-preview?targetServings=6"));
            using var assigned = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{recipe.Id}/ingredient-projection?supperDate=2026-10-14&context=assigned&occurrenceId={occurrence.Id}"));
            Assert.Equal(preview.RootElement.GetProperty("lines").GetRawText(), assigned.RootElement.GetProperty("lines").GetRawText());
            Assert.Equal("scaled", assigned.RootElement.GetProperty("status").GetString());
            var items = JsonSerializer.Deserialize<List<RecipeApi.Dto.GroceryLineItemDto>>((await db.WeeklyPlans.SingleAsync()).GroceryItems!)!;
            var beef = items.Single(x => x.UnitText == "g"); Assert.Equal(675d, beef.Quantity); Assert.True(beef.QuantityComplete);
            Assert.All(items.Where(x => x.DisplayName is "sel" or "poivre"), item => { Assert.Null(item.Quantity); Assert.False(item.QuantityComplete); });
            // Explicit preparation keeps its frozen target when the shared usual later changes.
            occurrence.Status = CalendarEventStatus.Cooked; occurrence.PreparedOn = date.AddDays(-1); occurrence.PreparedAtUtc = DateTimeOffset.Parse("2026-10-13T12:00:00Z");
            occurrence.PreparedServings = 7; occurrence.PreparedOriginalServings = 4;
            var setting = await db.FamilySettings.SingleAsync(x => x.Key == SupperServingsService.DefaultKey);
            setting.Value = JsonSerializer.SerializeToElement(new { servings = 4 }); await db.SaveChangesAsync();
            using var prepared = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{recipe.Id}/ingredient-projection?supperDate=2026-10-14&context=assigned&occurrenceId={occurrence.Id}"));
            Assert.Equal(7, prepared.RootElement.GetProperty("targetServings").GetInt32());
            Assert.Equal(787.5, prepared.RootElement.GetProperty("lines")[2].GetProperty("quantity").GetDouble());
        });
    }

}
