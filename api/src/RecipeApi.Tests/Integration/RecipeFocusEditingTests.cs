using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeFocusEditingTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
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
    public async Task GetRecipe_ReturnsPersistedFocuses()
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = id,
            Name = "Salmon Linguine",
            Focuses = ["fish", "pasta"],
            IsReady = true
        });
        await _db.SaveChangesAsync();

        using var detail = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{id}"));
        var recipe = detail.RootElement.GetProperty("recipe");
        Assert.True(recipe.TryGetProperty("focuses", out var focusesProp));
        var focuses = focusesProp.EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(["fish", "pasta"], focuses);
    }

    [Fact]
    public async Task GetRecipe_WhenFocusesIsNull_ReturnsEffectiveClassifiedFocusesAndPreservesNullOnUnrelatedPatch()
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = id,
            Name = "Salmon Linguine",
            Focuses = null,
            IsVegetarian = false,
            IsReady = true
        });
        await _db.SaveChangesAsync();

        using var detail = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{id}"));
        var focusesProp = detail.RootElement.GetProperty("recipe").GetProperty("focuses");
        Assert.Equal(JsonValueKind.Array, focusesProp.ValueKind);
        var focuses = focusesProp.EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(["fish", "pasta"], focuses);

        var unrelatedPatch = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { name = "Creamy Salmon Linguine" });
        Assert.Equal(HttpStatusCode.OK, unrelatedPatch.StatusCode);
        _db.ChangeTracker.Clear();
        Assert.Null((await _db.Recipes.FindAsync(id))!.Focuses);

        var clearPatch = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { focuses = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.OK, clearPatch.StatusCode);

        using var clearedDetail = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{id}"));
        var clearedFocuses = clearedDetail.RootElement.GetProperty("recipe").GetProperty("focuses");
        Assert.Equal(JsonValueKind.Array, clearedFocuses.ValueKind);
        Assert.Empty(clearedFocuses.EnumerateArray());
    }

    [Fact]
    public async Task PatchRecipe_OmittedAndNullPreserveFocuses_EmptyArrayOverridesHeuristics()
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = id,
            Name = "Beef Stew",
            Focuses = ["beef"],
            IsReady = true
        });
        await _db.SaveChangesAsync();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Beef Stew", Focuses = ["beef"], IsReady = true });

        foreach (var payload in new object[] { new { name = "Hearty Beef Stew" }, new { focuses = (string[]?)null } })
        {
            var preserved = await _client.PatchAsJsonAsync($"/api/recipes/{id}", payload);
            Assert.Equal(HttpStatusCode.OK, preserved.StatusCode);
            _db.ChangeTracker.Clear();
            Assert.Equal(["beef"], (await _db.Recipes.FindAsync(id))!.Focuses!);
        }

        var cleared = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { focuses = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.OK, cleared.StatusCode);
        using (var body = JsonDocument.Parse(await cleared.Content.ReadAsStringAsync()))
        {
            var returnedFocuses = body.RootElement.GetProperty("recipe").GetProperty("focuses");
            Assert.Equal(JsonValueKind.Array, returnedFocuses.ValueKind);
            Assert.Empty(returnedFocuses.EnumerateArray());
        }

        _db.ChangeTracker.Clear();
        var saved = (await _db.Recipes.FindAsync(id))!;
        Assert.NotNull(saved.Focuses);
        Assert.Empty(saved.Focuses);
        Assert.Empty(RecipeFocusClassifier.Classify(saved));
        Assert.Empty((await store.ReadInfoAsync(id))!.Focuses!);
    }

    [Theory]
    [InlineData("seafood")]
    [InlineData("chicken")]
    public async Task PatchRecipe_UnknownFocusId_ReturnsBadRequestWithoutMutatingRecipe(string invalidFocus)
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = id,
            Name = "Pork Chop",
            Focuses = ["pork"],
            IsReady = true
        });
        await _db.SaveChangesAsync();

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { focuses = new[] { invalidFocus } });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        _db.ChangeTracker.Clear();
        Assert.Equal(["pork"], (await _db.Recipes.FindAsync(id))!.Focuses!);
    }

    [Fact]
    public async Task PatchRecipe_IsVegetarianTrue_StripsMeatAndFishWhileKeepingPasta()
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = id,
            Name = "Seafood Pasta",
            Focuses = ["fish", "pasta"],
            IsVegetarian = false,
            IsReady = true
        });
        await _db.SaveChangesAsync();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Seafood Pasta", Focuses = ["fish", "pasta"], IsReady = true });

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new
        {
            isVegetarian = true,
            focuses = new[] { "fish", "pasta" }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        _db.ChangeTracker.Clear();
        var saved = (await _db.Recipes.FindAsync(id))!;
        Assert.True(saved.IsVegetarian);
        Assert.Equal(["pasta"], saved.Focuses!);
        Assert.Equal(["pasta"], (await store.ReadInfoAsync(id))!.Focuses!);
    }

    [Fact]
    public async Task PatchRecipe_FocusOnly_UpdatesInfoAndSearchMetadataInPlaceWithoutReembedding()
    {
        var id = Guid.NewGuid();
        var recipe = new Recipe
        {
            Id = id,
            Name = "Weeknight Skillet",
            Focuses = ["beef"],
            IsReady = true
        };
        _db.Recipes.Add(recipe);
        var originalFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = id,
            DocumentText = "Weeknight Skillet",
            SearchMetadata = """{"focuses":["beef"]}""",
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            EmbeddingFingerprint = "embed-fp-1",
            SourceFingerprint = originalFingerprint,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });
        await _db.SaveChangesAsync();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Weeknight Skillet", Focuses = ["beef"], IsReady = true });

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { focuses = new[] { "pork" } });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        _db.ChangeTracker.Clear();
        var updatedRecipe = (await _db.Recipes.FindAsync(id))!;
        Assert.Equal(["pork"], updatedRecipe.Focuses!);
        Assert.Equal(["pork"], (await store.ReadInfoAsync(id))!.Focuses!);

        var sidecar = (await _db.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == id));
        Assert.Equal("ready", sidecar.IndexStatus);
        Assert.Equal("ready", sidecar.EmbeddingStatus);
        Assert.Equal("embed-fp-1", sidecar.EmbeddingFingerprint);
        Assert.Equal(originalFingerprint, sidecar.SourceFingerprint);

        using var metadataDoc = JsonDocument.Parse(sidecar.SearchMetadata);
        var metadataFocuses = metadataDoc.RootElement.GetProperty("focuses")
            .EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(["pork"], metadataFocuses);

        Assert.DoesNotContain(
            await _db.WorkflowInstances.AsNoTracking().ToListAsync(),
            w => w.WorkflowId == "index-recipe-search");
    }
}
