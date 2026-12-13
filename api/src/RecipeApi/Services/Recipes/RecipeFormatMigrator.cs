using RecipeApi.Services.Recipes;
using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record RecipeFormatMigrationResult(
    int MigratedRecipes,
    int RecomputedWeeks,
    long ElapsedMilliseconds,
    IReadOnlyList<Guid> FailedRecipeIds);

/// <summary>
/// DEPRECATED one-time upgrade of recipes left in the retired content format (no canonical content, or a
/// <c>content_schema_version</c> other than 2). Run by the <c>recipe-format-migration</c> workflow.
/// Delete this class, its processor and the workflow once every household has run it.
/// </summary>
public sealed partial class RecipeFormatMigrator(
    RecipeDbContext db,
    FoodVocabularyStore vocabulary,
    GroceryRecomputeService groceries,
    DeploymentCalendar calendar,
    IClock clock,
    ILogger<RecipeFormatMigrator>? logger = null)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed record PreparedRecipeUpgrade(
        string StructuredContent,
        string? FoodMappingEvidence,
        int? Servings,
        string Ingredients);

    private sealed record MigrationScope(
        List<Recipe> RecipesToMigrate,
        List<WeeklyPlan> AllPlans,
        List<WeeklyPlan> LegacyPlans);

    private readonly ILogger<RecipeFormatMigrator> _logger = logger ?? NullLogger<RecipeFormatMigrator>.Instance;

    public async Task<RecipeFormatMigrationResult> MigrateAsync(CancellationToken ct = default)
    {
        var stopwatch = Stopwatch.StartNew();

        var scope = await LoadMigrationScopeAsync(ct);
        if (scope.RecipesToMigrate.Count == 0 && scope.LegacyPlans.Count == 0)
        {
            stopwatch.Stop();
            return new RecipeFormatMigrationResult(0, 0, stopwatch.ElapsedMilliseconds, []);
        }

        var now = clock.UtcNow;
        var failed = await ApplyUpgradesInTransactionAsync(scope, now, ct);

        var recomputedWeeks = await RecomputeAffectedWeeksAsync(scope.AllPlans, now, ct);

        stopwatch.Stop();
        _logger.LogInformation(
            "Recipe format migration upgraded {MigratedCount} recipe(s), failed {FailedCount} and recomputed {WeekCount} week(s) in {ElapsedMs} ms",
            scope.RecipesToMigrate.Count - failed.Length, failed.Length, recomputedWeeks, stopwatch.ElapsedMilliseconds);

        return new RecipeFormatMigrationResult(
            scope.RecipesToMigrate.Count - failed.Length, recomputedWeeks, stopwatch.ElapsedMilliseconds, failed);
    }

    private async Task<MigrationScope> LoadMigrationScopeAsync(CancellationToken ct)
    {
        // Stream the library so only the recipes that need an upgrade stay in memory.
        var staleIds = new List<Guid>();
        await foreach (var recipe in db.Recipes.IgnoreQueryFilters().AsNoTracking().AsAsyncEnumerable().WithCancellation(ct))
        {
            if (NeedsMigration(recipe)) staleIds.Add(recipe.Id);
        }

        var toMigrate = staleIds.Count == 0
            ? []
            : await db.Recipes.IgnoreQueryFilters().Where(recipe => staleIds.Contains(recipe.Id)).ToListAsync(ct);

        var plans = await db.WeeklyPlans.ToListAsync(ct);
        var legacyPlans = plans.Where(IsLegacyGroceryPlan).ToList();

        return new MigrationScope(toMigrate, plans, legacyPlans);
    }

    private async Task<Guid[]> ApplyUpgradesInTransactionAsync(MigrationScope scope, DateTimeOffset now, CancellationToken ct)
    {
        var authority = await vocabulary.CaptureAuthorityAsync(null, ct);
        authority.Validate();

        var upgrades = scope.RecipesToMigrate
            .AsParallel().AsOrdered()
            .Select(recipe => (Recipe: recipe, Upgrade: TryComputeRecipeUpgrade(recipe, authority)))
            .ToArray();

        await using var transaction = await db.Database.BeginTransactionAsync(ct);

        foreach (var (recipe, upgrade) in upgrades)
        {
            if (upgrade is not null) ApplyRecipeUpgrade(recipe, upgrade, now);
        }

        foreach (var plan in scope.LegacyPlans)
        {
            ResetLegacyPlanGroceries(plan);
        }

        await db.SaveChangesAsync(ct);
        if (transaction is not null)
        {
            await transaction.CommitAsync(ct);
        }

        return upgrades.Where(x => x.Upgrade is null).Select(x => x.Recipe.Id).ToArray();
    }

    // One unconvertible recipe must not hold back the rest of the library.
    private PreparedRecipeUpgrade? TryComputeRecipeUpgrade(Recipe recipe, FoodVocabularyAuthority authority)
    {
        try
        {
            return ComputeRecipeUpgrade(recipe, authority);
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not OutOfMemoryException)
        {
            _logger.LogError(ex, "Recipe format migration could not convert recipe {RecipeId}", recipe.Id);
            return null;
        }
    }

    private async Task<int> RecomputeAffectedWeeksAsync(IReadOnlyCollection<WeeklyPlan> plans, DateTimeOffset now, CancellationToken ct)
    {
        var eventDates = await db.SupperDishes
            .AsNoTracking()
            .Where(x => x.Occurrence != null && x.Occurrence.Status != CalendarEventStatus.Skipped)
            .Select(x => x.Occurrence!.Date)
            .Distinct()
            .ToListAsync(ct);

        var weeksToRecompute = plans.Select(x => x.WeekStartDate)
            .Concat(eventDates.Select(DeploymentCalendar.Monday))
            .Distinct()
            .Order()
            .ToArray();

        var calendarContext = calendar.Capture(now);
        foreach (var monday in weeksToRecompute)
        {
            await groceries.RecomputeForWeekAsync(monday, ct, calendarContext);
        }

        return weeksToRecompute.Length;
    }

    private static bool NeedsMigration(Recipe recipe)
    {
        if (!recipe.IsReady && string.IsNullOrWhiteSpace(recipe.Ingredients) && string.IsNullOrWhiteSpace(recipe.RawMetadata))
            return false;

        if (string.IsNullOrWhiteSpace(recipe.StructuredContent))
            return true;

        try
        {
            var existing = StructuredRecipeContentStore.Read(recipe);
            return existing is null || existing.ContentSchemaVersion != 2;
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            return true;
        }
    }

    private static bool IsLegacyGroceryPlan(WeeklyPlan plan)
    {
        try
        {
            var rows = GroceryRowState.Rows(plan);
            GroceryRowState.RequireCurrent(plan, rows);
            return false;
        }
        catch (Exception ex) when (ex is JsonException or GroceryMutationConflictException)
        {
            return true;
        }
    }

    private static void ResetLegacyPlanGroceries(WeeklyPlan plan)
    {
        plan.GroceryItems = "[]";
        plan.GroceryState = "{}";
        plan.GroceryCheckedDemandBaselines = "{}";
        plan.GroceryDemandEvidence = "{}";
        if (!GroceryRowState.IsVersion(plan.GroceryListVersion))
            plan.GroceryListVersion = "1";
        plan.ServingInputVersion = null;
        plan.ServingAppliedVersion = null;
        plan.ServingRefreshStatus = null;
        plan.ServingRefreshWorkflowId = null;
        plan.GroceryResetSummaryVersion = null;
    }

    private static PreparedRecipeUpgrade ComputeRecipeUpgrade(Recipe recipe, FoodVocabularyAuthority authority)
    {
        var sourceRevision = StructuredRecipeContentStore.InspectSourceRevision(new Recipe
        {
            Id = recipe.Id,
            SourceUrl = recipe.SourceUrl,
            RawMetadata = recipe.RawMetadata
        });

        var servings = recipe.Servings is > 0 ? recipe.Servings : LegacyMetadataParser.ResolveServings(recipe.RawMetadata);
        var ingredientTexts = LegacyMetadataParser.ReadIngredientTexts(recipe);
        var lines = ingredientTexts
            .Where(text => !string.IsNullOrWhiteSpace(text))
            .Select(text => LegacyMetadataParser.ParseIngredientLine(text, sourceRevision))
            .ToArray();
        var sections = LegacyMetadataParser.ParseInstructionSections(recipe.RawMetadata);

        var initialContent = new StructuredRecipeContent(
            2,
            Guid.NewGuid().ToString("N"),
            sourceRevision,
            servings,
            lines,
            sections);

        var discoveredContent = CookingStepRelationshipProducer.Discover(initialContent);
        var alignedMetadata = JsonSerializer.Serialize(new
        {
            recipeIngredient = discoveredContent.IngredientLines.Select(StructuredRecipeContentStore.Render).ToArray()
        }, Json);

        var operationId = ComputeDeterministicOperationId(recipe.Id, sourceRevision);
        var mapped = FoodMappingQualification.Prepare(
            new StructuredRecipeExport(recipe.Id, discoveredContent, alignedMetadata),
            authority,
            operationId);

        StructuredRecipeContentStore.ValidateContent(mapped.Export.Content);

        return new PreparedRecipeUpgrade(
            JsonSerializer.Serialize(mapped.Export.Content, Json),
            mapped.Evidence,
            mapped.Export.Content.Servings,
            JsonSerializer.Serialize(mapped.Export.Content.IngredientLines.Select(StructuredRecipeContentStore.Render), Json));
    }

    private static void ApplyRecipeUpgrade(Recipe recipe, PreparedRecipeUpgrade upgrade, DateTimeOffset now)
    {
        recipe.StructuredContent = upgrade.StructuredContent;
        recipe.FoodMappingEvidence = upgrade.FoodMappingEvidence;
        recipe.Servings = upgrade.Servings;
        recipe.Ingredients = upgrade.Ingredients;
        recipe.UpdatedAt = now;
    }

    private static Guid ComputeDeterministicOperationId(Guid recipeId, string sourceRevision)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"wfs-startup-migration:{recipeId:D}:{sourceRevision}"));
        Span<byte> guidBytes = stackalloc byte[16];
        hash.AsSpan(0, 16).CopyTo(guidBytes);
        guidBytes[6] = (byte)((guidBytes[6] & 0x0F) | 0x50);
        guidBytes[8] = (byte)((guidBytes[8] & 0x3F) | 0x80);
        var id = new Guid(guidBytes, bigEndian: true);
        return id == Guid.Empty ? Guid.NewGuid() : id;
    }

    private static partial class LegacyMetadataParser
    {
        private const string ScalarPattern =
            @"(?:[0-9]+\s+[0-9]+/[0-9]+|[0-9]+\s*[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|[0-9]+/[0-9]+|[0-9]+(?:[.,][0-9]+)?|[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])";

        private const string UnitPattern =
            @"cuillères?\s+à\s+(?:soupe|thé|café)|cuillerées?\s+à\s+(?:soupe|thé|café)|" +
            @"c\.\s*à\s*(?:soupe|thé|café|s\.?|t\.?)|c\s+à\s+(?:soupe|thé|café|s|t)|" +
            @"tablespoons?|teaspoons?|tbsp\.?|tbsps|tsp\.?|tsps|tasses?|tasse\(s\)|cups?|cup\(s\)|" +
            @"millilit(?:er|re)s?|kilogram(?:me)?s?|milligram(?:me)?s?|decilit(?:er|re)s?|centilit(?:er|re)s?|" +
            @"gram(?:me)?s?|lit(?:er|re)s?|ounces?|pounds?|kg|mg|ml|cl|dl|oz|lbs?|g|l|" +
            @"boîtes?|cans?|sachets?|packets?|pincées?|pinche?s?|units?";

        [GeneratedRegex(
            @"^\s*(?<amt>" + ScalarPattern + @"(?:\s*(?:[-–]|à|to)\s*" + ScalarPattern + @")?)" +
            @"(?:\s*(?<unit>" + UnitPattern + @")(?![\p{L}\p{M}])(?:\s*\([^)]*\))?)?" +
            @"\s*(?:(?:of|de|du|des)\s+|d['’]\s*)?(?<rest>.+?)\s*$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
        private static partial Regex IngredientLineRegex();

        [GeneratedRegex(@"\s+(?:à|to)\s+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
        private static partial Regex RangeConnectorRegex();

        [GeneratedRegex(@"^\s*([1-9][0-9]*)\s*(?:portion\(s\)|serving\(s\))?\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
        private static partial Regex NumericOrParenthesizedYieldRegex();

        [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant)]
        private static partial Regex WhitespaceRegex();

        public static List<string> ReadIngredientTexts(Recipe recipe)
        {
            var fromColumn = RecipeMapper.DeserializeIngredients(recipe.Ingredients);
            if (fromColumn.Count > 0 || recipe.Ingredients is not null)
                return fromColumn;

            using var doc = TryParseJsonObject(recipe.RawMetadata);
            if (doc is null)
                return [];

            var root = doc.RootElement;
            if ((root.TryGetProperty("recipeIngredient", out var raw) || root.TryGetProperty("ingredients", out raw))
                && raw.ValueKind == JsonValueKind.Array)
            {
                return raw.EnumerateArray()
                    .Where(x => x.ValueKind == JsonValueKind.String)
                    .Select(x => x.GetString() ?? string.Empty)
                    .Where(x => !string.IsNullOrWhiteSpace(x))
                    .ToList();
            }

            if (root.TryGetProperty("supply", out var supply) && supply.ValueKind == JsonValueKind.Array)
            {
                return supply.EnumerateArray()
                    .Where(x => x.ValueKind == JsonValueKind.Object && x.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String)
                    .Select(x => x.GetProperty("name").GetString() ?? string.Empty)
                    .Where(x => !string.IsNullOrWhiteSpace(x))
                    .ToList();
            }

            return [];
        }

        public static RecipeIngredientLineDto ParseIngredientLine(string rawText, string sourceRevision)
        {
            var trimmed = rawText.Trim();
            var match = IngredientLineRegex().Match(trimmed);
            if (match.Success)
            {
                var rawAmount = match.Groups["amt"].Value.Trim();
                var normalizedAmount = RangeConnectorRegex().Replace(rawAmount, "–");
                var amount = QuantityMath.Parse(normalizedAmount);
                var description = match.Groups["rest"].Value.Trim();
                if (amount is not null && QuantityMath.IsCanonical(amount) && !string.IsNullOrWhiteSpace(description))
                {
                    var unit = NormalizeUnit(match.Groups["unit"].Success ? match.Groups["unit"].Value : null);
                    var rawMatches = string.Equals(normalizedAmount, rawAmount, StringComparison.Ordinal)
                        || QuantityMath.Parse(rawAmount) == amount;
                    var amountText = rawMatches ? rawAmount : null;
                    return CreateIngredientLine(description, amount, amountText, unit, sourceRevision);
                }
            }

            return CreateIngredientLine(trimmed, amount: null, amountText: null, unit: null, sourceRevision);
        }

        public static IReadOnlyList<RecipeInstructionSectionDto> ParseInstructionSections(string? rawMetadata)
        {
            if (string.IsNullOrWhiteSpace(rawMetadata))
                return [];

            try
            {
                var parsed = RecipeExtractionParser.ParseAndNormalize(rawMetadata);
                if (parsed.Recipe?.RecipeInstructions is { Count: > 0 } sections)
                {
                    return sections
                        .Select(section =>
                        {
                            var steps = (section.ItemListElement ?? [])
                                .Where(step => !string.IsNullOrWhiteSpace(step.Text))
                                .Select(step => new RecipeInstructionStepDto(Guid.NewGuid(), step.Text!, Guid.NewGuid().ToString("N"), []))
                                .ToArray();
                            return steps.Length == 0
                                ? null
                                : new RecipeInstructionSectionDto(Guid.NewGuid(), string.IsNullOrWhiteSpace(section.Name) ? null : section.Name, steps);
                        })
                        .Where(section => section is not null)
                        .Cast<RecipeInstructionSectionDto>()
                        .ToArray();
                }

                using var doc = TryParseJsonObject(rawMetadata);
                if (doc is not null && doc.RootElement.TryGetProperty("recipeInstructions", out var instructions))
                {
                    if (instructions.ValueKind == JsonValueKind.String)
                        return CreateSingleStepSections(instructions.GetString());

                    if (instructions.ValueKind == JsonValueKind.Object
                        && instructions.TryGetProperty("text", out var stepText)
                        && stepText.ValueKind == JsonValueKind.String)
                    {
                        return CreateSingleStepSections(stepText.GetString());
                    }
                }
            }
            catch (JsonException)
            {
                return [];
            }

            return [];
        }

        public static int? ResolveServings(string? rawMetadata)
        {
            var parsed = RecipeServings.FromMetadata(rawMetadata);
            if (parsed is > 0)
                return parsed;

            using var doc = TryParseJsonObject(rawMetadata);
            if (doc is null
                || !doc.RootElement.TryGetProperty("recipeYield", out var yieldProp)
                || yieldProp.ValueKind != JsonValueKind.String)
                return null;

            var text = yieldProp.GetString();
            if (string.IsNullOrWhiteSpace(text))
                return null;

            var match = NumericOrParenthesizedYieldRegex().Match(text);
            return match.Success && int.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var count) && count > 0
                ? count
                : null;
        }

        private static RecipeIngredientLineDto CreateIngredientLine(
            string description,
            GroceryQuantity? amount,
            string? amountText,
            RecipeUnitDto? unit,
            string sourceRevision) => new()
            {
                Id = Guid.NewGuid(),
                Description = description,
                Amount = amount,
                AmountText = amountText,
                Unit = unit,
                Scaling = "proportional",
                Package = null,
                Shopping = new RecipeShoppingAssociationDto(description, null, null),
                Provenance = new RecipeIngredientProvenanceDto("source", sourceRevision, [])
            };

        private static RecipeUnitDto? NormalizeUnit(string? rawUnit)
        {
            if (string.IsNullOrWhiteSpace(rawUnit))
                return null;

            var key = WhitespaceRegex().Replace(rawUnit.Normalize(NormalizationForm.FormC).Trim().ToLowerInvariant(), " ");
            return key switch
            {
                "unit" or "units" => null,
                "c. à s." or "c. à s" or "c à s" or "c. à soupe" or "c à soupe" => new("c. à soupe", null),
                "c. à t." or "c. à t" or "c à t" or "c. à thé" or "c à thé" or "cuillère à café" or "cuillères à café" => new("c. à thé", null),
                "cup(s)" => new("cup", null),
                "tasse(s)" => new("tasse", null),
                _ => new(rawUnit.Trim(), null)
            };
        }

        private static IReadOnlyList<RecipeInstructionSectionDto> CreateSingleStepSections(string? text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return [];

            return
            [
                new RecipeInstructionSectionDto(
                    Guid.NewGuid(),
                    null,
                    [new RecipeInstructionStepDto(Guid.NewGuid(), text, Guid.NewGuid().ToString("N"), [])])
            ];
        }

        private static JsonDocument? TryParseJsonObject(string? rawJson)
        {
            if (string.IsNullOrWhiteSpace(rawJson))
                return null;

            try
            {
                var doc = JsonDocument.Parse(rawJson);
                if (doc.RootElement.ValueKind == JsonValueKind.Object)
                    return doc;

                doc.Dispose();
                return null;
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }
}
