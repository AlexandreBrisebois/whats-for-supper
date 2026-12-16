using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Portability;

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
    public const int CurrentManifestSchemaVersion = 2;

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

                var sourceRecipeDir = Path.Combine(recipesRoot.Root, recipe.Id.ToString());
                if (Directory.Exists(sourceRecipeDir))
                    CopyRecipeMedia(sourceRecipeDir, destRecipeDir);
                else
                    await CopyRecipeMediaFromStoreAsync(recipe, destRecipeDir, ct);

                var scrubbedInfo = PortableRecipeEnvelopeBuilder.BuildScrubbedInfo(recipe, includeNotes);
                await File.WriteAllTextAsync(
                    Path.Combine(destRecipeDir, "recipe.info"),
                    JsonSerializer.Serialize(scrubbedInfo, JsonDefaults.CamelCase),
                    ct);

                await File.WriteAllTextAsync(
                    Path.Combine(destRecipeDir, "recipe.json"),
                    PortableRecipeEnvelopeBuilder.BuildStrictBoundary1RecipeJson(recipe),
                    ct);

                if (includeEmbeddings && searchDocs.TryGetValue(recipe.Id, out var doc))
                {
                    var sidecar = PortableRecipeEnvelopeBuilder.BuildSearchSidecarDto(recipe, scrubbedInfo, doc, searchBuilder);
                    await File.WriteAllTextAsync(
                        Path.Combine(destRecipeDir, "search.index.json"),
                        PortableRecipeEnvelopeBuilder.BuildSearchSidecarJson(recipe.Id, sidecar, clock.UtcNow),
                        ct);
                    sidecarsWritten++;
                }

                exportedCount++;
            }

            await WriteIngredientCategoriesCsvAsync(pendingDir, categories, ct);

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
                catch { }
            }
            throw;
        }
    }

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
            var origDir = Path.Combine(destDir, "original");
            Directory.CreateDirectory(origDir);
            await using var destPdf = File.Create(Path.Combine(origDir, "source.pdf"));
            await pdf.CopyToAsync(destPdf, ct);
        }
    }

    private static async Task WriteIngredientCategoriesCsvAsync(
        string pendingDir,
        List<IngredientCategory> categories,
        CancellationToken ct)
    {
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
    }

    private static void CopyRecipeMedia(string sourceDir, string destDir) =>
        CopyDirectoryRecursive(sourceDir, destDir, excludeRootMetadata: true);

    private static void CopyDirectoryRecursive(string sourceDir, string destDir, bool excludeRootMetadata = false)
    {
        foreach (var file in Directory.GetFiles(sourceDir))
        {
            var name = Path.GetFileName(file);
            if (name == ".DS_Store") continue;
            if (excludeRootMetadata && name is "recipe.info" or "recipe.json" or "search.index.json")
                continue;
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
