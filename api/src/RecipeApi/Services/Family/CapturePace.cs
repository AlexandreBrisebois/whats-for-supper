using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;

namespace RecipeApi.Services;

public static class CapturePace
{
    public const string Fast = "fast";
    public const string Economy = "economy";
    public const string ExecutionTierParameter = "executionTier";

    public static bool IsValid(string? pace) => pace is Fast or Economy;

    public static async Task<string> ReadHouseholdAsync(RecipeDbContext db, CancellationToken ct = default)
    {
        var setting = await db.FamilySettings.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Key == SettingsService.CapturePaceKey, ct);
        return setting?.Value is { ValueKind: JsonValueKind.Object } value
            && value.TryGetProperty("pace", out var pace)
            && pace.ValueKind == JsonValueKind.String
            && pace.GetString() == Fast
                ? Fast
                : Economy;
    }

    public static async Task<string> ResolveExecutionTierAsync(RecipeDbContext db, string? requested, CancellationToken ct = default) =>
        requested ?? await ReadHouseholdAsync(db, ct);
}
