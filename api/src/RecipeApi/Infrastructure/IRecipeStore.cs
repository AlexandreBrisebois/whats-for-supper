using RecipeApi.Models;

namespace RecipeApi.Infrastructure;

public interface IRecipeStore
{

    Task<RecipeInfo?> ReadInfoAsync(Guid recipeId, CancellationToken ct = default);
    Task WriteInfoAsync(RecipeInfo info, CancellationToken ct = default);
    Task<bool> InfoExistsAsync(Guid recipeId, CancellationToken ct = default);


    Task<string?> ReadRecipeJsonAsync(Guid recipeId, CancellationToken ct = default);
    Task WriteRecipeJsonAsync(Guid recipeId, string json, CancellationToken ct = default);
    Task<bool> RecipeJsonExistsAsync(Guid recipeId, CancellationToken ct = default);


    Task SaveOriginalImageAsync(Guid recipeId, int index, string contentType, Stream source, CancellationToken ct = default);
    Task<(Stream Stream, string ContentType)?> ReadOriginalImageAsync(Guid recipeId, int index, CancellationToken ct = default);
    Task SaveHeroImageAsync(Guid recipeId, Stream source, CancellationToken ct = default);
    Task SaveHeroMasterAsync(Guid recipeId, string contentType, Stream source, CancellationToken ct = default);
    Task<(Stream Stream, string ContentType)?> ReadHeroImageAsync(Guid recipeId, CancellationToken ct = default);
    Task<bool> HasHeroImageAsync(Guid recipeId, CancellationToken ct = default);
    Task<bool> HasOriginalImagesAsync(Guid recipeId, CancellationToken ct = default);

    Task SaveSourcePdfAsync(Guid recipeId, Stream source, CancellationToken ct = default);
    Task<Stream?> ReadSourcePdfAsync(Guid recipeId, CancellationToken ct = default);
    Task ReplacePdfPagesAsync(Guid recipeId, IReadOnlyList<byte[]> pages, CancellationToken ct = default);


    Task DeleteAsync(Guid recipeId, CancellationToken ct = default);
    Task<IReadOnlyList<Guid>> ListRecipeIdsAsync(CancellationToken ct = default);
}
