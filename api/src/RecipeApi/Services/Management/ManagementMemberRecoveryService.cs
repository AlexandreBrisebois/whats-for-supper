using System.Text.Json;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementMemberRecoveryService(
    RecipeDbContext db,
    DataRootResolver dataRoot,
    IClock clock,
    ILogger logger)
{
    public async Task RestoreFamilyMembersAsync(SeedResult result, CancellationToken ct)
    {
        var membersPath = SyncBundlePublisher.HouseholdStatePath(dataRoot.Root);
        logger.LogInformation("Looking for family members in household state at: {Path}", membersPath);
        try
        {
            using var document = await SyncBundlePublisher.TryReadHouseholdStateAsync(dataRoot.Root, ct);
            if (document is null)
            {
                logger.LogWarning("Household state file not found at {Path}", membersPath);
                return;
            }
            if (!document.Root.TryGetProperty("members", out var membersProp) || membersProp.ValueKind == JsonValueKind.Null)
                return;

            var members = membersProp.Deserialize<List<FamilyMember>>(JsonDefaults.CamelCase) ?? [];
            await RestoreFamilyMembersAsync(members, result, ct);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid members section in household-state.json: {Reason}", ex.Message);
        }
    }

    public async Task RestoreFamilyMembersAsync(List<FamilyMember> members, SeedResult result, CancellationToken ct)
    {
        ManagementSharedHelpers.FillMissingMemberTimestamps(members, clock.UtcNow);
        logger.LogInformation("Found {Count} family members to restore", members.Count);
        foreach (var member in members)
        {
            if (ct.IsCancellationRequested) break;
            var existing = await db.FamilyMembers.FindAsync(new object[] { member.Id }, ct);
            if (existing == null)
            {
                if (string.IsNullOrWhiteSpace(member.BrowseSortMode))
                {
                    member.BrowseSortMode = FamilyService.BrowseSortModeAlphabetical;
                }
                db.FamilyMembers.Add(member);
                result.MembersAdded++;
            }
            else
            {
                existing.Name = member.Name;
                existing.BrowseViewMode = member.BrowseViewMode;
                existing.BrowseSortMode = string.IsNullOrWhiteSpace(member.BrowseSortMode)
                    ? FamilyService.BrowseSortModeAlphabetical
                    : member.BrowseSortMode;
                existing.PreferredLanguage = member.PreferredLanguage;
                existing.UpdatedAt = clock.UtcNow;
                result.MembersUpdated++;
            }
        }
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Family members restore complete - Added: {Added}, Updated: {Updated}", result.MembersAdded, result.MembersUpdated);
    }

    public async Task CreatePlaceholderMembersAsync(HashSet<Guid> missingMemberIds, SeedResult result, CancellationToken ct)
    {
        if (missingMemberIds.Count == 0) return;

        logger.LogInformation("Creating {Count} placeholder family members for referential integrity.", missingMemberIds.Count);
        foreach (var memberId in missingMemberIds)
        {
            db.FamilyMembers.Add(new FamilyMember
            {
                Id = memberId,
                Name = $"Recovered Member {memberId.ToString()[..4]}",
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow
            });
            result.MembersAdded++;
        }
        await db.SaveChangesAsync(ct);
    }
}
