using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class PdfCaptureIntegrationTests
{
    private static async Task<HttpResponseMessage> Send(
        TestWebApplicationFactory factory,
        int size = 12,
        string type = "application/pdf",
        string name = "recipe.pdf",
        string? rating = "3",
        string? notes = "  less salt  ",
        bool emptyForm = false,
        bool multipleFiles = false)
    {
        using var form = new MultipartFormDataContent();
        using var file = emptyForm ? null : new ByteArrayContent(new byte[size]); // Deliberately corrupt: document parsing belongs to the workflow.
        if (file is not null)
        {
            file.Headers.ContentType = new MediaTypeHeaderValue(type);
            form.Add(file, "file", name);
        }
        using var second = multipleFiles ? new ByteArrayContent([1]) : null;
        if (second is not null)
        {
            second.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
            form.Add(second, "file", "second.pdf");
        }
        using var ratingContent = !emptyForm && rating is not null ? new StringContent(rating) : null;
        if (ratingContent is not null) form.Add(ratingContent, "rating");
        using var notesContent = !emptyForm && notes is not null ? new StringContent(notes) : null;
        if (notesContent is not null) form.Add(notesContent, "notes");

        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/capture-pdf") { Content = form };
        request.Headers.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        return await client.SendAsync(request);
    }

    [Fact]
    public async Task Absent_configuration_and_legacy_disabled_override_do_not_block_acceptance()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.FeatureFlagOverrides.Add(new RecipeApi.Models.FeatureFlagOverride
        {
            MemberId = factory.DefaultFamilyMemberId,
            FlagKey = "preview-pdf-recipe-import",
            Enabled = false
        });
        await db.SaveChangesAsync();
        using var response = await Send(factory);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Single(await db.Recipes.ToListAsync());
        Assert.Single(await db.WorkflowInstances.ToListAsync());
        Assert.Single(await scope.ServiceProvider.GetRequiredService<IRecipeStore>().ListRecipeIdsAsync());
    }

    [Fact]
    public async Task Acceptance_persists_unchanged_source_and_metadata_before_conversion()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        using var response = await Send(factory);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var id = json.RootElement.GetProperty("data").GetProperty("id").GetGuid();
        var recipe = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == id);
        Assert.False(recipe.IsReady);
        Assert.False(recipe.IsDiscoverable);
        Assert.Equal(0, recipe.ImageCount);
        Assert.Equal(-1, recipe.FinishedDishIndex);
        Assert.Equal(factory.DefaultFamilyMemberId, recipe.AddedBy);
        Assert.Equal(3, (int)recipe.Rating);
        Assert.Equal("less salt", recipe.Notes);
        Assert.Null(recipe.Name);
        var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        await using var source = await store.ReadSourcePdfAsync(id);
        Assert.NotNull(source);
        using var bytes = new MemoryStream();
        await source!.CopyToAsync(bytes);
        Assert.Equal(new byte[12], bytes.ToArray());
        Assert.False(await store.HasOriginalImagesAsync(id));
        Assert.Null(await store.ReadOriginalImageAsync(id, 0));
        Assert.NotNull(await db.RecipeSearchDocuments.SingleOrDefaultAsync(x => x.RecipeId == id));
        var workflows = await db.WorkflowInstances.ToListAsync();
        Assert.Contains(workflows, w => w.WorkflowId == "recipe-import" && w.Parameters!.Contains(id.ToString()));
        Assert.DoesNotContain(workflows, w => w.WorkflowId == "index-recipe-search");
    }

    [Theory]
    [InlineData(20 * 1024 * 1024, "application/pdf", "recipe.pdf", "0", 202)]
    [InlineData(20 * 1024 * 1024 + 1, "application/pdf", "recipe.pdf", "0", 413)]
    [InlineData(12, "image/png", "recipe.pdf", "0", 415)]
    [InlineData(12, "application/pdf", "recipe.txt", "0", 415)]
    [InlineData(12, "application/pdf", "recipe.pdf", "4", 400)]
    [InlineData(12, "application/pdf", "recipe.pdf", "1.5", 400)]
    [InlineData(0, "application/pdf", "recipe.pdf", "0", 400)]
    public async Task Transport_boundaries_have_no_rejected_import_side_effects(int size, string type, string name, string rating, int status)
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var response = await Send(factory, size, type, name, rating);
        Assert.Equal(status, (int)response.StatusCode);
        if (status == 202) return;
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(status, json.RootElement.GetProperty("status").GetInt32());
        Assert.True(json.RootElement.TryGetProperty("message", out _));
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(await db.Recipes.ToListAsync());
        Assert.Empty(await db.WorkflowInstances.ToListAsync());
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<IRecipeStore>().ListRecipeIdsAsync());
    }

    [Fact]
    public async Task Missing_or_multiple_files_rejected()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var empty = await Send(factory, emptyForm: true);
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        using var multiple = await Send(factory, multipleFiles: true);
        Assert.Equal(HttpStatusCode.BadRequest, multiple.StatusCode);
    }

    [Fact]
    public async Task Omitted_rating_and_blank_notes_use_photo_defaults()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var response = await Send(factory, rating: null, notes: "   ");
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        var recipe = await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().Recipes.SingleAsync();
        Assert.Equal(0, (int)recipe.Rating);
        Assert.Null(recipe.Notes);
    }

    [Fact]
    public async Task Household_authentication_is_required()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync();
        using var response = await Send(factory);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
    [Fact]
    public async Task Live_PDF_operation_exposes_the_approved_multipart_and_response_shapes()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var operation = document.RootElement.GetProperty("paths").GetProperty("/api/recipes/capture-pdf").GetProperty("post");
        Assert.Equal("capturePdfRecipe", operation.GetProperty("operationId").GetString());
        var schema = operation.GetProperty("requestBody").GetProperty("content").GetProperty("multipart/form-data").GetProperty("schema");
        Assert.Equal("file", schema.GetProperty("required")[0].GetString());
        Assert.False(schema.GetProperty("additionalProperties").GetBoolean());
        var properties = schema.GetProperty("properties");
        Assert.Equal("binary", properties.GetProperty("file").GetProperty("format").GetString());
        Assert.Equal(0, properties.GetProperty("rating").GetProperty("minimum").GetInt32());
        Assert.Equal(3, properties.GetProperty("rating").GetProperty("maximum").GetInt32());
        Assert.Equal(0, properties.GetProperty("rating").GetProperty("default").GetInt32());
        foreach (var status in new[] { "202", "400", "401", "413", "415" })
            Assert.True(operation.GetProperty("responses").TryGetProperty(status, out _));
        Assert.False(operation.GetProperty("responses").TryGetProperty("409", out _));
        var accepted = operation.GetProperty("responses").GetProperty("202").GetProperty("content").GetProperty("application/json").GetProperty("schema");
        Assert.Equal("uuid", accepted.GetProperty("properties").GetProperty("data").GetProperty("properties").GetProperty("id").GetProperty("format").GetString());
    }

}
