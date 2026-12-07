using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

public sealed record RecipeLibraryExportManifest(
    int SchemaVersion,
    string ExportId,
    DateTimeOffset ExportedAtUtc,
    int RecipeCount,
    bool IncludeEmbeddings,
    string EmbeddingModel,
    bool IncludeNotes,
    bool HasIngredientCategories);

public sealed record RecipeLibraryExportResult(
    string ExportId,
    string ExportPath,
    int RecipesExported,
    int RecipesSkipped,
    int SidecarsWritten,
    bool IncludeEmbeddings,
    bool IncludeNotes);

internal sealed partial class RecipeLibraryExportService(
    RecipeDbContext db,
    IRecipeStore recipeStore,
    DataRootResolver dataRoot,
    RecipesRootResolver recipesRoot,
    IClock clock,
    ILogger logger)
{
    public const int CurrentManifestSchemaVersion = 1;

    [GeneratedRegex("^[a-zA-Z0-9._-]+$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeExportIdRegex();

    public static bool IsValidExportId(string? exportId) =>
        !string.IsNullOrWhiteSpace(exportId)
        && exportId.Length <= 128
        && !exportId.Contains("..", StringComparison.Ordinal)
        && SafeExportIdRegex().IsMatch(exportId);

    public static string ResolveExportDirectory(string dataRootPath, string exportId)
    {
        if (!IsValidExportId(exportId))
            throw new ArgumentException("Invalid exportId.", nameof(exportId));

        var exportsRoot = Path.GetFullPath(Path.Combine(dataRootPath, "exports"));
        var target = Path.GetFullPath(Path.Combine(exportsRoot, exportId));
        if (!target.StartsWith(exportsRoot + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            throw new ArgumentException("Export path escapes exports root.", nameof(exportId));

        return target;
    }

    public async Task<RecipeLibraryExportResult> ExportAsync(
        string exportId,
        bool includeEmbeddings,
        bool includeNotes,
        CancellationToken ct = default)
    {
        var finalDir = ResolveExportDirectory(dataRoot.Root, exportId);
        var exportsRoot = Path.GetDirectoryName(finalDir)!;
        Directory.CreateDirectory(exportsRoot);
        var pendingDir = Path.Combine(exportsRoot, $".pending-{exportId}-{Guid.NewGuid():N}");
        var pendingRecipesDir = Path.Combine(pendingDir, "recipes");
        Directory.CreateDirectory(pendingRecipesDir);

        try
        {
            List<Recipe> readyRecipes;
            List<IngredientCategory> categories;
            Dictionary<Guid, RecipeSearchDocument> searchDocs;

            await using (var snapshotTransaction = await VotingBoundary.BeginAsync(db, ct))
            {
                if (db.Database.IsRelational())
                    await db.Database.ExecuteSqlRawAsync("LOCK TABLE recipes IN SHARE MODE", ct);

                readyRecipes = await db.Recipes
                    .AsNoTracking()
                    .Where(r => r.IsReady && r.DeletedAt == null)
                    .OrderBy(r => r.Id)
                    .ToListAsync(ct);

                categories = await db.IngredientCategories
                    .AsNoTracking()
                    .OrderBy(c => c.NormalizedKey)
                    .ToListAsync(ct);

                if (includeEmbeddings && readyRecipes.Count > 0)
                {
                    var ids = readyRecipes.Select(r => r.Id).ToList();
                    searchDocs = await db.RecipeSearchDocuments
                        .AsNoTracking()
                        .Where(d => ids.Contains(d.RecipeId) && d.IndexStatus == "ready")
                        .ToDictionaryAsync(d => d.RecipeId, ct);
                }
                else
                {
                    searchDocs = [];
                }

                if (snapshotTransaction is not null)
                    await snapshotTransaction.CommitAsync(ct);
            }

            var exportedCount = 0;
            var skippedCount = 0;
            var sidecarsWritten = 0;
            var searchBuilder = new RecipeSearchDocumentBuilder();

            foreach (var recipe in readyRecipes)
            {
                ct.ThrowIfCancellationRequested();

                if (string.IsNullOrWhiteSpace(recipe.Name) && recipe.ImageCount == 0 && !recipe.IsSynthesized)
                {
                    skippedCount++;
                    continue;
                }

                var destRecipeDir = Path.Combine(pendingRecipesDir, recipe.Id.ToString());
                Directory.CreateDirectory(destRecipeDir);

                // Copy retained media files from live recipe directory without touching live files
                var sourceRecipeDir = Path.Combine(recipesRoot.Root, recipe.Id.ToString());
                if (Directory.Exists(sourceRecipeDir))
                    CopyRecipeMedia(sourceRecipeDir, destRecipeDir);
                else
                    await CopyRecipeMediaFromStoreAsync(recipe, destRecipeDir, ct);

                var scrubbedInfo = BuildScrubbedInfo(recipe, includeNotes);
                await File.WriteAllTextAsync(
                    Path.Combine(destRecipeDir, "recipe.info"),
                    JsonSerializer.Serialize(scrubbedInfo, JsonDefaults.CamelCase),
                    ct);

                await File.WriteAllTextAsync(
                    Path.Combine(destRecipeDir, "recipe.json"),
                    ManagementSharedHelpers.SerializeRecipeBackup(recipe),
                    ct);

                if (includeEmbeddings && searchDocs.TryGetValue(recipe.Id, out var doc))
                {
                    var scrubbedProjection = BuildScrubbedSearchRecipe(recipe, scrubbedInfo);
                    var content = searchBuilder.Build(scrubbedProjection);
                    var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(scrubbedProjection, content);
                    var canReuseEmbedding = doc.EmbeddingStatus == "ready"
                        && doc.SourceFingerprint == sourceFingerprint
                        && doc.EmbeddingFingerprint == sourceFingerprint;

                    var sidecarDict = new Dictionary<string, object?>
                    {
                        ["schemaVersion"] = doc.SchemaVersion,
                        ["recipeId"] = doc.RecipeId.ToString(),
                        ["documentText"] = content.DocumentText,
                        ["searchMetadata"] = JsonSerializer.Deserialize<JsonElement>(content.SearchMetadata),
                        ["embeddingModel"] = doc.EmbeddingModel,
                        ["embeddingVersion"] = (object?)doc.EmbeddingVersion,
                        ["embeddingStatus"] = canReuseEmbedding ? "ready" : "pending",
                        ["embeddingFingerprint"] = canReuseEmbedding ? sourceFingerprint : null,
                        ["sourceFingerprint"] = sourceFingerprint,
                        ["exportedAt"] = clock.UtcNow.ToString("O"),
                        ["embedding"] = doc.EmbeddingJson is not null
                            ? JsonSerializer.Deserialize<float[]>(doc.EmbeddingJson)
                            : null
                    };

                    await File.WriteAllTextAsync(
                        Path.Combine(destRecipeDir, "search.index.json"),
                        JsonSerializer.Serialize(sidecarDict, JsonDefaults.CamelCase),
                        ct);
                    sidecarsWritten++;
                }

                exportedCount++;
            }

            // Write ingredient-categories.csv
            var csvLines = new List<string>(categories.Count + 1)
            {
                "normalized_key,grocery_section,confidence,source,created_at"
            };
            foreach (var cat in categories)
            {
                var createdAt = cat.CreatedAt.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ");
                csvLines.Add(
                    $"{ManagementSharedHelpers.EscapeCsvField(cat.NormalizedKey)},{ManagementSharedHelpers.EscapeCsvField(cat.GrocerySection)},{cat.Confidence.ToString(CultureInfo.InvariantCulture)},{ManagementSharedHelpers.EscapeCsvField(cat.Source)},{createdAt}");
            }
            await File.WriteAllLinesAsync(Path.Combine(pendingDir, "ingredient-categories.csv"), csvLines, ct);

            var manifest = new RecipeLibraryExportManifest(
                SchemaVersion: CurrentManifestSchemaVersion,
                ExportId: exportId,
                ExportedAtUtc: clock.UtcNow,
                RecipeCount: exportedCount,
                IncludeEmbeddings: includeEmbeddings,
                EmbeddingModel: GeminiEmbeddingProvider.ResolveModelId(),
                IncludeNotes: includeNotes,
                HasIngredientCategories: true);

            await ManagementSharedHelpers.WriteJsonAsync(Path.Combine(pendingDir, "manifest.json"), manifest, ct);

            if (Directory.Exists(finalDir))
                Directory.Delete(finalDir, recursive: true);

            Directory.Move(pendingDir, finalDir);

            logger.LogInformation(
                "Exported disconnected recipe library {ExportId}: recipes={Exported}, skipped={Skipped}, sidecars={Sidecars}, includeEmbeddings={IncludeEmbeddings}, includeNotes={IncludeNotes}",
                exportId, exportedCount, skippedCount, sidecarsWritten, includeEmbeddings, includeNotes);

            return new RecipeLibraryExportResult(
                exportId,
                finalDir,
                exportedCount,
                skippedCount,
                sidecarsWritten,
                includeEmbeddings,
                includeNotes);
        }
        catch
        {
            if (Directory.Exists(pendingDir))
            {
                try { Directory.Delete(pendingDir, recursive: true); }
                catch { /* best effort cleanup of staging dir */ }
            }
            throw;
        }
    }

    private static RecipeInfo BuildScrubbedInfo(Recipe recipe, bool includeNotes)
    {
        var resetHumanOff = recipe.RotationHumanOff;
        var rotationSource = resetHumanOff && recipe.RotationSource == "Human"
            ? "Unknown"
            : recipe.RotationSource;
        var isDiscoverable = resetHumanOff && recipe.SupperSuitable != false
            ? true
            : recipe.IsDiscoverable;

        return new RecipeInfo
        {
            Id = recipe.Id,
            Name = recipe.Name,
            Description = recipe.Description,
            ImageCount = recipe.ImageCount,
            FinishedDishImageIndex = recipe.FinishedDishIndex,
            IsSynthesized = recipe.IsSynthesized,
            AddedBy = null,
            Notes = includeNotes ? recipe.Notes : null,
            Rating = RecipeRating.Unknown,
            CreatedAt = recipe.CreatedAt,
            CuisineType = recipe.CuisineType,
            MealTypes = recipe.MealTypes,
            IsDiscoverable = isDiscoverable,
            RotationVersion = 1,
            RotationHumanOff = false,
            RotationSource = rotationSource,
            CookedSuppressed = false,
            SupperSuitable = recipe.SupperSuitable,
            IsReady = true,
            IsVegetarian = recipe.IsVegetarian,
            TotalTime = recipe.TotalTime,
            LastCookedDate = null,
            DeletedAt = null,
            SourceUrl = recipe.SourceUrl
        };
    }

    private static Recipe BuildScrubbedSearchRecipe(Recipe source, RecipeInfo scrubbedInfo) => new()
    {
        Id = source.Id,
        Name = scrubbedInfo.Name,
        Description = scrubbedInfo.Description,
        Ingredients = source.Ingredients,
        Notes = scrubbedInfo.Notes,
        CuisineType = scrubbedInfo.CuisineType,
        MealTypes = scrubbedInfo.MealTypes,
        IsVegetarian = scrubbedInfo.IsVegetarian,
        TotalTime = scrubbedInfo.TotalTime
    };

    private async Task CopyRecipeMediaFromStoreAsync(Recipe recipe, string destDir, CancellationToken ct)
    {
        var hero = await recipeStore.ReadHeroImageAsync(recipe.Id, ct);
        if (hero is not null)
        {
            await using var heroStream = hero.Value.Stream;
            await using var destHero = File.Create(Path.Combine(destDir, "hero.webp"));
            await heroStream.CopyToAsync(destHero, ct);
        }

        if (recipe.ImageCount > 0)
        {
            var origDir = Path.Combine(destDir, "original");
            for (var i = 0; i < recipe.ImageCount; i++)
            {
                var orig = await recipeStore.ReadOriginalImageAsync(recipe.Id, i, ct);
                if (orig is null) continue;
                await using var stream = orig.Value.Stream;
                Directory.CreateDirectory(origDir);
                var ext = orig.Value.ContentType switch
                {
                    "image/png" => ".png",
                    "image/webp" => ".webp",
                    _ => ".jpg"
                };
                await using var destOrig = File.Create(Path.Combine(origDir, $"{i}{ext}"));
                await stream.CopyToAsync(destOrig, ct);
            }
        }

        await using var pdf = await recipeStore.ReadSourcePdfAsync(recipe.Id, ct);
        if (pdf is not null)
        {
            await using var destPdf = File.Create(Path.Combine(destDir, "source.pdf"));
            await pdf.CopyToAsync(destPdf, ct);
        }
    }

    private static void CopyRecipeMedia(string sourceDir, string destDir)
    {
        foreach (var file in Directory.GetFiles(sourceDir))
        {
            var name = Path.GetFileName(file);
            if (name is "recipe.info" or "recipe.json" or "search.index.json" or ".DS_Store")
                continue;
            File.Copy(file, Path.Combine(destDir, name), overwrite: true);
        }

        foreach (var subDir in Directory.GetDirectories(sourceDir))
        {
            var dirName = Path.GetFileName(subDir);
            var targetSubDir = Path.Combine(destDir, dirName);
            Directory.CreateDirectory(targetSubDir);
            CopyDirectoryRecursive(subDir, targetSubDir);
        }
    }

    private static void CopyDirectoryRecursive(string sourceDir, string destDir)
    {
        foreach (var file in Directory.GetFiles(sourceDir))
        {
            var name = Path.GetFileName(file);
            if (name == ".DS_Store") continue;
            File.Copy(file, Path.Combine(destDir, name), overwrite: true);
        }

        foreach (var subDir in Directory.GetDirectories(sourceDir))
        {
            var targetSubDir = Path.Combine(destDir, Path.GetFileName(subDir));
            Directory.CreateDirectory(targetSubDir);
            CopyDirectoryRecursive(subDir, targetSubDir);
        }
    }
}
