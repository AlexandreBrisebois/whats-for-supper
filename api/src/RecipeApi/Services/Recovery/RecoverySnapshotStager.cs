using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Portability;

namespace RecipeApi.Services;

internal static class RecoverySnapshotStager
{
    internal static async Task<RecoveryManifest> ValidateAndStageAsync(string source, string stage, Guid id, CancellationToken ct, bool demo = false) =>
        await RecoveryVocabularyCoordinator.StageCurrentSnapshotAsync(
            await RecoverySnapshotReader.ReadCurrentSnapshotAsync(source, id, demo, ct), stage, null, ct);

    internal static IEnumerable<string> SafeFiles(string directory)
    {
        RecoverySnapshotService.RejectLinks(directory);
        foreach (var entry in Directory.EnumerateFileSystemEntries(directory))
        {
            RecoverySnapshotService.RejectLinks(entry);
            if (Directory.Exists(entry)) { foreach (var file in SafeFiles(entry)) yield return file; }
            else yield return entry;
        }
    }

    internal static async Task WriteRecipeMetadataAsync(JsonElement row, string folder, CancellationToken ct)
    {
        var id = row.GetProperty("id").GetGuid();
        string? Str(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        int Int(string col, int fallback = 0) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : fallback;
        bool Bool(string col, bool fallback = false) => row.TryGetProperty(col, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : fallback;
        bool? NullableBool(string col) => row.TryGetProperty(col, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;
        Guid? NullableGuid(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String && v.TryGetGuid(out var g) ? g : null;
        DateTimeOffset? NullableDto(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String && DateTimeOffset.TryParse(v.GetString(), out var d) ? d : null;
        string[]? StrArray(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToArray() : null;
        string? JsonCol(string col) => row.TryGetProperty(col, out var v) && v.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined)
            ? (v.ValueKind == JsonValueKind.String ? v.GetString() : v.GetRawText()) : null;

        var info = new RecipeInfo
        {
            Id = id,
            Name = Str("name"),
            Description = Str("description"),
            Notes = Str("notes"),
            Rating = (RecipeRating)Int("rating"),
            AddedBy = NullableGuid("added_by"),
            SourceUrl = Str("source_url"),
            CuisineType = Str("cuisine_type"),
            MealTypes = StrArray("meal_types"),
            TotalTime = Str("total_time"),
            Language = Str("in_language"),
            ImageCount = Int("image_count"),
            FinishedDishImageIndex = Int("finished_dish_index", -1),
            IsSynthesized = Bool("is_synthesized"),
            IsReady = Bool("is_ready"),
            IsDiscoverable = Bool("is_discoverable"),
            RotationVersion = 1,
            RotationHumanOff = Bool("rotation_human_off"),
            RotationSource = Str("rotation_source") ?? "Unknown",
            CookedSuppressed = Bool("cooked_suppressed"),
            SupperSuitable = NullableBool("supper_suitable"),
            IsVegetarian = NullableBool("is_vegetarian"),
            DeletedAt = NullableDto("deleted_at"),
            LastCookedDate = NullableDto("last_cooked_date"),
            CreatedAt = NullableDto("created_at") ?? default
        };
        await File.WriteAllTextAsync(Path.Combine(folder, "recipe.info"),
            JsonSerializer.Serialize(info, JsonDefaults.CamelCase), ct);

        var recipe = new Recipe
        {
            Id = id,
            Name = info.Name,
            Description = info.Description,
            SourceUrl = info.SourceUrl,
            CuisineType = info.CuisineType,
            MealTypes = info.MealTypes,
            TotalTime = info.TotalTime,
            InLanguage = info.Language,
            PrepTime = Str("prep_time"),
            CookTime = Str("cook_time"),
            Servings = row.TryGetProperty("servings", out var sv) && sv.ValueKind == JsonValueKind.Number ? (int?)sv.GetInt32() : null,
            IsVegetarian = info.IsVegetarian,
            StructuredContent = JsonCol("structured_content"),
            RawMetadata = JsonCol("raw_metadata")
        };
        var recipeJson = PortableRecipeEnvelopeBuilder.BuildStrictBoundary1RecipeJson(recipe);
        await File.WriteAllTextAsync(Path.Combine(folder, "recipe.json"), recipeJson, ct);
    }
}
