namespace RecipeApi.Services.Management;

/// <summary>
/// Coordinates disconnected recipe library export and import operations.
/// </summary>
public sealed class ManagementRecipeLibraryCoordinator
{
    private readonly RecipeLibraryExportService _recipeExport;
    private readonly RecipeLibraryImportService _recipeImport;

    internal ManagementRecipeLibraryCoordinator(
        RecipeLibraryExportService recipeExport,
        RecipeLibraryImportService recipeImport)
    {
        _recipeExport = recipeExport;
        _recipeImport = recipeImport;
    }

    public Task<RecipeLibraryExportResult> ExportRecipesAsync(
        string exportId,
        bool includeEmbeddings = true,
        bool includeNotes = false,
        CancellationToken ct = default) =>
        _recipeExport.ExportAsync(exportId, includeEmbeddings, includeNotes, ct);

    public Task<RecipeLibraryImportResult> ImportRecipesAsync(
        string exportId,
        Guid? attributedMemberId = null,
        bool recomputeEmbeddings = false,
        string conflictPolicy = "skip",
        CancellationToken ct = default) =>
        _recipeImport.ImportAsync(exportId, attributedMemberId, recomputeEmbeddings, conflictPolicy, ct);
}
