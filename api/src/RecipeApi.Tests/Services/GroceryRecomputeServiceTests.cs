using System.Text.Json;
using FsCheck.Fluent;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Utils;
using Xunit;

namespace RecipeApi.Tests.Services;

/// <summary>
/// Unit and property-based tests for <see cref="GroceryRecomputeService"/>.
/// Uses the in-memory EF provider via <see cref="TestWebApplicationFactory"/>.
///
/// Property tests (P6–P9) use a manual 100-iteration loop because FsCheck 3.x
/// does not support async property bodies, and the service requires async DB access.
/// </summary>
public partial class GroceryRecomputeServiceTests : IAsyncLifetime, IDisposable
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private GroceryRecomputeService _service = null!;
    private bool _disposed;

    // A fixed Monday used by unit tests
    private static readonly DateOnly TestMonday = new DateOnly(2025, 1, 6); // Monday

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var aisleMapper = new AisleMapper();
        _service = TestGroceryRecomputeService.Create(_db, aisleMapper, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()), _scope.ServiceProvider.GetRequiredService<GroceryCheckCoordinator>());
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _scope?.Dispose();
        if (_factory is not null) await _factory.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _scope?.Dispose();
            _db?.Dispose();
        }
    }

    [Fact]
    public async Task IncreasedKnownRequirement_UnchecksOnlyAffectedBucket_AndUnchangedRetryKeepsLaterCheck()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("pasta", 200, "g"), ("sauce", 100, "ml")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var plan = await _db.WeeklyPlans.SingleAsync();
        await SetChecksAsync(("pasta", true), ("sauce", true));
        var recipe = await _db.Recipes.SingleAsync(r => r.Id == id);
        recipe.RawMetadata = BuildRawMetadata([("pasta", 600, "g"), ("sauce", 300, "ml")]);
        recipe.StructuredContent = BuildCanonicalContent([("pasta", "600", "g"), ("sauce", "300", "ml")], recipe.Servings, recipe.StructuredContent);
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        _db.ChangeTracker.Clear();
        plan = await _db.WeeklyPlans.SingleAsync();
        var checks = JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState)!;
        Assert.All(checks.Values, value => Assert.False(value));
        var items = await GetGroceryItemsAsync(TestMonday);
        Assert.Equal(600, items.Single(x => x.DisplayName == "pasta").Quantity);
        Assert.Equal(300, items.Single(x => x.DisplayName == "sauce").Quantity);
        Assert.False(string.IsNullOrWhiteSpace(plan.GroceryResetSummaryVersion));
        await SetChecksAsync(("pasta", true), ("sauce", true));
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        _db.ChangeTracker.Clear();
        checks = JsonSerializer.Deserialize<Dictionary<string, bool>>((await _db.WeeklyPlans.SingleAsync()).GroceryState)!;
        Assert.All(checks.Values, value => Assert.True(value));
    }

    [Fact]
    public async Task UnconfiguredRepeatedRecipe_ContributesOriginalAmountPerOccurrenceWithOneContributorAndNoRecipeFreeDay()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("eggs", 2, "piece")]);
        var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
        recipe.Servings = 2; recipe.Ingredients = "[\"2 eggs\"]";
        recipe.RawMetadata = "{\"recipeIngredient\":[\"2 eggs\"],\"supply\":[{\"name\":\"eggs\",\"quantity\":2,\"unitText\":\"piece\"}]}";
        recipe.StructuredContent = BuildCanonicalContent([("eggs", "2", "piece")], 2, recipe.StructuredContent);
        _db.CalendarEvents.AddRange(new CalendarEvent { Date = TestMonday.AddDays(1), Dishes = SupperDishTestHelpers.SingleDish(id) }, new CalendarEvent { Date = TestMonday.AddDays(2), Status = CalendarEventStatus.Skipped });
        await _db.SaveChangesAsync();
        for (var run = 0; run < 2; run++) {
            await _service.RecomputeForWeekAsync(TestMonday, default);
            _db.ChangeTracker.Clear();
            var item = Assert.Single(await GetGroceryItemsAsync(TestMonday));
            Assert.Equal(4, item.Quantity); Assert.Equal("piece", item.UnitText);
            Assert.Equal(id, Assert.Single(item.RecipeIds!));
            Assert.Empty(await _db.SupperServings.ToListAsync());
            Assert.False(await _db.FamilySettings.AnyAsync(x => x.Key == SupperServingsService.DefaultKey));
            var original = await _db.Recipes.SingleAsync(x => x.Id == id);
            Assert.Equal(2, original.Servings); Assert.Equal("[\"2 eggs\"]", original.Ingredients);
        }
    }

    [Theory]
    [InlineData("structured")]
    [InlineData("unquantified")]
    public async Task GrocerySource_UsesCoherentSupplyOrKeepsFallbackTextWithoutParsingNumbers(string source)
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, []);
        var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
        recipe.Ingredients = "[\"200 g pasta\"]";
        recipe.RawMetadata = source == "structured"
            ? "{\"recipeIngredient\":[\"200 g pasta\"],\"supply\":[{\"name\":\"pasta\",\"quantity\":200,\"unitText\":\"g\"}]}"
            : "{\"recipeIngredient\":[\"200 g pasta\"],\"supply\":[{\"name\":\"   \",\"quantity\":999,\"unitText\":\"kg\"}]}";
        recipe.StructuredContent = source == "structured"
            ? BuildCanonicalContent([("pasta", "200", "g")], existingCanonicalContent: recipe.StructuredContent)
            : BuildCanonicalContent([("200 g pasta", null, null)], existingCanonicalContent: recipe.StructuredContent);
        await _db.SaveChangesAsync(); await _service.RecomputeForWeekAsync(TestMonday, default);
        var item = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        if (source == "structured") { Assert.Equal("pasta", item.DisplayName); Assert.Equal(200, item.Quantity); Assert.Equal("g", item.UnitText); }
        else { Assert.Equal("200 g pasta", item.DisplayName); Assert.Null(item.Quantity); Assert.Null(item.UnitText); }
        Assert.Equal(id, Assert.Single(item.RecipeIds!));
    }

    [Theory]
    [InlineData("absent")]
    [InlineData("null")]
    [InlineData("false")]
    public async Task IncreasedKnownRequirement_DoesNotInferIncreaseFromUnprovenCachedSubtotal(string completeness)
    {
        await SeedRecipeWithSupplyAsync(TestMonday, [("pasta", 600, "g")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var plan = await GetWeeklyPlanAsync(TestMonday);
        var row = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        var cached = JsonSerializer.SerializeToElement(row);
        var properties = cached.EnumerateObject().ToDictionary(p => p.Name, p => (object?)p.Value);
        properties["quantity"] = 200;
        if (completeness == "absent") properties.Remove("quantityComplete");
        else properties["quantityComplete"] = completeness == "null" ? null : false;
        plan.GroceryItems = JsonSerializer.Serialize(new[] { properties });
        await _db.SaveChangesAsync();
        await SetChecksAsync(("pasta", true));
        for (var run = 0; run < 2; run++)
        {
            await _service.RecomputeForWeekAsync(TestMonday, default);
            Assert.True(await IsCheckedAsync("pasta"));
            var current = Assert.Single(await GetGroceryItemsAsync(TestMonday));
            Assert.Equal(600, current.Quantity);
            Assert.True(current.QuantityComplete);
            Assert.Null((await GetWeeklyPlanAsync(TestMonday)).GroceryResetSummaryVersion);
        }
    }

    [Fact]
    public async Task ResetSummary_UsesActualResetIdentityAndRetiresAfterUnrelatedNonResetChange()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("pasta", 200, "g")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        async Task Change(double quantity, bool check = false) {
            _db.ChangeTracker.Clear();
            var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
            recipe.RawMetadata = BuildRawMetadata([("pasta", quantity, "g")]);
            recipe.StructuredContent = BuildCanonicalContent([("pasta", quantity.ToString(System.Globalization.CultureInfo.InvariantCulture), "g")], recipe.Servings, recipe.StructuredContent);
            await _db.SaveChangesAsync();
            if (check) await SetChecksAsync(("pasta", true));
            await _db.SaveChangesAsync(); await _service.RecomputeForWeekAsync(TestMonday, default); _db.ChangeTracker.Clear();
        }
        await Change(600, true);
        var first = (await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion; Assert.NotNull(first);
        await Change(600, true);
        Assert.Equal(first, (await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion);
        Assert.True(await IsCheckedAsync("pasta"));
        await Change(200);
        await SetChecksAsync(("pasta", false), ("pasta", true));
        await Change(600);
        var second = (await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion;
        Assert.NotNull(second); Assert.NotEqual(first, second);
        await SeedRecipeWithSupplyAsync(TestMonday.AddDays(1), [("tomato", 100, "g")]);
        await _service.RecomputeForWeekAsync(TestMonday, default); _db.ChangeTracker.Clear();
        Assert.Null((await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion);
    }

    [Fact]
    public async Task ResetSummary_DecreaseRetiresPriorExplanationWithoutCheckingAnything()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("pasta", 200, "g")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        await SetChecksAsync(("pasta", true));
        var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
        recipe.RawMetadata = BuildRawMetadata([("pasta", 600, "g")]);
        recipe.StructuredContent = BuildCanonicalContent([("pasta", "600", "g")], recipe.Servings, recipe.StructuredContent);
        await _db.SaveChangesAsync(); await _service.RecomputeForWeekAsync(TestMonday, default);
        _db.ChangeTracker.Clear();
        Assert.NotNull((await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion);
        var reverted = await _db.Recipes.SingleAsync(x => x.Id == id);
        reverted.RawMetadata = BuildRawMetadata([("pasta", 200, "g")]);
        reverted.StructuredContent = BuildCanonicalContent([("pasta", "200", "g")], reverted.Servings, reverted.StructuredContent);
        await _db.SaveChangesAsync(); await _service.RecomputeForWeekAsync(TestMonday, default); _db.ChangeTracker.Clear();
        Assert.Null((await _db.WeeklyPlans.SingleAsync()).GroceryResetSummaryVersion);
        Assert.False(await IsCheckedAsync("pasta"));
    }

    [Fact]
    public async Task CheckedToTaste_UnchangedRecomputeDoesNotInventPriorAmountReview()
    {
        await SeedRecipeWithSupplyAsync(TestMonday, [("salt to taste", null, null)]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        await _db.WeeklyPlans.SingleAsync();
        await SetChecksAsync(("salt to taste", true));
        await _service.RecomputeForWeekAsync(TestMonday, default);
        _db.ChangeTracker.Clear();
        using var itemsDoc = JsonDocument.Parse((await _db.WeeklyPlans.SingleAsync()).GroceryItems);
        var line = Assert.Single(itemsDoc.RootElement.EnumerateArray());
        Assert.False(line.GetProperty("quantityComplete").GetBoolean());
        Assert.Equal(JsonValueKind.Null, line.GetProperty("quantity").ValueKind);
        Assert.False(line.TryGetProperty("checkReviewReason", out _));
    }

    [Fact]
    public async Task EmptyIngredientsWithoutBasis_DatedProjectionDoesNotClaimScaled()
    {
        var recipe = new Recipe { Name = "Incomplete", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.FamilySettings.Add(new FamilySetting { Key = "supper_servings_default", Value = JsonSerializer.SerializeToElement(new { servings = 4 }) });
        await _db.SaveChangesAsync();
        using var client = _factory.CreateAuthenticatedClient();
        var today = _scope.ServiceProvider.GetRequiredService<DeploymentCalendar>()
            .Capture(_scope.ServiceProvider.GetRequiredService<IClock>().UtcNow).Today;
        using var response = await client.GetAsync($"/api/recipes/{recipe.Id}/ingredient-projection?supperDate={today.AddDays(1):yyyy-MM-dd}&context=proposed");
        response.EnsureSuccessStatusCode();
        using var resultDoc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var result = resultDoc.RootElement;
        Assert.Equal("unresolved", result.GetProperty("status").GetString());
    }

    [Fact]
    public async Task GrocerySubtotalOverflow_ExposesUnresolvedInsteadOfInvalidJson()
    {
        var max = new string('9', 38);
        foreach (var day in new[] { TestMonday, TestMonday.AddDays(1) })
        {
            var id = await SeedRecipeWithSupplyAsync(day, []);
            var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
            recipe.StructuredContent = BuildCanonicalContent([("pasta", max, "kg")], existingCanonicalContent: recipe.StructuredContent);
        }
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var row = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        Assert.Null(row.Quantity);
        using var rows = JsonDocument.Parse((await GetWeeklyPlanAsync(TestMonday)).GroceryItems);
        Assert.False(rows.RootElement[0].GetProperty("quantityComplete").GetBoolean());
    }

    [Fact]
    public async Task SupplyWithoutRetainedBasis_PreservesNameWithoutInventingNumericAmount()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("pasta", 200, "g")]);
        var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
        recipe.RawMetadata = "{\"supply\":[{\"name\":\"pasta\",\"quantity\":200,\"unitText\":\"g\"}]}";
        recipe.StructuredContent = BuildCanonicalContent([("pasta", null, null)], existingCanonicalContent: recipe.StructuredContent);
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var row = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        Assert.Equal("pasta", row.DisplayName);
        Assert.Null(row.Quantity);
        using var rows = JsonDocument.Parse((await GetWeeklyPlanAsync(TestMonday)).GroceryItems);
        Assert.False(rows.RootElement[0].GetProperty("quantityComplete").GetBoolean());
    }

    [Fact]
    public async Task AmbiguousSameRecipeSupplies_DoNotInventQuantifiedUnitBuckets()
    {
        var id = await SeedRecipeWithSupplyAsync(TestMonday, [("flour", 200.0, "g"), ("flour", 1.0, "cup")]);
        var recipe = await _db.Recipes.SingleAsync(x => x.Id == id);
        recipe.StructuredContent = BuildCanonicalContent([("flour", null, null)], existingCanonicalContent: recipe.StructuredContent);
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var row = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        Assert.Equal("flour", row.NormalizedKey);
        Assert.Null(row.Quantity); Assert.False(row.QuantityComplete);
        Assert.Single(row.RecipeIds);
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    /// <summary>Builds a raw_metadata JSON string with a supply array.</summary>
    private static string BuildRawMetadata(IEnumerable<(string name, double? quantity, string? unitText)> supplies)
    {
        var items = supplies.Select(s =>
        {
            var obj = new Dictionary<string, object?> { ["name"] = s.name };
            if (s.quantity.HasValue) obj["quantity"] = s.quantity.Value;
            if (s.unitText != null) obj["unitText"] = s.unitText;
            return obj;
        });
        return JsonSerializer.Serialize(new { recipeIngredient = supplies.Select(s => s.name), supply = items });
    }

    private static string BuildCanonicalContent(
        IEnumerable<(string name, string? amountText, string? unitText)> lines,
        int? basis = null,
        string? existingCanonicalContent = null)
    {
        var existing = string.IsNullOrWhiteSpace(existingCanonicalContent)
            ? null
            : JsonSerializer.Deserialize<StructuredRecipeContent>(existingCanonicalContent, PackageJson);
        var existingLines = existing?.IngredientLines ?? [];
        var mapped = lines.Select((line, index) => new RecipeIngredientLineDto
        {
            Id = index < existingLines.Count ? existingLines[index].Id : Guid.NewGuid(),
            Description = line.name,
            Amount = line.amountText is null ? null : QuantityMath.Parse(line.amountText),
            AmountText = line.amountText,
            Unit = string.IsNullOrWhiteSpace(line.unitText) ? null : new(line.unitText, null),
            Scaling = "proportional",
            Package = null,
            Shopping = new(line.name, null, null),
            Provenance = new("human", "source", [])
        }).ToList();
        return JsonSerializer.Serialize(new StructuredRecipeContent(
            2, Guid.NewGuid().ToString("N"), "source", basis, mapped, []), PackageJson);
    }

    /// <summary>
    /// Seeds a recipe with the given supply items and a calendar event on <paramref name="date"/>.
    /// Returns the recipe ID.
    /// </summary>
    private async Task<Guid> SeedRecipeWithSupplyAsync(
        DateOnly date,
        IEnumerable<(string name, double? quantity, string? unitText)> supplies, int? basis = null)
    {
        var list = supplies.ToList();
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            Servings = basis,
            RawMetadata = BuildRawMetadata(list),
            StructuredContent = BuildCanonicalContent(
                list.Select(s => (s.name, s.quantity?.ToString("G17", System.Globalization.CultureInfo.InvariantCulture), s.unitText)),
                basis),
        });
        // One supper per date: a second recipe on the same night is another dish of it.
        var supper = await _db.CalendarEvents.Include(e => e.Dishes).SingleOrDefaultAsync(e => e.Date == date);
        if (supper is null)
        {
            var eventId = Guid.NewGuid();
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = eventId,
                Date = date,
                Status = CalendarEventStatus.Planned,
                Dishes = [new SupperDish { OccurrenceId = eventId, RecipeId = recipeId, Role = "main", Position = 0 }],
            });
        }
        else
        {
            supper.Dishes.Add(new SupperDish { OccurrenceId = Guid.NewGuid(), RecipeId = recipeId, Role = "side", Position = (short)supper.Dishes.Count });
        }
        await _db.SaveChangesAsync();
        return recipeId;
    }

    /// <summary>Reads the persisted grocery_items for <paramref name="monday"/> from the DB.</summary>
    private async Task<List<GroceryLineItemDto>> GetGroceryItemsAsync(DateOnly monday)
    {
        var plan = await _db.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday);
        if (plan == null) return [];
        return JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? [];
    }

    private async Task<WeeklyPlan> GetWeeklyPlanAsync(DateOnly monday) =>
        await _db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == monday);

    /// <summary>
    /// Returns a deterministic Monday offset from a base date using a hash seed,
    /// ensuring no two property test iterations share the same week.
    /// </summary>
    private static DateOnly UniqueMonday(DateOnly baseDate, int seed, int maxDays = 3000)
    {
        var offset = Math.Abs(seed) % maxDays;
        var candidate = baseDate.AddDays(offset);
        var daysToMonday = ((int)candidate.DayOfWeek - 1 + 7) % 7;
        return candidate.AddDays(-daysToMonday);
    }

    // ── Unit Tests ────────────────────────────────────────────────────────────

    [Fact]
    public async Task EmptySupply_WritesEmptyGroceryItems()
    {
        // Arrange: recipe with no supply items
        await SeedRecipeWithSupplyAsync(TestMonday, []);

        // Act
        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        // Assert
        var items = await GetGroceryItemsAsync(TestMonday);
        Assert.Empty(items);
    }

    [Fact]
    public async Task SingleRecipe_SingleSupplyItem_ProducesOneLineItem()
    {
        var monday = new DateOnly(2025, 1, 13);
        await SeedRecipeWithSupplyAsync(monday, [("chicken breast", 500.0, "g")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = await GetGroceryItemsAsync(monday);
        Assert.Single(items);
        Assert.Equal("chicken breast", items[0].NormalizedKey);
        Assert.Equal(500.0, items[0].Quantity);
        Assert.Equal("g", items[0].UnitText);
    }

    [Fact]
    public async Task TwoRecipes_OverlappingIngredient_SameUnit_QuantitiesSummed()
    {
        var monday = new DateOnly(2025, 1, 20);
        // Two recipes both using "onion" in "pcs"
        await SeedRecipeWithSupplyAsync(monday, [("onion", 2.0, "pcs")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("onion", 3.0, "pcs")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = await GetGroceryItemsAsync(monday);
        var onionItems = items.Where(i => i.NormalizedKey == "onion").ToList();
        Assert.Single(onionItems);
        Assert.Equal(5.0, onionItems[0].Quantity);
        Assert.Equal("pcs", onionItems[0].UnitText);
    }

    [Fact]
    public async Task ThreeRecipes_EquivalentWaterSupplies_AggregateToOneLineWithAllContributors()
    {
        var monday = new DateOnly(2025, 1, 21);
        var recipeIds = new[]
        {
            await SeedRecipeWithSupplyAsync(monday, [("Eau", 0.25, "cup")]),
            await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("Eau", 0.25, "cup")]),
            await SeedRecipeWithSupplyAsync(monday.AddDays(2), [("Eau", 0.25, "cup")]),
        };

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var waterItems = (await GetGroceryItemsAsync(monday))
            .Where(item => item.NormalizedKey == "eau")
            .ToList();

        var water = Assert.Single(waterItems);
        Assert.Equal(0.75, water.Quantity);
        Assert.Equal("cup", water.UnitText);
        Assert.Equal(recipeIds.OrderBy(id => id), water.RecipeIds.OrderBy(id => id));
    }

    [Theory]
    [InlineData("cup", "cups", "tasse", "tasses", "cup")]
    [InlineData("tsp", "teaspoon", "teaspoons", "c. à thé", "tsp")]
    [InlineData("tbsp", "tablespoon", "tablespoons", "c. à soupe", "tbsp")]
    public async Task CulinaryAliases_AggregateWithoutConvertingToMetric(string first, string second, string third, string fourth, string canonical)
    {
        var units = new[] { first, second, third, fourth };
        for (var index = 0; index < units.Length; index++)
            await SeedRecipeWithSupplyAsync(TestMonday.AddDays(index), [("Water", 0.25, units[index])]);
        await SeedRecipeWithSupplyAsync(TestMonday.AddDays(4), [("Water", 5, "ml")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        var items = await GetGroceryItemsAsync(TestMonday);
        Assert.Equal(2, items.Count);
        Assert.Contains(items, row => row.UnitText == canonical && row.Quantity == 1);
        Assert.Contains(items, row => row.UnitText == "ml" && row.Quantity == 5);
        Assert.NotEqual(items[0].RowId, items[1].RowId);
    }

    [Fact]
    public async Task TwoRecipes_SameName_DifferentUnits_ProducesTwoLineItems()
    {
        var monday = new DateOnly(2025, 1, 27);
        // Distinct verified contributors preserve unit buckets without ambiguous source binding.
        await SeedRecipeWithSupplyAsync(monday, [("flour", 200.0, "g")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("flour", 1.0, "cup")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = await GetGroceryItemsAsync(monday);
        var flourItems = items.Where(i => i.NormalizedKey == "flour").ToList();
        Assert.Equal(2, flourItems.Count);
        Assert.Contains(flourItems, i => i.UnitText == "g" && i.Quantity == 200.0);
        Assert.Contains(flourItems, i => i.UnitText == "cup" && i.Quantity == 1.0);
    }

    [Fact]
    public async Task OptionalPluralGarlicForms_WithDistinctCountUnits_RemainSeparate()
    {
        var monday = new DateOnly(2025, 2, 24);
        await SeedRecipeWithSupplyAsync(monday, [("garlic clove(s)", 2.0, "piece")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("garlic cloves", 3.0, "cloves")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var garlic = (await GetGroceryItemsAsync(monday))
            .Where(item => item.NormalizedKey == "garlic clove")
            .ToList();

        Assert.Equal(2, garlic.Count);
        Assert.Contains(garlic, row => row.UnitText == "piece" && row.Quantity == 2);
        Assert.Contains(garlic, row => row.UnitText == "cloves" && row.Quantity == 3);
    }

    [Fact]
    public async Task OptionalPluralNotation_AggregatesUnrelatedIngredientNames()
    {
        var monday = new DateOnly(2025, 3, 3);
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "green onion(s)",
            GrocerySection = "Deli",
            Confidence = 1.0,
            Source = "manual",
        });
        await _db.SaveChangesAsync();
        await SeedRecipeWithSupplyAsync(monday, [("green onion(s)", 1.0, "piece")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("green onion", 2.0, "piece")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var line = Assert.Single(await GetGroceryItemsAsync(monday),
            item => item.NormalizedKey == "green onion");
        Assert.Equal(3.0, line.Quantity);
        Assert.Equal("piece", line.UnitText);
        Assert.Equal("Deli", line.Section);
    }

    [Fact]
    public async Task SupplyItem_NotInIngredientCategories_FallsBackToAisleMapper()
    {
        var monday = new DateOnly(2025, 2, 3);
        // "lettuce" is not in ingredient_categories — AisleMapper maps it to Produce
        await SeedRecipeWithSupplyAsync(monday, [("lettuce", 1.0, "head")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = await GetGroceryItemsAsync(monday);
        Assert.Single(items);
        Assert.Equal("Produce", items[0].Section);
    }

    [Fact]
    public async Task SupplyItem_InIngredientCategories_UsesDbSection()
    {
        var monday = new DateOnly(2025, 2, 10);
        // Seed "garlic" in ingredient_categories with a custom section override
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "garlic",
            GrocerySection = "Deli",  // override — AisleMapper would return Produce
            Confidence = 1.0,
            Source = "manual",
        });
        await _db.SaveChangesAsync();

        await SeedRecipeWithSupplyAsync(monday, [("garlic", 3.0, "cloves")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = await GetGroceryItemsAsync(monday);
        Assert.Single(items);
        Assert.Equal("Deli", items[0].Section);
    }

    [Fact]
    public async Task ApprovedMechanicalPair_WithCompatibleUnits_Aggregates_AndIncompatibleUnitsRemainSeparate()
    {
        var monday = new DateOnly(2025, 2, 17);
        await SeedRecipeWithSupplyAsync(monday, [("huile d'olive", 1.0, "cup")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("huile d’olive", 2.0, "cup")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(2), [("huile d’olive", 3.0, "g")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var items = (await GetGroceryItemsAsync(monday))
            .Where(item => item.NormalizedKey == "huile d'olive")
            .ToList();

        Assert.Equal(2, items.Count);
        Assert.Contains(items, item => item.UnitText == "cup" && item.Quantity == 3.0);
        Assert.Contains(items, item => item.UnitText == "g" && item.Quantity == 3.0);
    }

    [Fact]
    public async Task ProtectedDescriptors_RemainSeparateGroceryLines()
    {
        var monday = new DateOnly(2025, 2, 24);
        await SeedRecipeWithSupplyAsync(monday,
        [
            ("blueberries", 1.0, "pcs"),
            ("fresh blueberries", 1.0, "pcs"),
            ("frozen blueberries", 1.0, "pcs"),
            ("salted butter", 1.0, "pcs"),
            ("unsalted butter", 1.0, "pcs"),
        ]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var keys = (await GetGroceryItemsAsync(monday)).Select(item => item.NormalizedKey).ToList();
        Assert.Equal(5, keys.Count);
        Assert.Contains("blueberries", keys);
        Assert.Contains("fresh blueberries", keys);
        Assert.Contains("frozen blueberries", keys);
        Assert.Contains("salted butter", keys);
        Assert.Contains("unsalted butter", keys);
    }

    [Fact]
    public async Task LegacyManualCategory_IsUsedWhenTheNewNormalizedKeyHasNoCategory()
    {
        var monday = new DateOnly(2025, 3, 3);
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "basil®",
            GrocerySection = "Deli",
            Confidence = 1.0,
            Source = "manual",
        });
        await _db.SaveChangesAsync();
        await SeedRecipeWithSupplyAsync(monday, [("basil®", 1.0, "pcs")]);

        await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

        var item = Assert.Single(await GetGroceryItemsAsync(monday));
        Assert.Equal("basil", item.NormalizedKey);
        Assert.Equal("Deli", item.Section);
        var category = await _db.IngredientCategories.SingleAsync();
        Assert.Equal("basil®", category.NormalizedKey);
        Assert.Equal("manual", category.Source);
    }

    [Fact]
    public async Task ReorderedSources_ProduceIdenticalDisplaySectionUnitRecipeOrderAndPersistedLineOrder()
    {
        var firstMonday = new DateOnly(2025, 3, 10);
        var secondMonday = firstMonday.AddDays(7);
        var firstRecipeId = Guid.Parse("11111111-1111-1111-1111-111111111111");
        var secondRecipeId = Guid.Parse("22222222-2222-2222-2222-222222222222");
        _db.Recipes.AddRange(
            new Recipe
            {
                Id = firstRecipeId, Name = "First",
                RawMetadata = BuildRawMetadata([("huile d’olive", 1.0, "cup"), ("zucchini(s)", 1.0, "pcs")]),
                StructuredContent = BuildCanonicalContent([("huile d’olive", "1", "cup"), ("zucchini(s)", "1", "pcs")])
            },
            new Recipe
            {
                Id = secondRecipeId, Name = "Second",
                RawMetadata = BuildRawMetadata([("huile d'olive", 2.0, "cup"), ("zucchinis", 2.0, "pcs")]),
                StructuredContent = BuildCanonicalContent([("huile d'olive", "2", "cup"), ("zucchinis", "2", "pcs")])
            });
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(firstRecipeId), Date = firstMonday, Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(secondRecipeId), Date = firstMonday.AddDays(1), Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(secondRecipeId), Date = secondMonday, Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(firstRecipeId), Date = secondMonday.AddDays(1), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        await _service.RecomputeForWeekAsync(firstMonday, CancellationToken.None);
        await _service.RecomputeForWeekAsync(secondMonday, CancellationToken.None);

        var first = await GetWeeklyPlanAsync(firstMonday);
        var second = await GetWeeklyPlanAsync(secondMonday);
        var firstRows = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(first.GroceryItems)!;
        var secondRows = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(second.GroceryItems)!;
        Assert.Equal(firstRows.Select(row => (row.DisplayName, row.Section, row.UnitText, row.ExactQuantity, string.Join(',', row.RecipeIds))),
            secondRows.Select(row => (row.DisplayName, row.Section, row.UnitText, row.ExactQuantity, string.Join(',', row.RecipeIds))));
        Assert.Empty(firstRows.Select(row => row.RowId).Intersect(secondRows.Select(row => row.RowId)));
        var lines = await GetGroceryItemsAsync(firstMonday);
        Assert.Equal(["huile d'olive", "zucchini"], lines.Select(line => line.DisplayName));
        Assert.All(lines, line => Assert.Equal([firstRecipeId, secondRecipeId], line.RecipeIds));
    }

    [Theory]
    [InlineData(true, true, true)]
    [InlineData(true, false, false)]
    [InlineData(true, null, false)]
    [InlineData(false, true, false)]
    [InlineData(false, false, false)]
    [InlineData(false, null, false)]
    [InlineData(null, true, false)]
    [InlineData(null, false, false)]
    [InlineData(null, null, false)]
    public async Task LegacyNameChecks_BlockRecomputeWithoutChangingHistory(
        bool? straightChecked,
        bool? curlyChecked,
        bool expectedChecked)
    {
        var monday = new DateOnly(2025, 3, 3);
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = TestGroceryRecomputeService.Create(_db, new AisleMapper(), new FixedClock(new DateTimeOffset(2025, 3, 4, 12, 0, 0, TimeSpan.Zero)), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()), _scope.ServiceProvider.GetRequiredService<GroceryCheckCoordinator>(), publisher.Object);
        var predecessorLines = new List<GroceryLineItemDto>
        {
            new("huile d'olive", "huile d'olive", "Pantry", 1, "ml", []),
            new("huile d’olive", "huile d’olive", "Pantry", 1, "ml", []),
        };
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryItems = JsonSerializer.Serialize(predecessorLines),
            GroceryState = JsonSerializer.Serialize(BuildPredecessorState(straightChecked, curlyChecked)),
        });
        await SeedRecipeWithSupplyAsync(monday, [("huile d'olive", 1.0, "ml")]);
        await SeedRecipeWithSupplyAsync(monday.AddDays(1), [("huile d’olive", 1.0, "ml")]);

        var before = await GetWeeklyPlanAsync(monday);
        var items = before.GroceryItems;
        var checks = before.GroceryState;
        _ = expectedChecked; // Historical merge oracle is superseded; all legacy states are fenced.
        var error = await Assert.ThrowsAsync<GroceryMutationConflictException>(() => service.RecomputeForWeekAsync(monday, CancellationToken.None));
        Assert.Equal("active_legacy_list", error.Code);
        _db.ChangeTracker.Clear();
        var plan = await GetWeeklyPlanAsync(monday);
        DatabaseSeeds.AssertSameJson(items, plan.GroceryItems);
        DatabaseSeeds.AssertSameJson(checks, plan.GroceryState);
        publisher.Verify(p => p.PublishGroceryRowsUpdatedAsync(It.IsAny<int>(), It.IsAny<GroceryMutationResult>(), It.IsAny<string?>()), Times.Never);
    }

    private static Dictionary<string, bool> BuildPredecessorState(bool? straightChecked, bool? curlyChecked)
    {
        var state = new Dictionary<string, bool> { ["unrelated"] = true };
        if (straightChecked.HasValue) state["huile d'olive"] = straightChecked.Value;
        if (curlyChecked.HasValue) state["huile d’olive"] = curlyChecked.Value;
        return state;
    }

    [Fact]
    public async Task RenamedSinglePredecessor_PreservesCheckedStateUnderTheNormalizedDisplayName()
    {
        await SeedRecipeWithSupplyAsync(TestMonday, [("Zucchini(s)", 1.0, "pcs")]);
        await _service.RecomputeForWeekAsync(TestMonday, default);
        await SetChecksAsync(("zucchini", true));
        var plan = await GetWeeklyPlanAsync(TestMonday);
        var row = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        plan.GroceryItems = JsonSerializer.Serialize(new[] { row with { DisplayName = "Zucchini label" } });
        await _db.SaveChangesAsync();
        await _service.RecomputeForWeekAsync(TestMonday, default);
        Assert.True(await IsCheckedAsync("zucchini"));
        var current = Assert.Single(await GetGroceryItemsAsync(TestMonday));
        Assert.Equal(row.RowId, current.RowId);
        Assert.Equal(row.RowVersion, current.RowVersion);
        Assert.Equal("zucchini", current.DisplayName);
    }

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    [Fact]
    public async Task RecomputeForWeekAsync_SameUnitSameIngredient_SumsQuantity()
    {
        await SeedRecipeWithSupplyAsync(TestMonday,
            [("flour", 200.0, "g")]);
        await SeedRecipeWithSupplyAsync(TestMonday.AddDays(1),
            [("flour", 200.0, "g")]);

        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        var plan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == TestMonday);
        var items = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(
            plan.GroceryItems!, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;

        var flour = items.Single(i => i.NormalizedKey!.Contains("flour"));
        Assert.Equal(400.0, flour.Quantity);
        Assert.Equal("g", flour.UnitText);
    }

    [Fact]
    public async Task RecomputeForWeekAsync_CrossUnitSameFamily_ConvertsAndSums()
    {
        await SeedRecipeWithSupplyAsync(TestMonday,
            [("potato", 500.0, "g")]);
        await SeedRecipeWithSupplyAsync(TestMonday.AddDays(1),
            [("potato", 1.0, "kg")]);

        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        var plan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == TestMonday);
        var items = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(
            plan.GroceryItems!, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;

        var potato = items.Single(i => i.NormalizedKey!.Contains("potato"));
        Assert.Equal(1500.0, potato.Quantity!.Value, precision: 3);
        Assert.Equal("g", potato.UnitText);
    }

        [Fact]
        public async Task RecomputeForWeekAsync_RequiredQuantityShape_ExtractsQuantityAndUnit()
        {
                var recipeId = Guid.NewGuid();
                _db.Recipes.Add(new Recipe
                {
                        Id = recipeId,
                        Name = "SchemaOrg Recipe",
                        RawMetadata =
                                """
                                {
                                    "recipeIngredient": ["garlic cloves"],
                                    "supply": [
                                        {
                                            "name": "garlic cloves",
                                            "requiredQuantity": {
                                                "value": 4,
                                                "unitText": "piece"
                                            }
                                        }
                                    ]
                                }
                                """,
                        StructuredContent = BuildCanonicalContent([("garlic cloves", "4", "piece")]),
                });
                _db.CalendarEvents.Add(new CalendarEvent
                {
                        Id = Guid.NewGuid(),
                        Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                        Date = TestMonday,
                        Status = CalendarEventStatus.Planned,
                });
                await _db.SaveChangesAsync();

                await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

                var items = await GetGroceryItemsAsync(TestMonday);
                var garlic = items.Single(i => i.NormalizedKey!.Contains("garlic"));
                Assert.Equal(4.0, garlic.Quantity);
                Assert.Equal("piece", garlic.UnitText);
        }

    [Fact]
    public async Task RecomputeForWeekAsync_UnknownUnit_KeptAsSeparateBucket()
    {
        await SeedRecipeWithSupplyAsync(TestMonday, [("salt", 1.0, "pinch")]);
        await SeedRecipeWithSupplyAsync(TestMonday.AddDays(1), [("salt", 1.0, "pinch")]);

        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        var plan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == TestMonday);
        var items = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(
            plan.GroceryItems!, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;

        var salt = items.Single(i => i.NormalizedKey!.Contains("salt"));
        Assert.Equal("pinch", salt.UnitText);
        Assert.Equal(2.0, salt.Quantity);
    }

    [Fact]
    public async Task RecomputeForWeekAsync_NullUnit_RemainsUndeclared()
    {
        for (int i = 0; i < 3; i++)
            await SeedRecipeWithSupplyAsync(TestMonday.AddDays(i),
                [("onion", 1.0, null)]);

        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        var plan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == TestMonday);
        var items = JsonSerializer.Deserialize<List<GroceryLineItemDto>>(
            plan.GroceryItems!, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;

        var onion = items.Single(i => i.NormalizedKey!.Contains("onion"));
        Assert.Null(onion.UnitText);
        Assert.Equal(3.0, onion.Quantity);
    }

    // ── Property-Based Tests ──────────────────────────────────────────────────
    //
    // FsCheck 3.x does not support async property bodies. These tests use a
    // manual 100-iteration loop driven by FsCheck generators, running each
    // iteration against a fresh week (unique Monday) to avoid cross-iteration
    // interference in the shared in-memory DB.

    // Feature: grocery-section-categorization, Property 6: same-key same-unit quantity aggregation
    // For any two supply items with the same normalizedKey and the same unitText, the
    // GroceryRecomputeService SHALL produce exactly one GroceryLineItem whose quantity
    // equals the arithmetic sum of the two input quantities.
    // Validates: Requirements 3.4, 3.11
    [Fact]
    public async Task P6_SameKeySameUnit_QuantitiesAreAggregated()
    {
        var units = new[] { "g", "kg", "ml", "L", "cup", "tbsp", "tsp", "pcs", "oz" };
        var rng = new Random(42);
        var baseDate = new DateOnly(2026, 1, 1);

        for (int i = 0; i < 100; i++)
        {
            // Unique ingredient name per iteration to avoid cross-iteration interference
            var name = $"p6ingredient{i:D3}";
            var q1 = (double)rng.Next(1, 501);
            var q2 = (double)rng.Next(1, 501);
            var unit = units[rng.Next(units.Length)];

            var monday = UniqueMonday(baseDate, i * 7, 3000);

            // Future weeks inherit automatic family1; this numeric property needs a known matching basis.
            await SeedRecipeWithSupplyAsync(monday, [(name, q1, unit)], basis: 1);
            await SeedRecipeWithSupplyAsync(monday.AddDays(1), [(name, q2, unit)], basis: 1);

            await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

            var items = await GetGroceryItemsAsync(monday);
            var normalizedName = IngredientNormalizer.Normalize(name);
            // Only metric families convert; culinary and declared count units retain their amounts.
            var expectedUnit = unit switch { "kg" => "g", "L" => "ml", _ => unit };
            var expectedQuantity = (q1 + q2) * (unit is "kg" or "L" ? 1000 : 1);
            var matching = items.Where(x => x.NormalizedKey == normalizedName && x.UnitText == expectedUnit).ToList();

            Assert.Single(matching);
            Assert.NotNull(matching[0].Quantity);
            Assert.Equal(expectedQuantity, matching[0].Quantity!.Value, precision: 4);
        }
    }

    // Feature: grocery-section-categorization, Property 7: different-unit separation
    // For any two supply items with the same normalizedKey but different unitText values,
    // the GroceryRecomputeService SHALL produce exactly two separate GroceryLineItem entries
    // — one per unit.
    // Validates: Requirements 3.5
    [Fact]
    public async Task P7_SameKey_DifferentUnits_ProducesSeparateLineItems()
    {
        var unitPairs = new (string, string)[]
        {
            ("tsp", "oz"), ("pcs", "g"), ("kg", "cup"), ("oz", "ml"),
        };
        var rng = new Random(43);
        var baseDate = new DateOnly(2027, 1, 1);

        for (int i = 0; i < 100; i++)
        {
            // Use a unique ingredient name per iteration to avoid cross-iteration interference
            // in the shared in-memory DB (different iterations may land on the same Monday).
            var name = $"p7ingredient{i:D3}";
            var (unit1, unit2) = unitPairs[rng.Next(unitPairs.Length)];
            var q1 = (double)rng.Next(1, 501);
            var q2 = (double)rng.Next(1, 501);

            var monday = UniqueMonday(baseDate, i * 7, 3000);

            // Separate verified contributors isolate aggregation from ambiguous same-name binding.
            await SeedRecipeWithSupplyAsync(monday, [(name, q1, unit1)]);
            await SeedRecipeWithSupplyAsync(monday.AddDays(1), [(name, q2, unit2)]);

            await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

            var items = await GetGroceryItemsAsync(monday);
            var normalizedName = IngredientNormalizer.Normalize(name);
            var matching = items.Where(x => x.NormalizedKey == normalizedName).ToList();
            var expectedUnit1 = unit1 == "kg" ? "g" : unit1;
            var expectedUnit2 = unit2 == "kg" ? "g" : unit2;

            Assert.Equal(2, matching.Count);
            var unitSet = matching.Select(x => x.UnitText).ToHashSet();
            Assert.Contains(expectedUnit1, unitSet);
            Assert.Contains(expectedUnit2, unitSet);
        }
    }

    // Feature: grocery-section-categorization, Property 8: recomputation determinism
    // For any set of recipes assigned to a week plan, computing grocery_items twice from
    // the same recipe set SHALL produce arrays that are identical when sorted by
    // (normalizedKey, unitText).
    // Validates: Requirements 5b.9, 6.5
    [Fact]
    public async Task P8_RecomputationIsDeterministic()
    {
        var units = new[] { "g", "kg", "ml", "cup", "pcs" };
        var rng = new Random(44);
        var baseDate = new DateOnly(2028, 1, 1);

        for (int i = 0; i < 50; i++)
        {
            var count = rng.Next(1, 5);
            var monday = UniqueMonday(baseDate, i * 7, 3000);

            // Use unique ingredient names per iteration to avoid cross-iteration interference
            var supplies = Enumerable.Range(0, count)
                .Select(j => ($"p8ingredient{i:D3}x{j}", (double?)rng.Next(1, 201), (string?)units[rng.Next(units.Length)]))
                .ToList();

            await SeedRecipeWithSupplyAsync(monday, supplies);

            // First computation
            await _service.RecomputeForWeekAsync(monday, CancellationToken.None);
            var first = (await GetGroceryItemsAsync(monday))
                .OrderBy(x => x.NormalizedKey).ThenBy(x => x.UnitText)
                .Select(x => $"{x.NormalizedKey}|{x.UnitText}|{x.Quantity}")
                .ToList();

            // Second computation (same data, no changes)
            await _service.RecomputeForWeekAsync(monday, CancellationToken.None);
            var second = (await GetGroceryItemsAsync(monday))
                .OrderBy(x => x.NormalizedKey).ThenBy(x => x.UnitText)
                .Select(x => $"{x.NormalizedKey}|{x.UnitText}|{x.Quantity}")
                .ToList();

            Assert.Equal(first, second);
        }
    }

    // Feature: grocery-section-categorization, Property 9: grocery state immutability
    // For any weekly_plans row with an existing grocery_state, calling
    // GroceryRecomputeService.RecomputeForWeekAsync SHALL leave grocery_state
    // byte-for-byte unchanged.
    // Validates: Requirements 5b.8
    [Fact]
    public async Task P9_GroceryStateIsNotMutatedByRecompute()
    {
        var groceryKeys = new[] { "Chicken", "Broccoli", "Onion", "Garlic", "Flour", "Milk", "Eggs", "Butter", "Rice", "Pasta" };
        var rng = new Random(45);
        var baseDate = new DateOnly(2029, 1, 1);

        for (int i = 0; i < 100; i++)
        {
            var monday = UniqueMonday(baseDate, i * 7, 3000);

            // Build a random grocery_state dict
            var count = rng.Next(0, 6);
            var stateDict = groceryKeys
                .OrderBy(_ => rng.Next())
                .Take(count)
                .ToDictionary(k => k, _ => rng.Next(2) == 0);
            var groceryStateJson = JsonSerializer.Serialize(stateDict);

            // Pre-create the weekly_plans row with the known grocery_state
            _db.WeeklyPlans.Add(new WeeklyPlan
            {
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft,
                GroceryState = groceryStateJson,
                GroceryItems = "[]",
            });
            await _db.SaveChangesAsync();

            // Seed a recipe so recompute has something to process
            await SeedRecipeWithSupplyAsync(monday, [("onion", 1.0, "pcs")]);

            // Act
            if (stateDict.Count > 0)
            {
                var error = await Assert.ThrowsAsync<GroceryMutationConflictException>(() => _service.RecomputeForWeekAsync(monday, CancellationToken.None));
                Assert.Equal("active_legacy_list", error.Code);
            }
            else await _service.RecomputeForWeekAsync(monday, CancellationToken.None);

            // Nonempty historical name maps remain untouched behind the fence.
            var plan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == monday);
            if (stateDict.Count > 0) Assert.Equal(groceryStateJson, plan.GroceryState);
            else Assert.All(JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState)!.Values, value => Assert.False(value));
        }
    }

    [Fact]
    public async Task Recompute_PreservesGroceryState()
    {
        // Arrange: create a weekly plan with a grocery_state
        var groceryState = new Dictionary<string, bool> { ["Chicken"] = true, ["Broccoli"] = false };
        var groceryStateJson = JsonSerializer.Serialize(groceryState);

        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = TestMonday,
            Status = WeeklyPlanStatus.Draft,
            GroceryState = groceryStateJson,
            GroceryItems = "[]",
        };
        _db.WeeklyPlans.Add(plan);

        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            RawMetadata = BuildRawMetadata([("chicken", 200.0, "g")]),
            StructuredContent = BuildCanonicalContent([("chicken", "200", "g")]),
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = TestMonday,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act
        var error = await Assert.ThrowsAsync<GroceryMutationConflictException>(() => _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None));
        Assert.Equal("active_legacy_list", error.Code);

        // Assert: grocery_state is unchanged
        var updatedPlan = await _db.WeeklyPlans.FirstAsync(p => p.WeekStartDate == TestMonday);
        Assert.Equal(groceryStateJson, updatedPlan.GroceryState);
    }

    [Fact]
    public async Task GroceryExtra_RecomputePreservesOccurrenceSnapshot()
    {
        var extra = GroceryExtraOccurrence.Create(Guid.NewGuid(), Guid.NewGuid(), TestMonday,
            "Coffee", "coffee", "Beverages", new DateTimeOffset(2025, 1, 6, 12, 0, 0, TimeSpan.Zero));
        extra.Checked = true;
        extra.Version = 4;
        _db.GroceryExtraOccurrences.Add(extra);
        await _db.SaveChangesAsync();

        await _service.RecomputeForWeekAsync(TestMonday, CancellationToken.None);

        _db.ChangeTracker.Clear();
        var preserved = await _db.GroceryExtraOccurrences.SingleAsync();
        Assert.Equal(extra.Id, preserved.Id);
        Assert.Equal(extra.LineageId, preserved.LineageId);
        Assert.Equal("Coffee", preserved.Name);
        Assert.Equal("Beverages", preserved.GrocerySection);
        Assert.True(preserved.Checked);
        Assert.Equal(4, preserved.Version);
    }
}
