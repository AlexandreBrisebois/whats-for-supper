using System.Text.Json;
using System.Text.Json.Nodes;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class RecoverySnapshotStager
{
    internal static async Task<RecoveryManifest> ValidateAndStageAsync(string source, string stage, Guid id, CancellationToken ct, bool demo = false)
    {
        RecoverySnapshotService.RejectLinks(source);
        if (demo && !Directory.Exists(Path.Combine(source, "recipes")))
            throw new InvalidDataException("Demo asset directory is missing; recapture the prepared baseline.");
        var manifestPath = Path.Combine(source, "manifest.json");
        if (!File.Exists(manifestPath)) throw new InvalidDataException("Snapshot manifest is missing; legacy exports support merge only.");
        RecoverySnapshotService.RejectLinks(manifestPath);
        var manifest = JsonSerializer.Deserialize<RecoveryManifest>(await File.ReadAllTextAsync(manifestPath, ct), RecoverySnapshotService.Json)
            ?? throw new InvalidDataException("Invalid manifest.");
        if (RecoverySnapshotReader.IsCurrentFormat(manifest.Version, demo))
            return await RecoveryVocabularyCoordinator.StageCurrentSnapshotAsync(await RecoverySnapshotReader.ReadCurrentSnapshotAsync(source, id, demo, ct), stage, null, ct);
        var tables = RecoverySnapshotReader.FormatTables(manifest.Version, demo, manifest.Tables);
        if (manifest.Version != (demo ? 2 : 1) || manifest.Id != id || manifest.Tables is null || !manifest.Tables.SequenceEqual(tables) || manifest.Files is null)
            throw new InvalidDataException("Unsupported or incomplete snapshot format.");
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in manifest.Files)
        {
            if (file is null || file.Path is null || file.Path.Contains('\\') || Path.IsPathRooted(file.Path) || file.Path.Split('/').Any(p => p is "" or "." or "..") || !names.Add(file.Path) || file.Length < 0)
                throw new InvalidDataException("Unsafe or duplicate inventory path.");
            var original = Path.Combine(source, file.Path);
            if (!File.Exists(original)) throw new InvalidDataException($"Missing required artifact: {file.Path}");
            RecoverySnapshotService.RejectLinks(original);
            var copied = Path.Combine(stage, file.Path.StartsWith("recipes/", StringComparison.Ordinal) ? file.Path[8..] : ".snapshot/" + file.Path);
            Directory.CreateDirectory(Path.GetDirectoryName(copied)!);
            await RecoverySnapshotService.CopyFileAsync(original, copied, ct);
            var actual = await RecoverySnapshotService.InventoryAsync(stage, copied, ct);
            if (actual.Length != file.Length || actual.Sha256 != file.Sha256) throw new InvalidDataException($"Integrity failure: {file.Path}");
        }
        var actualNames = SafeFiles(source).Select(p => Path.GetRelativePath(source, p).Replace('\\', '/')).Where(p => p != "manifest.json").ToHashSet(StringComparer.Ordinal);
        if (!actualNames.SetEquals(names)) throw new InvalidDataException("Snapshot contains unlisted artifacts.");
        foreach (var required in tables.Select(t => "tables/" + t + ".json").Append("weekly-household-interest.json"))
            if (!names.Contains(required)) throw new InvalidDataException($"Missing required artifact: {required}");
        if (demo)
        {
            if (!names.Contains("dispositions.json")) throw new InvalidDataException("Missing demo state dispositions; recapture required.");
            var dispositions = JsonSerializer.Deserialize<Dictionary<string, string>>(await File.ReadAllTextAsync(Path.Combine(stage, ".snapshot/dispositions.json"), ct), RecoverySnapshotService.Json);
            if (dispositions is null || !dispositions.OrderBy(p => p.Key).SequenceEqual(RecoveryDemoBaselineCoordinator.DemoDispositions.OrderBy(p => p.Key)))
                throw new InvalidDataException("Unsupported demo state dispositions; recapture required.");
        }
        using var household = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(stage, ".snapshot/tables/recipes.json"), ct));
        var ids = household.RootElement.EnumerateArray().Select(r => r.GetProperty("id").GetGuid().ToString()).ToHashSet();
        foreach (var name in names)
        {
            if (name.StartsWith("recipes/", StringComparison.Ordinal))
            {
                var parts = name.Split('/');
                if (parts.Length < 3 || !ids.Contains(parts[1]) || (parts[2] != "original" && name != $"recipes/{parts[1]}/hero.webp" && name != $"recipes/{parts[1]}/recovery-row.json"))
                    throw new InvalidDataException("Media inventory references an unknown recipe or artifact.");
            }
            else if (name != "weekly-household-interest.json" && !(demo && name == "dispositions.json") && !tables.Any(t => name == "tables/" + t + ".json")) throw new InvalidDataException("Unknown snapshot artifact.");
        }
        foreach (var row in household.RootElement.EnumerateArray())
        {
            var recipeId = row.GetProperty("id").GetGuid().ToString();
            var folder = Path.Combine(stage, recipeId);
            if (row.GetProperty("image_count").GetInt32() < 0) throw new InvalidDataException("Negative image count.");
            for (var i = 0; i < row.GetProperty("image_count").GetInt32(); i++)
                if (RecoverySnapshotService.ImageExtensions.Count(ext => names.Contains($"recipes/{recipeId}/original/{i}{ext}")) != 1)
                    throw new InvalidDataException($"Recipe {recipeId}: original/page {i} missing or ambiguous.");
            if (!names.Contains($"recipes/{recipeId}/recovery-row.json")) throw new InvalidDataException("Recipe metadata missing.");
            using var metadata = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(folder, "recovery-row.json"), ct));
            if (!JsonElement.DeepEquals(row, metadata.RootElement)) throw new InvalidDataException("Recipe metadata differs from authoritative row.");
            await WriteRecipeMetadataAsync(row, folder, ct);
        }
        return manifest;
    }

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

        var canonicalJson = JsonCol("canonical_content");
        var rawMetadata = JsonCol("raw_metadata");
        var servings = row.TryGetProperty("servings", out var sv) && sv.ValueKind == JsonValueKind.Number ? (int?)sv.GetInt32() : null;
        string recipeJson;
        if (!string.IsNullOrWhiteSpace(canonicalJson) &&
            StructuredRecipeContentStore.Read(new Recipe { Id = id, StructuredContent = canonicalJson }) is { } structured)
        {
            recipeJson = StructuredRecipeContentStore.ToSchemaOrgJson(structured, rawMetadata, info.Name, info.Description);
        }
        else if (!string.IsNullOrWhiteSpace(rawMetadata))
        {
            var node = JsonNode.Parse(rawMetadata)?.AsObject();
            if (node is not null)
            {
                node["@context"] ??= "https://schema.org/";
                node["@type"] ??= "Recipe";
                if (!string.IsNullOrWhiteSpace(info.Name) && node["name"] is null) node["name"] = info.Name;
                if (!string.IsNullOrWhiteSpace(info.Description) && node["description"] is null) node["description"] = info.Description;
                if (servings is > 0) node["recipeYield"] = $"{servings} portions";
                if (node["recipeIngredient"] is null)
                {
                    var list = RecipeService.DeserializeIngredients(JsonCol("ingredients"));
                    if (list.Count > 0) node["recipeIngredient"] = JsonSerializer.SerializeToNode(list);
                }
                recipeJson = node.ToJsonString(new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = true });
            }
            else recipeJson = rawMetadata;
        }
        else
        {
            var fallback = new SchemaOrgRecipe
            {
                Context = "https://schema.org/",
                Type = "Recipe",
                Name = info.Name ?? string.Empty,
                Description = info.Description,
                RecipeYield = servings is > 0 ? $"{servings} portions" : null,
                TotalTime = info.TotalTime,
                RecipeIngredient = RecipeService.DeserializeIngredients(JsonCol("ingredients"))
            };
            recipeJson = JsonSerializer.Serialize(fallback, new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = true });
        }
        await File.WriteAllTextAsync(Path.Combine(folder, "recipe.json"), recipeJson, ct);
    }
}
