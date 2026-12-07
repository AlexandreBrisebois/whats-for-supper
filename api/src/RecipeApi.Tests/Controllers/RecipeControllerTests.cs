using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public class RecipeControllerTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    // A minimal valid JPEG image (generated with SkiaSharp).
    private static readonly byte[] MinimalJpeg = CreateSolidJpeg(16, 16);

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client  = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    // ── POST /api/recipes — validation failures ───────────────────────────────

    [Fact]
    public async Task CreateRecipe_Without_Images_Returns_BadRequest()
    {
        using var response = await SendRecipeFormAsync(rating: 2, cookedIndex: -1, includeImage: false, familyMemberId: _factory.DefaultFamilyMemberId);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CreateRecipe_With_Invalid_Rating_Returns_BadRequest()
    {
        // Rating=99 is outside [0,3] — fails [Range] model validation before reaching service.
        using var response = await SendRecipeFormAsync(rating: 99, cookedIndex: -1, includeImage: true, familyMemberId: _factory.DefaultFamilyMemberId);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CreateRecipe_Without_FamilyMemberHeader_Returns_BadRequest()
    {
        using var response = await SendRecipeFormAsync(rating: 2, cookedIndex: -1, includeImage: true, familyMemberId: null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // ── POST /api/recipes — happy path ────────────────────────────────────────

    [Fact]
    public async Task CreateRecipe_With_Valid_Data_Returns_Accepted_With_RecipeId()
    {
        using var response = await SendRecipeFormAsync(rating: 2, cookedIndex: 0, includeImage: true, familyMemberId: _factory.DefaultFamilyMemberId);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement.GetProperty("data");
        Assert.True(data.TryGetProperty("id", out var idProp));
        var recipeId = idProp.GetGuid();
        Assert.NotEqual(Guid.Empty, recipeId);

        // Verify that a 'recipe-import' workflow instance was queued
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var workflow = await db.WorkflowInstances
                .FirstOrDefaultAsync(w => w.WorkflowId == "recipe-import" &&
                                          w.Parameters != null &&
                                          w.Parameters.Contains(recipeId.ToString()));
            Assert.NotNull(workflow);
        }
    }

    [Fact]
    public async Task CreateRecipe_WithOversizedRotatedJpeg_StoresUprightOptimizedWebpUnder1MB()
    {
        // 2600x1800 raw pixels with EXIF Orientation 6 (90° CW -> upright 1800x2600 -> downscaled to 1523x2200)
        var raw = CreateSolidJpeg(2600, 1800);
        var rotated = InjectExifOrientation(raw, orientation: 6);

        using var form = new MultipartFormDataContent();
        using var ratingContent = new StringContent("2");
        using var cookedContent = new StringContent("0");
        form.Add(ratingContent, "Rating");
        form.Add(cookedContent, "FinishedDishImageIndex");
        using var imageContent = new ByteArrayContent(rotated);
        imageContent.Headers.ContentType = MediaTypeHeaderValue.Parse("image/jpeg");
        form.Add(imageContent, "files", "portrait-photo.jpg");

        using var request = BuildPostRequest(form, _factory.DefaultFamilyMemberId);
        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipeId = doc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        using var storedResponse = await _client.GetAsync($"/api/recipes/{recipeId}/original/0");
        Assert.Equal(HttpStatusCode.OK, storedResponse.StatusCode);
        Assert.Equal("image/webp", storedResponse.Content.Headers.ContentType?.MediaType);

        var storedBytes = await storedResponse.Content.ReadAsByteArrayAsync();
        Assert.InRange(storedBytes.Length, 1, RecipeImageOptimizer.StrictMaxBytes - 1);

        using var data = SKData.CreateCopy(storedBytes);
        using var codec = SKCodec.Create(data);
        Assert.NotNull(codec);
        Assert.Equal(SKEncodedImageFormat.Webp, codec!.EncodedFormat);
        Assert.Equal(SKEncodedOrigin.TopLeft, codec.EncodedOrigin);
        Assert.Equal(1523, codec.Info.Width);
        Assert.Equal(2200, codec.Info.Height);
        using var decoded = SKBitmap.Decode(codec);
        Assert.NotNull(decoded);
    }

    [Fact]
    public async Task CreateRecipe_WithCorruptImageBytes_ReturnsBadRequest_AndPersistsNoRecipe()
    {
        using var form = new MultipartFormDataContent();
        using var ratingContent = new StringContent("2");
        using var cookedContent = new StringContent("0");
        form.Add(ratingContent, "Rating");
        form.Add(cookedContent, "FinishedDishImageIndex");
        using var imageContent = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
        imageContent.Headers.ContentType = MediaTypeHeaderValue.Parse("image/jpeg");
        form.Add(imageContent, "files", "corrupt.jpg");

        using var request = BuildPostRequest(form, _factory.DefaultFamilyMemberId);
        using var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(await db.Recipes.AsNoTracking().ToListAsync());
    }

    // ── GET /api/recipes?order=explore ───────────────────────────────────────

    [Fact]
    public async Task GetRecipes_WithOrderExplore_Returns_Paginated_List()
    {
        var response = await _client.GetAsync("/api/recipes?order=explore&page=1&limit=10");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.TryGetProperty("recipes",    out var recipes),    "missing 'recipes'");
        Assert.True(doc.RootElement.TryGetProperty("pagination", out var pagination), "missing 'pagination'");
        Assert.Equal(JsonValueKind.Array, recipes.ValueKind);
        Assert.True(pagination.TryGetProperty("page",  out _));
        Assert.True(pagination.TryGetProperty("limit", out _));
        Assert.True(pagination.TryGetProperty("total", out _));
    }

    [Fact]
    public async Task GetRecipes_WithInvalidOrder_Returns_BadRequest()
    {
        var response = await _client.GetAsync("/api/recipes?order=invalid");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        // Response is wrapped in { data: { error: "..." } } by SuccessWrappingFilter
        var data = root.TryGetProperty("data", out var d) ? d : root;
        Assert.True(data.TryGetProperty("error", out var error), "missing 'error' field");
        Assert.Contains("explore", error.GetString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetRecipes_WithInvalidOrder_Mentions_Alphabetical_And_Explore()
    {
        var response = await _client.GetAsync("/api/recipes?order=invalid");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var data = root.TryGetProperty("data", out var d) ? d : root;
        var error = data.GetProperty("error").GetString();
        Assert.Contains("alphabetical", error, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("explore", error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetRecipes_WithOrderAlphabetical_OrdersCaseInsensitivelyAcrossPagesWithoutHistoryGeneration()
    {
        var lowId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var highId = Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff");
        var now = DateTimeOffset.UtcNow;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new RecipeApi.Models.Recipe { Id = Guid.NewGuid(), Name = "Zucchini Bread", IsReady = true, CreatedAt = now.AddMinutes(3), UpdatedAt = now },
                new RecipeApi.Models.Recipe { Id = Guid.NewGuid(), Name = "apple Crisp", IsReady = true, CreatedAt = now.AddMinutes(1), UpdatedAt = now },
                new RecipeApi.Models.Recipe { Id = highId, Name = "Berry Tart", IsReady = true, CreatedAt = now.AddMinutes(2), UpdatedAt = now },
                new RecipeApi.Models.Recipe { Id = lowId, Name = "berry tart", IsReady = true, CreatedAt = now.AddMinutes(4), UpdatedAt = now }
            );
            await db.SaveChangesAsync();
        }

        var page1Resp = await _client.GetAsync("/api/recipes?order=alphabetical&page=1&limit=2");
        Assert.Equal(HttpStatusCode.OK, page1Resp.StatusCode);
        using var page1Doc = JsonDocument.Parse(await page1Resp.Content.ReadAsStringAsync());
        var page1Items = page1Doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();
        Assert.Equal(2, page1Items.Count);
        Assert.Equal("apple Crisp", page1Items[0].GetProperty("name").GetString());
        Assert.Equal(lowId, page1Items[1].GetProperty("id").GetGuid());
        Assert.True(!page1Doc.RootElement.TryGetProperty("historyGeneration", out var hg1) || hg1.ValueKind == JsonValueKind.Null);

        var page2Resp = await _client.GetAsync("/api/recipes?order=alphabetical&page=2&limit=2");
        Assert.Equal(HttpStatusCode.OK, page2Resp.StatusCode);
        using var page2Doc = JsonDocument.Parse(await page2Resp.Content.ReadAsStringAsync());
        var page2Items = page2Doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();
        Assert.Equal(2, page2Items.Count);
        Assert.Equal(highId, page2Items[0].GetProperty("id").GetGuid());
        Assert.Equal("Zucchini Bread", page2Items[1].GetProperty("name").GetString());
    }

    [Fact]
    public async Task GetRecipes_WithOrderExplore_NeverCookedRecipes_AppearFirst()
    {
        // Arrange: seed one recipe with a lastCookedDate and one without
        Guid neverCookedId;
        Guid cookedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var neverCooked = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Never Cooked",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                LastCookedDate = null,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var cooked = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Already Cooked",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                LastCookedDate = now.AddDays(-10),
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(neverCooked, cooked);
            await db.SaveChangesAsync();

            neverCookedId = neverCooked.Id;
            cookedId = cooked.Id;
        }

        // Act
        var response = await _client.GetAsync("/api/recipes?order=explore&page=1&limit=20");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        // Find positions of our two seeded recipes
        var neverCookedIndex = recipes.FindIndex(r => r.GetProperty("id").GetGuid() == neverCookedId);
        var cookedIndex       = recipes.FindIndex(r => r.GetProperty("id").GetGuid() == cookedId);

        Assert.True(neverCookedIndex >= 0, "Never-cooked recipe not found in results");
        Assert.True(cookedIndex >= 0,      "Cooked recipe not found in results");
        Assert.True(neverCookedIndex < cookedIndex,
            $"Never-cooked recipe (index {neverCookedIndex}) should appear before cooked recipe (index {cookedIndex})");
    }

    [Fact]
    public async Task GetRecipes_WithOrderExplore_ExcludesSoftDeletedRecipes()
    {
        // Arrange: seed one active and one soft-deleted recipe
        Guid activeId;
        Guid deletedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var active = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Active Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var deleted = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Deleted Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                DeletedAt = now.AddDays(-1),
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(active, deleted);
            await db.SaveChangesAsync();

            activeId  = active.Id;
            deletedId = deleted.Id;
        }

        // Act
        var response = await _client.GetAsync("/api/recipes?order=explore&page=1&limit=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        var ids = recipes.Select(r => r.GetProperty("id").GetGuid()).ToHashSet();
        Assert.Contains(activeId,  ids);
        Assert.DoesNotContain(deletedId, ids);
    }

    [Fact]
    public async Task GetRecipes_WithOrderExplore_OldestCookedAppearsBeforeRecentlyCooked()
    {
        // Arrange: two cooked recipes — one cooked long ago, one recently
        Guid oldCookedId;
        Guid recentCookedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var oldCooked = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Old Cooked",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                LastCookedDate = now.AddDays(-100),
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var recentCooked = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Recent Cooked",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                LastCookedDate = now.AddDays(-1),
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(oldCooked, recentCooked);
            await db.SaveChangesAsync();

            oldCookedId    = oldCooked.Id;
            recentCookedId = recentCooked.Id;
        }

        // Act
        var response = await _client.GetAsync("/api/recipes?order=explore&page=1&limit=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        var oldIndex    = recipes.FindIndex(r => r.GetProperty("id").GetGuid() == oldCookedId);
        var recentIndex = recipes.FindIndex(r => r.GetProperty("id").GetGuid() == recentCookedId);

        Assert.True(oldIndex >= 0,    "Old-cooked recipe not found in results");
        Assert.True(recentIndex >= 0, "Recent-cooked recipe not found in results");
        Assert.True(oldIndex < recentIndex,
            $"Old-cooked recipe (index {oldIndex}) should appear before recently-cooked recipe (index {recentIndex})");
    }

    [Fact]
    public async Task GetRecipes_WithoutOrderParam_UsesDefaultOrdering()
    {
        // Absent order param should still return 200 with the standard list shape
        var response = await _client.GetAsync("/api/recipes?page=1&limit=10");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.TryGetProperty("recipes",    out _), "missing 'recipes'");
        Assert.True(doc.RootElement.TryGetProperty("pagination", out _), "missing 'pagination'");
    }

    // ── GET /api/recipes ──────────────────────────────────────────────────────

    [Fact]
    public async Task GetRecipes_Returns_Paginated_List()
    {
        var response = await _client.GetAsync("/api/recipes?page=1&limit=10");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.TryGetProperty("recipes",    out var recipes),    "missing 'recipes'");
        Assert.True(doc.RootElement.TryGetProperty("pagination", out var pagination), "missing 'pagination'");
        Assert.Equal(JsonValueKind.Array, recipes.ValueKind);
        Assert.True(pagination.TryGetProperty("page",  out _));
        Assert.True(pagination.TryGetProperty("limit", out _));
        Assert.True(pagination.TryGetProperty("total", out _));
    }

    [Fact]
    public async Task GetRecipes_Excludes_NotReady_Recipes()
    {
        Guid readyId;
        Guid pendingPhotoImportId;
        Guid pendingUrlImportId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var ready = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Ready Stack Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            var pendingPhotoImport = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = null,
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                CreatedAt = now.AddSeconds(1),
                UpdatedAt = now.AddSeconds(1)
            };

            var pendingUrlImport = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Captured Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 0,
                IsSynthesized = false,
                IsReady = false,
                CreatedAt = now.AddSeconds(2),
                UpdatedAt = now.AddSeconds(2)
            };

            db.Recipes.AddRange(ready, pendingPhotoImport, pendingUrlImport);
            await db.SaveChangesAsync();

            readyId = ready.Id;
            pendingPhotoImportId = pendingPhotoImport.Id;
            pendingUrlImportId = pendingUrlImport.Id;
        }

        var response = await _client.GetAsync("/api/recipes?page=1&limit=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var ids = doc.RootElement.GetProperty("recipes")
            .EnumerateArray()
            .Select(r => r.GetProperty("id").GetGuid())
            .ToHashSet();

        Assert.Contains(readyId, ids);
        Assert.DoesNotContain(pendingPhotoImportId, ids);
        Assert.DoesNotContain(pendingUrlImportId, ids);
    }

    // ── GET /api/recipes/{id} ─────────────────────────────────────────────────

    [Fact]
    public async Task GetRecipeDetail_Returns_Recipe()
    {
        // Arrange: create a recipe
        using var created = await SendRecipeFormAsync(rating: 3, cookedIndex: 0, includeImage: true, familyMemberId: _factory.DefaultFamilyMemberId);
        Assert.Equal(HttpStatusCode.Accepted, created.StatusCode);

        var createJson = await created.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var recipeId = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        // Act
        var detail = await _client.GetAsync($"/api/recipes/{recipeId}");

        // Assert
        Assert.Equal(HttpStatusCode.OK, detail.StatusCode);

        var detailJson = await detail.Content.ReadAsStringAsync();
        using var detailDoc = JsonDocument.Parse(detailJson);
        Assert.True(detailDoc.RootElement.TryGetProperty("recipe", out var recipe));
        Assert.Equal(recipeId, recipe.GetProperty("id").GetGuid());
    }

    // ── GET /api/recipes/{id}/original/{index} ────────────────────────────────

    [Fact]
    public async Task GetImage_Returns_Image_Binary()
    {
        // Arrange: write a fake image directly into the factory's store
        var recipeId = Guid.NewGuid();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.SaveOriginalImageAsync(recipeId, 0, "image/jpeg", new MemoryStream(MinimalJpeg));

        // Act — URL is now under /api/recipes/ (unified route convention)
        var response = await _client.GetAsync($"/api/recipes/{recipeId}/original/0");

        // Assert
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/jpeg", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.True(bytes.Length > 0);
    }

    // ── GET /api/recipes/{id}/hero ────────────────────────────────────────────

    [Fact]
    public async Task GetHero_Returns_Hero_Image_When_Present()
    {
        // Arrange: write a fake hero image into the factory's store
        var recipeId = Guid.NewGuid();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.SaveHeroImageAsync(recipeId, new MemoryStream(MinimalJpeg));

        // Act
        var response = await _client.GetAsync($"/api/recipes/{recipeId}/hero");

        // Assert
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/jpeg", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.True(bytes.Length > 0);
    }

    [Fact]
    public async Task GetHero_Returns_CacheControl_Header()
    {
        // Arrange: write a fake hero image into the factory's store (same MinimalJpeg bytes as GetHero_Returns_Hero_Image_When_Present)
        var recipeId = Guid.NewGuid();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.SaveHeroImageAsync(recipeId, new MemoryStream(MinimalJpeg));

        // Act
        var response = await _client.GetAsync($"/api/recipes/{recipeId}/hero");

        // Assert — Bug 2 exploration: this FAILS on unfixed code because Cache-Control is absent
        // Counterexample: GET /api/recipes/{known-id}/hero → 200 OK, Cache-Control header → null
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(
            response.Headers.TryGetValues("Cache-Control", out var values),
            "Cache-Control header is absent — Bug 2 confirmed: hero endpoint does not set Cache-Control"
        );
        Assert.Equal("public, max-age=31536000, immutable", string.Join(", ", values!));
    }

    [Fact]
    public async Task GetHero_Returns_NotFound_Before_Import_Completes()
    {
        // A new recipe with no hero.jpg should return 404
        var recipeId = Guid.NewGuid();
        var response = await _client.GetAsync($"/api/recipes/{recipeId}/hero");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    // ── POST /api/recipes/imports/bulk ──────────────────────────────────────

    [Fact]
    public async Task BulkTriggerImport_WithNoUnimportedRecipes_Returns_Accepted_With_Zero_Count()
    {
        // No recipes in the DB — expect 202 with queuedCount = 0
        var response = await _client.PostAsync("/api/recipes/imports/bulk", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.True(root.TryGetProperty("queuedCount", out var count), "missing 'queuedCount'");
        Assert.Equal(0, count.GetInt32());
        Assert.True(root.TryGetProperty("instanceIds", out var ids), "missing 'instanceIds'");
        Assert.Equal(JsonValueKind.Array, ids.ValueKind);
        Assert.Equal(0, ids.GetArrayLength());
    }

    [Fact]
    public async Task BulkTriggerImport_WithUnimportedRecipes_Queues_Each_One()
    {
        // Arrange: seed two recipes with Name == null (unimported)
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new RecipeApi.Models.Recipe
                {
                    Id = Guid.NewGuid(), Name = null, AddedBy = _factory.DefaultFamilyMemberId,
                    ImageCount = 1, CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
                },
                new RecipeApi.Models.Recipe
                {
                    Id = Guid.NewGuid(), Name = null, AddedBy = _factory.DefaultFamilyMemberId,
                    ImageCount = 1, CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
                }
            );
            await db.SaveChangesAsync();
        }

        // Act
        var response = await _client.PostAsync("/api/recipes/imports/bulk", null);

        // Assert
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.True(root.TryGetProperty("queuedCount", out var count), "missing 'queuedCount'");
        Assert.Equal(2, count.GetInt32());

        Assert.True(root.TryGetProperty("instanceIds", out var ids), "missing 'instanceIds'");
        Assert.Equal(2, ids.GetArrayLength());
    }

    [Fact]
    public async Task BulkTriggerImport_DoesNot_Queue_Already_Imported_Recipes()
    {
        // Arrange: one imported (Name set) and one unimported (Name null)
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new RecipeApi.Models.Recipe
                {
                    Id = Guid.NewGuid(), Name = "Already imported", AddedBy = _factory.DefaultFamilyMemberId,
                    ImageCount = 1, CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
                },
                new RecipeApi.Models.Recipe
                {
                    Id = Guid.NewGuid(), Name = null, AddedBy = _factory.DefaultFamilyMemberId,
                    ImageCount = 1, CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
                }
            );
            await db.SaveChangesAsync();
        }

        var response = await _client.PostAsync("/api/recipes/imports/bulk", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(1, doc.RootElement.GetProperty("queuedCount").GetInt32());
    }

    // ── GET /api/recipes — duplicate prevention filtering ────────────────────

    [Fact]
    public async Task GetRecipesList_FilterById_ReturnsMatch()
    {
        Guid matchedId;
        Guid nonMatchedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var matched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Matched Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var nonMatched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Other Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(matched, nonMatched);
            await db.SaveChangesAsync();

            matchedId = matched.Id;
            nonMatchedId = nonMatched.Id;
        }

        var response = await _client.GetAsync($"/api/recipes?id={matchedId}&page=1&limit=10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        Assert.Single(recipes);
        Assert.Equal(matchedId, recipes[0].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task GetRecipesList_FilterByName_ReturnsCaseInsensitiveMatch()
    {
        Guid matchedId;
        Guid nonMatchedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var matched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Spaghetti Carbonara",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var nonMatched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Lasagna Bolognese",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(matched, nonMatched);
            await db.SaveChangesAsync();

            matchedId = matched.Id;
            nonMatchedId = nonMatched.Id;
        }

        // Query with mixed case and leading/trailing whitespace
        var response = await _client.GetAsync("/api/recipes?name=  sPaGhEtTi CaRbOnArA  &page=1&limit=10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        Assert.Single(recipes);
        Assert.Equal(matchedId, recipes[0].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task GetRecipesList_FilterByUrl_ReturnsMatch()
    {
        Guid matchedId;
        Guid nonMatchedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var matched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Matched URL",
                AddedBy = _factory.DefaultFamilyMemberId,
                SourceUrl = "https://example.com/spaghetti-recipe",
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var nonMatched = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Non Matched URL",
                AddedBy = _factory.DefaultFamilyMemberId,
                SourceUrl = "https://example.com/lasagna-recipe",
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(matched, nonMatched);
            await db.SaveChangesAsync();

            matchedId = matched.Id;
            nonMatchedId = nonMatched.Id;
        }

        // Query with mixed case and leading/trailing whitespace for the URL
        var response = await _client.GetAsync("/api/recipes?url=  https://eXaMpLe.CoM/SpAgHeTtI-rEcIpE  &page=1&limit=10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        Assert.Single(recipes);
        Assert.Equal(matchedId, recipes[0].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task GetRecipesList_IgnoresSoftDeletedDuplicates()
    {
        Guid activeId;
        Guid deletedId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var active = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Duplicate Name",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var deleted = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Duplicate Name",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                DeletedAt = now.AddDays(-1),
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(active, deleted);
            await db.SaveChangesAsync();

            activeId = active.Id;
            deletedId = deleted.Id;
        }

        var response = await _client.GetAsync("/api/recipes?name=Duplicate%20Name&page=1&limit=10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        Assert.Single(recipes);
        Assert.Equal(activeId, recipes[0].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task GetRecipesList_IgnoresNotReadyDuplicates()
    {
        Guid readyId;
        Guid notReadyId;

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var ready = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Ready Duplicate",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            };
            var notReady = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Ready Duplicate",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = false,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Recipes.AddRange(ready, notReady);
            await db.SaveChangesAsync();

            readyId = ready.Id;
            notReadyId = notReady.Id;
        }

        var response = await _client.GetAsync("/api/recipes?name=Ready%20Duplicate&page=1&limit=10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes").EnumerateArray().ToList();

        Assert.Single(recipes);
        Assert.Equal(readyId, recipes[0].GetProperty("id").GetGuid());
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private async Task<HttpResponseMessage> SendRecipeFormAsync(
        int rating, int cookedIndex, bool includeImage, Guid? familyMemberId)
    {
        using var form = new MultipartFormDataContent();
        using var ratingContent = new StringContent(rating.ToString());
        using var cookedContent = new StringContent(cookedIndex.ToString());
        form.Add(ratingContent, "Rating");
        form.Add(cookedContent, "FinishedDishImageIndex");

        using var imageContent = includeImage ? new ByteArrayContent(MinimalJpeg) : null;
        if (imageContent is not null)
        {
            imageContent.Headers.ContentType = MediaTypeHeaderValue.Parse("image/jpeg");
            // Field name must match the controller's parameter name ("files")
            // because [FromForm] IFormFileCollection binds by name.
            form.Add(imageContent, "files", "test.jpg");
        }

        using var request = familyMemberId is { } memberId
            ? BuildPostRequest(form, familyMemberId: memberId)
            : new HttpRequestMessage(HttpMethod.Post, "/api/recipes") { Content = form };
        return await _client.SendAsync(request);
    }

    private static HttpRequestMessage BuildPostRequest(
        MultipartFormDataContent form, Guid familyMemberId)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes")
        {
            Content = form
        };
        request.Headers.Add("X-Family-Member-Id", familyMemberId.ToString());
        return request;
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
