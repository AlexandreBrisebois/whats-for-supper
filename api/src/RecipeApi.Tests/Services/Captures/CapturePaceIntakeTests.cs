using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Captures;

public sealed class CapturePaceIntakeTests : IAsyncLifetime
{
    public const string Photos = "photos";
    public const string Pdf = "pdf";
    public const string Url = "url";
    public const string Description = "description";

    private static readonly byte[] Pixel = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=");

    private TestWebApplicationFactory _app = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _app = await TestWebApplicationFactory.CreateWithAuthAsync();
        _client = _app.CreateAuthenticatedClient();
        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _app.DefaultFamilyMemberId.ToString());
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
    }

    public static TheoryData<string, string?, string?, string> Resolutions()
    {
        var cases = new TheoryData<string, string?, string?, string>();
        foreach (var source in new[] { Photos, Pdf, Url, Description })
        {
            cases.Add(source, null, null, "economy");
            cases.Add(source, null, "fast", "fast");
            cases.Add(source, "fast", null, "fast");
            cases.Add(source, "fast", "economy", "economy");
            cases.Add(source, "economy", "fast", "fast");
        }
        return cases;
    }

    [Theory]
    [MemberData(nameof(Resolutions))]
    public async Task CapturePace_PrefersTheRequestThenTheHouseholdThenEconomy(string source, string? household, string? requested, string expected)
    {
        if (household is not null) await _client.PutAsJsonAsync("/api/settings/capture-pace", new { pace = household });

        using var response = await CaptureAsync(source, requested);

        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        Assert.Equal(expected, await PersistedTierAsync());
    }

    [Theory]
    [InlineData(Photos)]
    [InlineData(Pdf)]
    [InlineData(Url)]
    [InlineData(Description)]
    public async Task UnknownCapturePace_IsRejectedBeforeAnythingIsSaved(string source)
    {
        using var response = await CaptureAsync(source, "overnight");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(await db.Recipes.ToListAsync());
        Assert.Empty(await db.WorkflowInstances.ToListAsync());
    }

    [Fact]
    public async Task RepeatedOrUnknownPdfMetadata_IsStillRejected()
    {
        using var repeated = await PostPdfAsync([("processingPace", "fast"), ("processingPace", "economy")]);
        using var unknown = await PostPdfAsync([("executionTier", "fast")]);

        Assert.Equal(HttpStatusCode.BadRequest, repeated.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
    }

    private async Task<HttpResponseMessage> CaptureAsync(string source, string? pace)
    {
        switch (source)
        {
            case Url:
                return await _client.PostAsJsonAsync("/api/recipes/capture-url", new { url = "https://example.com/chili", processingPace = pace });
            case Description:
                return await _client.PostAsJsonAsync("/api/recipes/describe", new { name = "Chili", processingPace = pace });
            case Pdf:
                return await PostPdfAsync(pace is null ? [] : [("processingPace", pace)]);
            default:
                using (var form = new MultipartFormDataContent())
                using (var image = new ByteArrayContent(Pixel))
                using (var paceContent = new StringContent(pace ?? ""))
                {
                    image.Headers.ContentType = new MediaTypeHeaderValue("image/png");
                    form.Add(image, "files", "recipe.png");
                    if (pace is not null) form.Add(paceContent, "processingPace");
                    return await _client.PostAsync("/api/recipes", form);
                }
        }
    }

    private async Task<HttpResponseMessage> PostPdfAsync((string Name, string Value)[] fields)
    {
        using var form = new MultipartFormDataContent("capture-boundary");
        using var file = new ByteArrayContent(new byte[12]);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        form.Add(file, "file", "recipe.pdf");
        var contents = fields.Select(x => (x.Name, Content: new StringContent(x.Value))).ToList();
        try
        {
            foreach (var (name, content) in contents) form.Add(content, name);
            return await _client.PostAsync("/api/recipes/capture-pdf", form);
        }
        finally { contents.ForEach(x => x.Content.Dispose()); }
    }

    private async Task<string?> PersistedTierAsync()
    {
        using var scope = _app.Services.CreateScope();
        var instance = await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().WorkflowInstances.SingleAsync();
        return JsonDocument.Parse(instance.Parameters!).RootElement.TryGetProperty("executionTier", out var tier) ? tier.GetString() : null;
    }
}
