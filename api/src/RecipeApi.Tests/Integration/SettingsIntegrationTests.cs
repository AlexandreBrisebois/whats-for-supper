using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

/// <summary>
/// Integration tests for Phase 12 — Settings persistence (Phase B).
/// Covers GET/POST round-trips, upsert behaviour, and the SynthesizeRecipeAsync stub.
/// </summary>
public class SettingsIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private SettingsService _service = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<SettingsService>>();
        _service = new SettingsService(new RecipeApi.Services.SystemClock(), _db, logger);
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    // ── GET unknown key returns null ──────────────────────────────────────────

    [Fact]
    public async Task GetSettingAsync_UnknownKey_ReturnsNull()
    {
        var result = await _service.GetSettingAsync("does_not_exist");
        Assert.Null(result);
    }

    // ── POST then GET round-trips the value ───────────────────────────────────

    [Fact]
    public async Task UpsertThenGet_RoundTripsValue()
    {
        var value = JsonDocument.Parse("""{"description":"Our Family Spaghetti","recipeId":"660e8400-e29b-41d4-a716-446655440010"}""").RootElement;

        await _service.UpsertSettingAsync("family_goto", value);

        var retrieved = await _service.GetSettingAsync("family_goto");

        Assert.NotNull(retrieved);
        Assert.Equal("family_goto", retrieved.Key);
        Assert.Equal("Our Family Spaghetti", retrieved.Value.GetProperty("description").GetString());
        Assert.Equal("660e8400-e29b-41d4-a716-446655440010", retrieved.Value.GetProperty("recipeId").GetString());
    }

    // ── Second POST with same key updates (upsert), does not duplicate ────────

    [Fact]
    public async Task UpsertSettingAsync_SameKey_UpdatesNotDuplicates()
    {
        var first = JsonDocument.Parse("""{"description":"Spaghetti"}""").RootElement;
        var second = JsonDocument.Parse("""{"description":"Tacos"}""").RootElement;

        await _service.UpsertSettingAsync("family_goto", first);
        await _service.UpsertSettingAsync("family_goto", second);

        var count = _db.FamilySettings.Count(s => s.Key == "family_goto");
        Assert.Equal(1, count);

        var retrieved = await _service.GetSettingAsync("family_goto");
        Assert.Equal("Tacos", retrieved!.Value.GetProperty("description").GetString());
    }

    // ── aisle_order round-trips and updates in place ──────────────────────────

    [Fact]
    public async Task AisleOrderKey_UpsertThenGet_RoundTripsAndUpdatesInPlace()
    {
        Assert.Equal("aisle_order", SettingsService.AisleOrderKey);

        var initial = JsonDocument.Parse("""{"sections":["Produce","Bakery"]}""").RootElement;
        await _service.UpsertSettingAsync(SettingsService.AisleOrderKey, initial);

        var retrieved = await _service.GetSettingAsync(SettingsService.AisleOrderKey);
        Assert.NotNull(retrieved);
        Assert.Equal(SettingsService.AisleOrderKey, retrieved.Key);
        var sections = retrieved.Value.GetProperty("sections").EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(new[] { "Produce", "Bakery" }, sections);

        var updated = JsonDocument.Parse("""{"sections":["Bakery","Produce","Pantry"]}""").RootElement;
        await _service.UpsertSettingAsync(SettingsService.AisleOrderKey, updated);

        var count = _db.FamilySettings.Count(s => s.Key == SettingsService.AisleOrderKey);
        Assert.Equal(1, count);

        var afterUpdate = await _service.GetSettingAsync(SettingsService.AisleOrderKey);
        Assert.NotNull(afterUpdate);
        var updatedSections = afterUpdate.Value.GetProperty("sections").EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(new[] { "Bakery", "Produce", "Pantry" }, updatedSections);
    }

    [Fact]
    public async Task AisleOrderKey_ControllerPostAndGet_RoundTripsAndUpdatesInPlace()
    {
        using var client = _factory.CreateClient();

        using var postInitial = await System.Net.Http.Json.HttpClientJsonExtensions.PostAsJsonAsync(
            client,
            $"/api/settings/{SettingsService.AisleOrderKey}",
            new { value = new { sections = new[] { "Produce", "Bakery" } } });
        Assert.Equal(System.Net.HttpStatusCode.OK, postInitial.StatusCode);

        using var getInitial = await client.GetAsync($"/api/settings/{SettingsService.AisleOrderKey}");
        Assert.Equal(System.Net.HttpStatusCode.OK, getInitial.StatusCode);
        using var initialDoc = JsonDocument.Parse(await getInitial.Content.ReadAsStringAsync());
        var initialData = initialDoc.RootElement.GetProperty("data");
        Assert.Equal(SettingsService.AisleOrderKey, initialData.GetProperty("key").GetString());
        Assert.Equal(
            new[] { "Produce", "Bakery" },
            initialData.GetProperty("value").GetProperty("sections").EnumerateArray().Select(e => e.GetString()!).ToArray());

        using var postUpdated = await System.Net.Http.Json.HttpClientJsonExtensions.PostAsJsonAsync(
            client,
            $"/api/settings/{SettingsService.AisleOrderKey}",
            new { value = new { sections = new[] { "Bakery", "Produce" } } });
        Assert.Equal(System.Net.HttpStatusCode.OK, postUpdated.StatusCode);

        var count = _db.FamilySettings.Count(s => s.Key == SettingsService.AisleOrderKey);
        Assert.Equal(1, count);

        using var getUpdated = await client.GetAsync($"/api/settings/{SettingsService.AisleOrderKey}");
        Assert.Equal(System.Net.HttpStatusCode.OK, getUpdated.StatusCode);
        using var updatedDoc = JsonDocument.Parse(await getUpdated.Content.ReadAsStringAsync());
        Assert.Equal(
            new[] { "Bakery", "Produce" },
            updatedDoc.RootElement.GetProperty("data").GetProperty("value").GetProperty("sections").EnumerateArray().Select(e => e.GetString()!).ToArray());
    }

    // ── SynthesizeRecipeAsync stub returns a non-null placeholder ─────────────

    [Fact]
    public async Task SynthesizeRecipeAsync_Stub_ReturnsNonNullPlaceholder()
    {
        var result = await _service.SynthesizeRecipeAsync("Our Family Spaghetti");

        Assert.NotNull(result);
        Assert.Contains("Our Family Spaghetti", result.Name);
        Assert.Equal(0, result.Rating);
        Assert.Empty(result.Ingredients!);
    }
}
