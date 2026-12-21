using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services;

public sealed class PdfCaptureService(
    IClock clock,
    RecipeDbContext db,
    IRecipeStore recipeStore,
    IWorkflowOrchestrator orchestrator,
    IAiCapabilityService aiCapability,
    IPdfPageRenderer pdfRenderer,
    IRecipeSearchDocumentBuilder searchBuilder,
    ILogger<PdfCaptureService> logger)
{
    public const long MaxFileBytes = 20 * 1024 * 1024;

    public async Task<Guid> AcceptAsync(Guid memberId, IFormFile file, int rating, string? notes, string? processingPace, CancellationToken ct)
    {
        await using var source = file.OpenReadStream();
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await source.ReadAsync(chunk, ct)) != 0)
        {
            if (buffer.Length + read > MaxFileBytes)
                throw new PdfUploadTooLargeException();
            await buffer.WriteAsync(chunk.AsMemory(0, read), ct);
        }
        if (buffer.Length == 0) throw new ArgumentException("Choose a PDF file.");
        buffer.Position = 0;

        var id = Guid.NewGuid();
        var now = clock.UtcNow;
        notes = string.IsNullOrWhiteSpace(notes) ? null : notes.Trim();

        await recipeStore.SaveSourcePdfAsync(id, buffer, ct);

        if (!aiCapability.IsActive)
        {
            buffer.Position = 0;
            var pages = await pdfRenderer.RenderAsync(buffer, ct);
            if (pages.Count is < 1 or > 10)
                throw new InvalidDataException("Choose a PDF containing one recipe in up to 10 pages.");

            await recipeStore.ReplacePdfPagesAsync(id, pages, ct);
            var stem = Path.GetFileNameWithoutExtension(file.FileName)?.Trim();
            var name = string.IsNullOrWhiteSpace(stem) ? "Untitled PDF Recipe" : stem;

            var recipe = new Recipe
            {
                Id = id,
                Name = name,
                AddedBy = memberId,
                Rating = (RecipeRating)rating,
                Notes = notes,
                FinishedDishIndex = -1,
                HeroSource = "none",
                ImageCount = pages.Count,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            await recipeStore.WriteInfoAsync(new RecipeInfo
            {
                Id = id,
                Name = name,
                AddedBy = memberId,
                Rating = (RecipeRating)rating,
                Notes = notes,
                FinishedDishImageIndex = -1,
                HeroSource = "none",
                ImageCount = pages.Count,
                CreatedAt = now,
                IsReady = true
            }, ct);

            var searchContent = searchBuilder.Build(recipe);
            var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, searchContent);
            db.Recipes.Add(recipe);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = id,
                DocumentText = searchContent.DocumentText,
                SearchMetadata = searchContent.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "pending",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                SourceFingerprint = sourceFingerprint,
                LastIndexedAt = now,
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
            });
            await db.SaveChangesAsync(ct);
            return id;
        }

        var executionTier = await CapturePace.ResolveExecutionTierAsync(db, processingPace, ct);
        await recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = id,
            AddedBy = memberId,
            Rating = (RecipeRating)rating,
            Notes = notes,
            FinishedDishImageIndex = -1,
            ImageCount = 0,
            CreatedAt = now,
            IsReady = false
        }, ct);

        db.Recipes.Add(new Recipe
        {
            Id = id,
            AddedBy = memberId,
            Rating = (RecipeRating)rating,
            Notes = notes,
            FinishedDishIndex = -1,
            ImageCount = 0,
            IsReady = false,
            CreatedAt = now,
            UpdatedAt = now
        });
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument { RecipeId = id });
        await db.SaveChangesAsync(ct);

        try
        {
            await orchestrator.TriggerAsync("recipe-import", new Dictionary<string, string>
            {
                ["recipeId"] = id.ToString(),
                [CapturePace.ExecutionTierParameter] = executionTier
            });
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to trigger recipe-import for PDF recipe {RecipeId}", id);
        }
        return id;
    }
}

public sealed class PdfUploadTooLargeException : Exception { }
