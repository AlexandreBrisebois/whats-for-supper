using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Management;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Management;

public class RecipeLibraryTransferTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private RecipeLibraryExportService _exportService = null!;
    private RecipeLibraryImportService _importService = null!;
    private string _dataRoot = null!;
    private string _recipesRoot = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _exportService = _scope.ServiceProvider.GetRequiredService<RecipeLibraryExportService>();
        _importService = _scope.ServiceProvider.GetRequiredService<RecipeLibraryImportService>();
        _dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        _recipesRoot = _scope.ServiceProvider.GetRequiredService<RecipesRootResolver>().Root;
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    [Theory]
    [InlineData("valid-export_1.0", true)]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData("../escape", false)]
    [InlineData("a/b", false)]
    public void IsValidExportId_ValidatesFormatAndTraversal(string exportId, bool expected)
    {
        Assert.Equal(expected, RecipeLibraryExportService.IsValidExportId(exportId));
    }

    [Fact]
    public void ResolveExportDirectory_RejectsTooLongExportId()
    {
        var tooLong = new string('a', 129);
        Assert.Throws<ArgumentException>(() => RecipeLibraryExportService.ResolveExportDirectory(_dataRoot, tooLong));
    }

    [Fact]
    public async Task ExportAsync_ScrubsPersonalData_WritesManifestCategoriesAndSidecars()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Grandma Chili",
            Description = "Warm and hearty",
            Notes = "Private household note",
            AddedBy = _factory.DefaultFamilyMemberId,
            Rating = RecipeRating.Love,
            IsReady = true,
            IsDiscoverable = false,
            RotationHumanOff = true,
            RotationSource = "Human",
            CookedSuppressed = true,
            LastCookedDate = new DateTimeOffset(2026, 11, 15, 0, 0, 0, TimeSpan.Zero),
            RawMetadata = "{\"@context\":\"https://schema.org/\",\"@type\":\"Recipe\",\"inLanguage\":\"en\",\"name\":\"Grandma Chili\",\"recipeIngredient\":[\"1 lb beef\",\"1 can beans\"],\"supply\":[],\"tool\":[],\"recipeInstructions\":[]}",
        };
        _db.Recipes.Add(recipe);
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "beef",
            GrocerySection = "Meat",
            Confidence = 0.95,
            Source = "manual",
            CreatedAt = DateTimeOffset.UtcNow,
        });

        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var fp = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipeId,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
            EmbeddingFingerprint = fp,
            SourceFingerprint = fp,
            EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f, 0.3f),
            LastIndexedAt = DateTimeOffset.UtcNow,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
        });
        await _db.SaveChangesAsync();

        var exportResult = await _exportService.ExportAsync(
            "chili-export",
            includeEmbeddings: true,
            includeNotes: false,
            CancellationToken.None);

        Assert.Equal(1, exportResult.RecipesExported);
        Assert.Equal(0, exportResult.RecipesSkipped);
        Assert.Equal(1, exportResult.SidecarsWritten);

        var manifestPath = Path.Combine(exportResult.ExportPath, "manifest.json");
        var manifest = await ManagementSharedHelpers.ReadJsonAsync<RecipeLibraryExportManifest>(manifestPath, CancellationToken.None);
        Assert.NotNull(manifest);
        Assert.Equal(2, RecipeLibraryExportService.CurrentManifestSchemaVersion);
        Assert.Equal(2, manifest.SchemaVersion);
        Assert.Equal(1, manifest.RecipeCount);
        Assert.False(manifest.IncludeNotes);
        Assert.True(manifest.IncludeEmbeddings);

        var exportedRecipeJson = await File.ReadAllTextAsync(Path.Combine(exportResult.ExportPath, "recipes", recipeId.ToString(), "recipe.json"));
        SchemaOrgRecipeDocumentReader.ParseStrict(exportedRecipeJson);
        Assert.DoesNotContain("Private household note", exportedRecipeJson, StringComparison.Ordinal);

        var exportedInfo = JsonSerializer.Deserialize<RecipeInfo>(
            await File.ReadAllTextAsync(Path.Combine(exportResult.ExportPath, "recipes", recipeId.ToString(), "recipe.info")),
            JsonDefaults.CamelCase);
        Assert.NotNull(exportedInfo);
        Assert.Null(exportedInfo.AddedBy);
        Assert.Null(exportedInfo.Notes);
        Assert.Equal(RecipeRating.Unknown, exportedInfo.Rating);
        Assert.False(exportedInfo.RotationHumanOff);
        Assert.Equal("Unknown", exportedInfo.RotationSource);
        Assert.True(exportedInfo.IsDiscoverable);
        Assert.Null(exportedInfo.LastCookedDate);

        Assert.True(File.Exists(Path.Combine(exportResult.ExportPath, "ingredient-categories.csv")));
        Assert.True(File.Exists(Path.Combine(exportResult.ExportPath, "recipes", recipeId.ToString(), "search.index.json")));
    }

    [Fact]
    public async Task ImportAsync_ImportsNewRecipe_AttributesMember_AndSupportsSkipAndOverwrite()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Exported Soup",
            Description = "Rich broth",
            Notes = "Keep notes",
            IsReady = true,
            IsDiscoverable = true,
            RotationSource = "AI",
            RawMetadata = "{\"@context\":\"https://schema.org/\",\"@type\":\"Recipe\",\"inLanguage\":\"en\",\"name\":\"Exported Soup\",\"recipeIngredient\":[\"2 carrots\"],\"supply\":[],\"tool\":[],\"recipeInstructions\":[]}",
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _exportService.ExportAsync("soup-export", includeEmbeddings: false, includeNotes: true, CancellationToken.None);

        _db.Recipes.RemoveRange(_db.Recipes);
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var liveRecipeDir = Path.Combine(_recipesRoot, recipeId.ToString());
        if (Directory.Exists(liveRecipeDir))
            Directory.Delete(liveRecipeDir, recursive: true);

        var importResult = await _importService.ImportAsync(
            "soup-export",
            attributedMemberId: _factory.DefaultFamilyMemberId,
            recomputeEmbeddings: false,
            conflictPolicy: "skip",
            CancellationToken.None);

        Assert.Equal(1, importResult.RecipesImported);
        Assert.Equal(0, importResult.RecipesSkipped);
        Assert.Equal(0, importResult.RecipesOverwritten);
        Assert.Equal(0, importResult.Errors);
        Assert.Equal(1, importResult.EmbeddingsPending);
        Assert.True(importResult.SearchReconciliationQueued);

        var imported = await _db.Recipes.SingleAsync(r => r.Id == recipeId);
        Assert.Equal("Exported Soup", imported.Name);
        Assert.Equal(_factory.DefaultFamilyMemberId, imported.AddedBy);

        Assert.True(File.Exists(Path.Combine(liveRecipeDir, "recipe.json")));

        imported.Name = "Local Override";
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var skipResult = await _importService.ImportAsync("soup-export", conflictPolicy: "skip", ct: CancellationToken.None);
        Assert.Equal(1, skipResult.RecipesSkipped);
        Assert.Equal(0, skipResult.RecipesOverwritten);
        Assert.Equal("Local Override", (await _db.Recipes.SingleAsync(r => r.Id == recipeId)).Name);

        var overwriteResult = await _importService.ImportAsync("soup-export", conflictPolicy: "overwrite", ct: CancellationToken.None);
        Assert.Equal(0, overwriteResult.RecipesSkipped);
        Assert.Equal(1, overwriteResult.RecipesOverwritten);
        _db.ChangeTracker.Clear();
        Assert.Equal("Exported Soup", (await _db.Recipes.SingleAsync(r => r.Id == recipeId)).Name);
    }

    [Fact]
    public async Task ImportAsync_InvalidInputs_ThrowInvalidDataException()
    {
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("any-export", conflictPolicy: "merge", ct: CancellationToken.None));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("../bad-id", ct: CancellationToken.None));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("nonexistent-export", ct: CancellationToken.None));

        var badDir = RecipeLibraryExportService.ResolveExportDirectory(_dataRoot, "bad-schema");
        Directory.CreateDirectory(Path.Combine(badDir, "recipes"));
        await ManagementSharedHelpers.WriteJsonAsync(
            Path.Combine(badDir, "manifest.json"),
            new RecipeLibraryExportManifest(99, "bad-schema", DateTimeOffset.UtcNow, 0, false, "m", false, false),
            CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("bad-schema", ct: CancellationToken.None));

        var legacyDir = RecipeLibraryExportService.ResolveExportDirectory(_dataRoot, "legacy-schema-v1");
        Directory.CreateDirectory(Path.Combine(legacyDir, "recipes"));
        await ManagementSharedHelpers.WriteJsonAsync(
            Path.Combine(legacyDir, "manifest.json"),
            new RecipeLibraryExportManifest(1, "legacy-schema-v1", DateTimeOffset.UtcNow, 0, false, "m", false, false),
            CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("legacy-schema-v1", ct: CancellationToken.None));

        var validDir = RecipeLibraryExportService.ResolveExportDirectory(_dataRoot, "valid-empty");
        Directory.CreateDirectory(Path.Combine(validDir, "recipes"));
        await ManagementSharedHelpers.WriteJsonAsync(
            Path.Combine(validDir, "manifest.json"),
            new RecipeLibraryExportManifest(RecipeLibraryExportService.CurrentManifestSchemaVersion, "valid-empty", DateTimeOffset.UtcNow, 0, false, "m", false, false),
            CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            _importService.ImportAsync("valid-empty", attributedMemberId: Guid.NewGuid(), ct: CancellationToken.None));
    }
}
