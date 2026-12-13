using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal sealed class HostingDocument
{
    public int SchemaVersion { get; set; } = 1;
    public string Title { get; set; } = "";
    public List<HostingShortlistDocumentItem> Shortlist { get; set; } = [];
    public List<HostingParticipantDocumentItem> Participants { get; set; } = [];
    public Dictionary<Guid, Dictionary<Guid, string>> Votes { get; set; } = [];
}

internal sealed class HostingShortlistDocumentItem
{
    public Guid RecipeId { get; set; }
    public DateTimeOffset AddedAt { get; set; }
    public bool AddedAfterChosen { get; set; }
}

internal sealed class HostingParticipantDocumentItem
{
    public Guid Id { get; set; }
    public string Kind { get; set; } = "guest";
    public Guid? FamilyMemberId { get; set; }
    public string Name { get; set; } = "";
    public bool Included { get; set; } = true;
    public Guid? AddedBy { get; set; }
    public bool Active { get; set; } = true;
    public int TokenVersion { get; set; } = 1;
    public DateTimeOffset? FirstOpenedAt { get; set; }
    public DateOnly? IssuedForDate { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public string? DietaryRestrictions { get; set; }
    public DateTimeOffset? DietaryRestrictionsUpdatedAt { get; set; }
}

internal static class HostingProjection
{
    internal static readonly JsonSerializerOptions DocumentJsonOptions = new(JsonSerializerDefaults.Web);

    public static HostingDocument ParseDocument(string json) =>
        JsonSerializer.Deserialize<HostingDocument>(json, DocumentJsonOptions) ?? new HostingDocument();

    public static string SerializeDocument(HostingDocument doc) =>
        JsonSerializer.Serialize(doc, DocumentJsonOptions);

    public static string DisplayTitle(string? title) =>
        string.IsNullOrWhiteSpace(title) ? "We're hosting" : title.Trim();

    public static bool IsLiveIncludedParticipant(HostingParticipantDocumentItem p, IReadOnlyDictionary<Guid, FamilyMember> liveMembers)
    {
        if (!p.Active || !p.Included) return false;
        if (string.Equals(p.Kind, "household", StringComparison.Ordinal))
            return p.FamilyMemberId is { } mid && liveMembers.ContainsKey(mid);
        return true;
    }

    public static bool IsParticipantVoted(
        HostingParticipantDocumentItem p,
        HostingDocument doc,
        IReadOnlyCollection<Guid> liveShortlistIds)
    {
        if (liveShortlistIds.Count == 0) return false;
        if (!doc.Votes.TryGetValue(p.Id, out var votes)) return false;
        return liveShortlistIds.All(rid => votes.ContainsKey(rid));
    }

    public static string ParticipantStatus(
        HostingParticipantDocumentItem p,
        HostingDocument doc,
        IReadOnlyCollection<Guid> liveShortlistIds)
    {
        if (IsParticipantVoted(p, doc, liveShortlistIds)) return "voted";
        if (p.FirstOpenedAt is not null) return "opened";
        return "notYet";
    }

    public static string ResolveParticipantName(
        HostingParticipantDocumentItem p,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers)
    {
        if (string.Equals(p.Kind, "household", StringComparison.Ordinal)
            && p.FamilyMemberId is { } mid
            && liveMembers.TryGetValue(mid, out var member))
        {
            return member.Name;
        }
        return p.Name;
    }

    /// <summary>The shortlisted recipes that still exist, without reading the rest of the library.</summary>
    public static async Task<HashSet<Guid>> LiveRecipeIdsAsync(
        RecipeDbContext db,
        IEnumerable<HostingOccasion> occasions,
        CancellationToken ct = default)
    {
        var ids = occasions.SelectMany(occasion => ParseDocument(occasion.Document).Shortlist).Select(item => item.RecipeId).Distinct().ToArray();
        return ids.Length == 0
            ? []
            : await db.Recipes.AsNoTracking().Where(recipe => ids.Contains(recipe.Id)).Select(recipe => recipe.Id).ToHashSetAsync(ct);
    }

    public static HostingPlanDto ToPlanDto(
        HostingOccasion occasion,
        CalendarEvent? entry,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        IReadOnlySet<Guid> liveRecipeIds)
    {
        var doc = ParseDocument(occasion.Document);
        var liveShortlist = doc.Shortlist
            .Where(s => liveRecipeIds.Contains(s.RecipeId))
            .ToList();
        var liveShortlistIds = liveShortlist.Select(s => s.RecipeId).ToList();
        var votingShortlistIds = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal)
            ? liveShortlist.Where(s => !s.AddedAfterChosen).Select(s => s.RecipeId).ToList()
            : liveShortlistIds;
        var activeIncluded = doc.Participants
            .Where(p => IsLiveIncludedParticipant(p, liveMembers))
            .ToList();

        var voterCount = activeIncluded.Count;
        var votedCount = votingShortlistIds.Count == 0
            ? 0
            : activeIncluded.Count(p => IsParticipantVoted(p, doc, votingShortlistIds));
        var headcount = Math.Max(1, voterCount);
        var canShare = liveShortlistIds.Count >= 2;
        var title = DisplayTitle(doc.Title);

        IReadOnlyList<SupperDishDto>? dishes = null;
        if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal) && entry is not null)
        {
            dishes = SupperDishes.Order(entry.Dishes)
                .Where(d => d.Recipe is not null)
                .Select(d => new SupperDishDto(
                    d.Role,
                    SupperPlan.ToRecipeDto(d.Recipe!, null),
                    d.PreparedOn is { } on && d.PreparedAtUtc is { } at ? new DishPreparationDto(on, at) : null))
                .ToList();
        }

        return new HostingPlanDto(
            occasion.Id,
            title,
            occasion.Status,
            canShare,
            votedCount,
            voterCount,
            headcount,
            dishes);
    }
}
