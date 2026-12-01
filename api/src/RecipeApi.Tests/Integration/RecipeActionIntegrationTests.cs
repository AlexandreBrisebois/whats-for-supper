using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeActionIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        _client = _factory.CreateClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task UploadOriginal_IncrementsImageCount_AndTriggersRegeneration()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Original Recipe",
            ImageCount = 2,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        // Seed the IRecipeStore as well (since ImageService uses it to find the next index)
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, ImageCount = 2 });

        // Create a valid image file for upload
        using var content = new MultipartFormDataContent();
        using var fileContent = new ByteArrayContent(CreateSolidJpeg(100, 80));
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        content.Add(fileContent, "file", "photo.jpg");

        // Act
        var response = await _client.PostAsync($"/api/recipes/{recipeId}/originals", content);

        // Assert
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var data = body.GetProperty("data");
        Assert.Equal(2, data.GetProperty("id").GetInt32()); // Next index for Count=2 is 2

        // Verify DB update
        var recipe = await _db.Recipes.FindAsync(recipeId);
        _db.Entry(recipe!).Reload();
        Assert.Equal(3, recipe!.ImageCount);

        // Verify Workflow Trigger
        _factory.WorkflowOrchestratorMock.Verify(o => o.TriggerAsync(
            "recipe-hero-regeneration",
            It.Is<Dictionary<string, string>>(p => p["recipeId"] == recipeId.ToString()),
            It.IsAny<DateTimeOffset?>()),
            Times.Once);
        Assert.Empty(await _db.RecipeFilePublications.AsNoTracking().ToListAsync());
        _factory.WorkflowOrchestratorMock.Verify(o => o.TriggerAsync(
            "recipe_ready",
            It.IsAny<Dictionary<string, string>>(),
            It.IsAny<DateTimeOffset?>()),
            Times.Never);
    }

    [Fact]
    public async Task RegenerateHero_TriggersRegenerationWorkflow()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Regen Recipe",
            ImageCount = 1,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        // Act
        var response = await _client.PostAsync($"/api/recipes/{recipeId}/hero/regenerate", null);

        // Assert
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        // Verify Workflow Trigger
        _factory.WorkflowOrchestratorMock.Verify(o => o.TriggerAsync(
            "recipe-hero-regeneration",
            It.Is<Dictionary<string, string>>(d => d["recipeId"] == recipeId.ToString())),
            Times.Once);
        _factory.WorkflowOrchestratorMock.Verify(o => o.TriggerAsync(
            "recipe_ready",
            It.IsAny<Dictionary<string, string>>(),
            It.IsAny<DateTimeOffset?>()),
            Times.Never);
    }

    [Fact]
    public async Task UploadOriginal_Returns404_ForMissingRecipe()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        using var content = new MultipartFormDataContent();
        using var fileContent = new ByteArrayContent(new byte[] { 0x01 });
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        content.Add(fileContent, "file", "photo.jpg");

        // Act
        var response = await _client.PostAsync($"/api/recipes/{recipeId}/originals", content);

        // Assert
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task UploadOriginal_WithOversizedRotatedJpeg_StoresUprightOptimizedWebp()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Original Recipe",
            ImageCount = 2,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, ImageCount = 2 });

        // 2800x2000 raw pixels with EXIF Orientation 6 (90° CW -> upright 2000x2800 -> downscaled to 1571x2200)
        var rotated = InjectExifOrientation(CreateSolidJpeg(2800, 2000), orientation: 6);
        using var content = new MultipartFormDataContent();
        using var fileContent = new ByteArrayContent(rotated);
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        content.Add(fileContent, "file", "photo.jpg");

        var response = await _client.PostAsync($"/api/recipes/{recipeId}/originals", content);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var storedResponse = await _client.GetAsync($"/api/recipes/{recipeId}/original/2");
        Assert.Equal(HttpStatusCode.OK, storedResponse.StatusCode);
        Assert.Equal("image/webp", storedResponse.Content.Headers.ContentType?.MediaType);

        var storedBytes = await storedResponse.Content.ReadAsByteArrayAsync();
        Assert.InRange(storedBytes.Length, 1, RecipeImageOptimizer.StrictMaxBytes - 1);

        using var data = SKData.CreateCopy(storedBytes);
        using var codec = SKCodec.Create(data);
        Assert.NotNull(codec);
        Assert.Equal(SKEncodedImageFormat.Webp, codec!.EncodedFormat);
        Assert.Equal(SKEncodedOrigin.TopLeft, codec.EncodedOrigin);
        Assert.Equal(1571, codec.Info.Width);
        Assert.Equal(2200, codec.Info.Height);
        using var decoded = SKBitmap.Decode(codec);
        Assert.NotNull(decoded);
    }

    [Fact]
    public async Task UploadOriginal_WithCorruptImageBytes_ReturnsBadRequest()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Original Recipe",
            ImageCount = 2,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        using var content = new MultipartFormDataContent();
        using var fileContent = new ByteArrayContent([0x01, 0x02, 0x03]);
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        content.Add(fileContent, "file", "corrupt.jpg");

        var response = await _client.PostAsync($"/api/recipes/{recipeId}/originals", content);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var recipe = await _db.Recipes.FindAsync(recipeId);
        _db.Entry(recipe!).Reload();
        Assert.Equal(2, recipe!.ImageCount);
    }

    private static byte[] CreateSolidJpeg(int width, int height)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(new SKColor(245, 240, 230));
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return encoded.ToArray();
    }

    private static byte[] InjectExifOrientation(byte[] jpegBytes, ushort orientation)
    {
        using var tiff = new MemoryStream();
        using var bw = new BinaryWriter(tiff);
        bw.Write((byte)'I');
        bw.Write((byte)'I');
        bw.Write((ushort)42);
        bw.Write((uint)8);
        bw.Write((ushort)1);
        bw.Write((ushort)0x0112);
        bw.Write((ushort)3);
        bw.Write((uint)1);
        bw.Write(orientation);
        bw.Write((ushort)0);
        bw.Write((uint)0);

        var tiffBytes = tiff.ToArray();
        var exifHeader = Encoding.ASCII.GetBytes("Exif\0\0");
        var segmentLength = checked((ushort)(2 + exifHeader.Length + tiffBytes.Length));

        using var output = new MemoryStream();
        output.Write(jpegBytes, 0, 2);
        output.WriteByte(0xFF);
        output.WriteByte(0xE1);
        output.WriteByte((byte)(segmentLength >> 8));
        output.WriteByte((byte)(segmentLength & 0xFF));
        output.Write(exifHeader, 0, exifHeader.Length);
        output.Write(tiffBytes, 0, tiffBytes.Length);
        output.Write(jpegBytes, 2, jpegBytes.Length - 2);
        return output.ToArray();
    }
}
