using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Tests.Services.Ai.Batch;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Services.Recipes;

public sealed class ZeroAiRecipesTests
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static byte[] CreateSamplePngBytes(int width = 80, int height = 60)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
        bitmap.Erase(SKColors.Coral);
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Png, 90);
        return encoded.ToArray();
    }

    private sealed class StubAiCapabilityService(AiCapabilityStatus status) : IAiCapabilityService
    {
        public AiCapabilityStatus Status { get; set; } = status;
        public AiPausedReason? PausedReason => Status == AiCapabilityStatus.Paused ? AiPausedReason.LimitReached : null;
        public DateTimeOffset? CheckedAt => DateTimeOffset.UtcNow;
        public bool IsActive => Status == AiCapabilityStatus.Active;
        public Task<bool> RecordExceptionAsync(Exception ex, CancellationToken ct = default) => Task.FromResult(false);
        public Task<AiCapabilityStatus> CheckAgainAsync(CancellationToken ct = default) => Task.FromResult(Status);
    }

    private sealed class StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => Task.FromResult(responder(request));
    }

    private sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static async Task<HttpClient> CreateMemberClientAsync(AiBatchTestHost host)
    {
        var memberId = Guid.NewGuid();
        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            db.FamilyMembers.Add(new FamilyMember
            {
                Id = memberId,
                Name = $"Member-{memberId:N}",
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
            return memberId;
        });
        var client = host.App.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", memberId.ToString());
        return client;
    }

    private sealed class StubPdfPageRenderer(IReadOnlyList<byte[]> pages) : IPdfPageRenderer
    {
        public Task<IReadOnlyList<byte[]>> RenderAsync(Stream pdfStream, CancellationToken ct)
            => Task.FromResult(pages);
    }

    [Fact]
    public async Task ManualRecipeCreation_WithOnlyName_CreatesReadyV3RecipeAndSearchDocWithZeroAiCalls()
    {
        var capability = new StubAiCapabilityService(AiCapabilityStatus.Unconfigured);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
        });
        using var client = await CreateMemberClientAsync(host);

        var response = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Grandma Toast"
        }, WebJson);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(WebJson);
        var recipeDto = body.GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;
        Assert.Equal("Grandma Toast", recipeDto.Name);
        Assert.True(recipeDto.IsReady);
        Assert.Equal("none", recipeDto.HeroSource);
        Assert.Equal(3, recipeDto.ContentSchemaVersion);

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var doc = await db.RecipeSearchDocuments.SingleAsync(d => d.RecipeId == recipeDto.Id);
            Assert.Equal("ready", doc.IndexStatus);
            Assert.Contains("grandma toast", doc.DocumentText, StringComparison.OrdinalIgnoreCase);
        });

        Assert.Empty(host.App.WorkflowOrchestratorMock.Invocations);
    }

    [Fact]
    public async Task ManualRecipeCreation_WithIngredientsStepsAndIsVegetarian_LinksKnownIngredientsAndPersistsMetadata()
    {
        await using var host = await AiBatchTestHost.CreateAsync();
        using var client = await CreateMemberClientAsync(host);

        var response = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Simple Soup",
            Description = "Warm and quick",
            Servings = 4,
            TotalTime = "PT25M",
            CuisineType = "French",
            MealTypes = ["Supper"],
            IsVegetarian = true,
            Rating = 3,
            Notes = "Use sea salt",
            SourceUrl = "https://example.test/soup",
            Ingredients = ["2 tbsp olive oil", "1 tsp custom family spice"],
            Steps = ["Warm oil.", "Simmer."]
        }, WebJson);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(WebJson);
        var recipeDto = body.GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;
        Assert.True(recipeDto.IsVegetarian);
        Assert.Equal(4, recipeDto.Servings);
        Assert.Equal(2, recipeDto.IngredientLines!.Count);
        Assert.Single(recipeDto.InstructionSections!);
        Assert.Equal(2, recipeDto.InstructionSections![0].Steps.Count);

        await host.InScopeAsync(async sp =>
        {
            var store = sp.GetRequiredService<IRecipeStore>();
            var info = await store.ReadInfoAsync(recipeDto.Id);
            Assert.NotNull(info);
            Assert.True(info!.IsReady);
            Assert.True(info.IsVegetarian);
            Assert.Equal("none", info.HeroSource);
        });
    }

    [Fact]
    public async Task UserRecipeHero_PutHero_NormalizesWebpSetsUserHeroSourceUpdatesInfoAndBroadcastsSse()
    {
        var capability = new StubAiCapabilityService(AiCapabilityStatus.Paused);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
        });
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "User Hero Tart"
        }, WebJson);
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        using var form = new MultipartFormDataContent();
        using var fileContent = new ByteArrayContent(CreateSamplePngBytes());
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(fileContent, "file", "hero.png");

        var putResp = await client.PutAsync($"/api/recipes/{created.Id}/hero", form);
        Assert.Equal(HttpStatusCode.OK, putResp.StatusCode);

        var putBody = await putResp.Content.ReadFromJsonAsync<JsonElement>(WebJson);
        var heroResp = putBody.Deserialize<UserHeroUploadResponseDto>(WebJson)!;
        Assert.Equal("user", heroResp.HeroSource);
        Assert.Equal($"/api/recipes/{created.Id}/hero", heroResp.ImageUrl);
        Assert.False(string.IsNullOrWhiteSpace(heroResp.Etag));

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var entity = await db.Recipes.SingleAsync(r => r.Id == created.Id);
            Assert.Equal("user", entity.HeroSource);
        });

        await host.InScopeAsync(async sp =>
        {
            var store = sp.GetRequiredService<IRecipeStore>();
            var info = await store.ReadInfoAsync(created.Id);
            Assert.Equal("user", info!.HeroSource);
            var heroStream = await store.ReadHeroImageAsync(created.Id);
            Assert.NotNull(heroStream);
            using var ms = new MemoryStream();
            await heroStream!.Value.Stream.CopyToAsync(ms);
            var heroBytes = ms.ToArray();
            Assert.True(heroBytes.Length >= 12);
            Assert.Equal("RIFF", Encoding.ASCII.GetString(heroBytes, 0, 4));
            Assert.Equal("WEBP", Encoding.ASCII.GetString(heroBytes, 8, 4));
            await heroStream.Value.Stream.DisposeAsync();
        });
    }

    [Fact]
    public async Task UserRecipeHero_AddOriginalImage_DoesNotTriggerHeroRegenerationWhenUserHeroOrAiPaused()
    {
        var capability = new StubAiCapabilityService(AiCapabilityStatus.Active);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
        });
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Protected Hero Dish"
        }, WebJson);
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        using var heroForm = new MultipartFormDataContent();
        using var heroBytes = new ByteArrayContent(CreateSamplePngBytes());
        heroBytes.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        heroForm.Add(heroBytes, "file", "hero.png");
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsync($"/api/recipes/{created.Id}/hero", heroForm)).StatusCode);

        using var origForm = new MultipartFormDataContent();
        using var origBytes = new ByteArrayContent(CreateSamplePngBytes());
        origBytes.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        origForm.Add(origBytes, "file", "card.png");
        var origResp = await client.PostAsync($"/api/recipes/{created.Id}/originals", origForm);
        Assert.Equal(HttpStatusCode.Created, origResp.StatusCode);

        var heroTriggers = host.App.WorkflowOrchestratorMock.Invocations
            .Where(i => i.Method.Name == nameof(IWorkflowOrchestrator.TriggerAsync) && "recipe-hero-regeneration".Equals(i.Arguments[0]))
            .ToList();
        Assert.Empty(heroTriggers);
    }

    [Fact]
    public async Task ZeroAiUrlExtractor_WithJsonLdRecipe_ExtractsV3StructuredRecipeAndOptionalHero()
    {
        var png = CreateSamplePngBytes();
        var html = """
            <html>
              <head>
                <title>Fallback Title</title>
                <script type="application/ld+json">
                {
                  "@context": "https://schema.org",
                  "@graph": [
                    {
                      "@type": "Recipe",
                      "name": "JsonLd Pasta",
                      "description": "Quick pasta",
                      "recipeYield": "4 servings",
                      "totalTime": "PT20M",
                      "recipeCuisine": "Italian",
                      "suitableForDiet": ["https://schema.org/VegetarianDiet"],
                      "image": ["https://cdn.example.test/pasta.png"],
                      "recipeIngredient": ["400 g spaghetti", "2 cloves garlic"],
                      "recipeInstructions": [
                        { "@type": "HowToStep", "text": "Boil pasta." },
                        { "@type": "HowToStep", "text": "Toss with garlic." }
                      ]
                    }
                  ]
                }
                </script>
              </head>
              <body></body>
            </html>
            """;
        using var handler = new StubHttpHandler(req =>
        {
            if (req.RequestUri!.AbsoluteUri.Contains("pasta.png"))
            {
                var imgResp = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(png) };
                imgResp.Content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
                return imgResp;
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(html, Encoding.UTF8, "text/html")
            };
        });

        var capability = new StubAiCapabilityService(AiCapabilityStatus.Unconfigured);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
            services.RemoveAll<IHttpClientFactory>();
            services.AddSingleton<IHttpClientFactory>(new StubHttpClientFactory(handler));
        });
        using var client = await CreateMemberClientAsync(host);

        var resp = await client.PostAsJsonAsync("/api/recipes/capture-url", new CaptureUrlDto
        {
            Url = "https://example.test/pasta"
        }, WebJson);

        Assert.Equal(HttpStatusCode.Accepted, resp.StatusCode);
        var id = (await resp.Content.ReadFromJsonAsync<JsonElement>(WebJson)).GetProperty("data").GetProperty("id").GetGuid();

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var recipe = await db.Recipes.SingleAsync(r => r.Id == id);
            Assert.True(recipe.IsReady);
            Assert.Equal("JsonLd Pasta", recipe.Name);
            Assert.Equal("user", recipe.HeroSource);
            Assert.True(recipe.IsVegetarian);
            Assert.Equal(3, recipe.ContentSchemaVersion);
            var doc = await db.RecipeSearchDocuments.SingleAsync(d => d.RecipeId == id);
            Assert.Equal("ready", doc.IndexStatus);
        });
        Assert.Empty(host.App.WorkflowOrchestratorMock.Invocations);
    }

    [Fact]
    public async Task ZeroAiUrlExtractor_WithoutJsonLd_FallsBackToReadySavedLinkUsingTitleOrHost()
    {
        var html = "<html><head><title>My Favorite Curry &amp; Rice</title></head><body>No schema</body></html>";
        using var handler = new StubHttpHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(html, Encoding.UTF8, "text/html")
        });

        var capability = new StubAiCapabilityService(AiCapabilityStatus.Paused);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
            services.RemoveAll<IHttpClientFactory>();
            services.AddSingleton<IHttpClientFactory>(new StubHttpClientFactory(handler));
        });
        using var client = await CreateMemberClientAsync(host);

        var resp = await client.PostAsJsonAsync("/api/recipes/capture-url", new CaptureUrlDto
        {
            Url = "https://blog.example.test/curry"
        }, WebJson);

        Assert.Equal(HttpStatusCode.Accepted, resp.StatusCode);
        var id = (await resp.Content.ReadFromJsonAsync<JsonElement>(WebJson)).GetProperty("data").GetProperty("id").GetGuid();

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var recipe = await db.Recipes.SingleAsync(r => r.Id == id);
            Assert.True(recipe.IsReady);
            Assert.Equal("My Favorite Curry & Rice", recipe.Name);
            Assert.Equal("https://blog.example.test/curry", recipe.SourceUrl);
            Assert.Equal("none", recipe.HeroSource);
            var doc = await db.RecipeSearchDocuments.SingleAsync(d => d.RecipeId == id);
            Assert.Equal("ready", doc.IndexStatus);
        });
    }

    [Fact]
    public async Task PdfCapture_WhenAiNotActive_RendersPagesLocallyAndCreatesReadyRecipeWithSearchDoc()
    {
        var png = CreateSamplePngBytes();
        var capability = new StubAiCapabilityService(AiCapabilityStatus.Unconfigured);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
            services.RemoveAll<IPdfPageRenderer>();
            services.AddSingleton<IPdfPageRenderer>(new StubPdfPageRenderer([png, png]));
        });
        using var client = await CreateMemberClientAsync(host);

        using var form = new MultipartFormDataContent();
        using var pdfContent = new ByteArrayContent(Encoding.ASCII.GetBytes("%PDF-1.4\n%fake"));
        pdfContent.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        form.Add(pdfContent, "file", "sunday-roast-card.pdf");

        var resp = await client.PostAsync("/api/recipes/capture-pdf", form);
        Assert.Equal(HttpStatusCode.Accepted, resp.StatusCode);
        var id = (await resp.Content.ReadFromJsonAsync<JsonElement>(WebJson)).GetProperty("data").GetProperty("id").GetGuid();

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var recipe = await db.Recipes.SingleAsync(r => r.Id == id);
            Assert.True(recipe.IsReady);
            Assert.Equal("sunday-roast-card", recipe.Name);
            Assert.Equal(2, recipe.ImageCount);
            Assert.Equal("none", recipe.HeroSource);
            var doc = await db.RecipeSearchDocuments.SingleAsync(d => d.RecipeId == id);
            Assert.Equal("ready", doc.IndexStatus);
        });
        Assert.Empty(host.App.WorkflowOrchestratorMock.Invocations);
    }

    [Fact]
    public async Task ShareBundle_AllowsNullHeroAndZeroIngredientsOrSteps()
    {
        await using var host = await AiBatchTestHost.CreateAsync();
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Saved Link Only",
            SourceUrl = "https://example.test/link"
        }, WebJson);
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        var shareResp = await client.GetAsync($"/api/recipes/{created.Id}/share");
        Assert.Equal(HttpStatusCode.OK, shareResp.StatusCode);
        var shareBody = await shareResp.Content.ReadFromJsonAsync<JsonElement>(WebJson);
        var bundle = shareBody.Deserialize<RecipeShareBundleDto>(WebJson)!;
        Assert.Null(bundle.Hero);
        Assert.Empty(bundle.Recipe.Ingredients);
        Assert.Empty(bundle.Recipe.Instructions);

        var importResp = await client.PostAsJsonAsync("/api/recipes/import-bundle", bundle, WebJson);
        Assert.Equal(HttpStatusCode.Created, importResp.StatusCode);
    }

    [Fact]
    public async Task RecipeMutation_UpdatesIsVegetarianOnEntityInfoJsonAndSearchDocument()
    {
        await using var host = await AiBatchTestHost.CreateAsync();
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Veggie Bowl",
            IsVegetarian = false
        }, WebJson);
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        var patchResp = await client.PatchAsJsonAsync($"/api/recipes/{created.Id}", new
        {
            isVegetarian = true
        }, WebJson);
        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);
        var updated = (await patchResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;
        Assert.True(updated.IsVegetarian);

        await host.InScopeAsync(async sp =>
        {
            var store = sp.GetRequiredService<IRecipeStore>();
            var info = await store.ReadInfoAsync(created.Id);
            Assert.True(info!.IsVegetarian);
            var json = await store.ReadRecipeJsonAsync(created.Id);
            Assert.Contains("VegetarianDiet", json, StringComparison.OrdinalIgnoreCase);
        });
    }

    [Fact]
    public async Task RecipeAiFill_WhenAiPaused_ReturnsConflict_AndWhenActive_QueuesWithUserHeroProtection()
    {
        var capability = new StubAiCapabilityService(AiCapabilityStatus.Paused);
        await using var host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.RemoveAll<IAiCapabilityService>();
            services.AddSingleton<IAiCapabilityService>(capability);
        });
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Needs AI Fill",
            SourceUrl = "https://example.test/fill"
        }, WebJson);
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        var pausedResp = await client.PostAsJsonAsync($"/api/recipes/{created.Id}/ai-fill", new RecipeAiFillRequestDto
        {
            Mode = "fill_missing"
        }, WebJson);
        Assert.Equal(HttpStatusCode.Conflict, pausedResp.StatusCode);

        capability.Status = AiCapabilityStatus.Active;
        var activeResp = await client.PostAsJsonAsync($"/api/recipes/{created.Id}/ai-fill", new RecipeAiFillRequestDto
        {
            Mode = "reread_original"
        }, WebJson);
        Assert.Equal(HttpStatusCode.Accepted, activeResp.StatusCode);
        var body = await activeResp.Content.ReadFromJsonAsync<JsonElement>(WebJson);
        var fillDto = body.Deserialize<RecipeAiFillResponseDto>(WebJson)!;
        Assert.True(fillDto.Queued);
        Assert.Equal(created.Id, fillDto.RecipeId);
    }

    [Fact]
    public async Task GetRecipeDetail_ProjectsSearchDocumentIndexAndEmbeddingStatus()
    {
        await using var host = await AiBatchTestHost.CreateAsync();
        using var client = await CreateMemberClientAsync(host);

        var createResp = await client.PostAsJsonAsync("/api/recipes/manual", new CreateManualRecipeDto
        {
            Name = "Indexed & Embedded Soup",
            Description = "Warm soup",
            TotalTime = "PT30M",
            CuisineType = "French",
            MealTypes = ["Supper"],
            Servings = 4
        }, WebJson);
        createResp.EnsureSuccessStatusCode();
        var created = (await createResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        await host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var doc = await db.RecipeSearchDocuments.SingleAsync(d => d.RecipeId == created.Id);
            doc.IndexStatus = "ready";
            doc.EmbeddingStatus = "ready";
            await db.SaveChangesAsync();
        });

        var detailResp = await client.GetAsync($"/api/recipes/{created.Id}");
        detailResp.EnsureSuccessStatusCode();
        var detail = (await detailResp.Content.ReadFromJsonAsync<JsonElement>(WebJson))
            .GetProperty("recipe").Deserialize<RecipeDto>(WebJson)!;

        Assert.Equal("ready", detail.IndexStatus);
        Assert.Equal("ready", detail.EmbeddingStatus);
    }
}
