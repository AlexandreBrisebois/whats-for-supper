using System.Linq.Expressions;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record RankedAgentBoost(
    Guid RecipeId,
    int BestPriority,
    int BoostingAgentCount,
    DateTimeOffset EarliestCreatedAt);

public sealed record AgentSuggestionWriteItem(
    Guid RecipeId,
    AgentSuggestionIntent Intent,
    int? Priority,
    int? TtlSeconds);

public sealed record AgentSuggestionReadItem(
    Guid RecipeId,
    string Intent,
    int? Priority,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    DateTimeOffset ExpiresAt);

public sealed record AgentSuggestionSnapshot(
    string Fingerprint,
    IReadOnlyList<RankedAgentBoost> OrderedBoosts,
    IReadOnlyDictionary<Guid, int> BoostRankIndex,
    IReadOnlySet<Guid> CooldownLiftedIds,
    IReadOnlySet<Guid> HiddenFromDiscoveryIds)
{
    public static AgentSuggestionSnapshot Empty { get; } = new(
        "empty",
        [],
        new Dictionary<Guid, int>(),
        new HashSet<Guid>(),
        new HashSet<Guid>());

    public Expression<Func<T, int>> BoostOrderKey<T>(IReadOnlySet<Guid>? excludedIds = null)
    {
        var item = Expression.Parameter(typeof(T), "recipe");
        var idProperty = Expression.Property(item, "Id");
        Expression rank = Expression.Constant(int.MaxValue);

        for (var i = OrderedBoosts.Count - 1; i >= 0; i--)
        {
            var boost = OrderedBoosts[i];
            if (excludedIds is not null && excludedIds.Contains(boost.RecipeId))
                continue;

            var equals = Expression.Equal(idProperty, Expression.Constant(boost.RecipeId));
            rank = Expression.Condition(equals, Expression.Constant(i), rank);
        }

        return Expression.Lambda<Func<T, int>>(rank, item);
    }
}

public sealed class AgentSuggestionService(
    RecipeDbContext db,
    IClock clock,
    IScheduleEventPublisher publisher,
    ILogger<AgentSuggestionService> logger)
{
    public const int MaxBatchSize = 100;
    public const int DefaultTtlSeconds = 7 * 24 * 60 * 60;

    public async Task<AgentSuggestionSnapshot> CaptureSnapshotAsync(CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        var active = await db.AgentSuggestions.AsNoTracking()
            .Where(s => s.ExpiresAt > now)
            .Join(
                db.Recipes.AsNoTracking().Where(r => r.DeletedAt == null && r.IsReady),
                s => s.RecipeId,
                r => r.Id,
                (s, r) => new
                {
                    Suggestion = s,
                    r.RotationHumanOff,
                    r.SupperSuitable,
                    r.MealTypes
                })
            .ToListAsync(ct);

        if (active.Count == 0)
            return AgentSuggestionSnapshot.Empty;

        var boosts = new List<RankedAgentBoost>();
        var cooldownLifted = new HashSet<Guid>();
        var hiddenFromDiscovery = new HashSet<Guid>();
        var fingerprintBuilder = new StringBuilder();

        foreach (var group in active.GroupBy(x => x.Suggestion.RecipeId).OrderBy(g => g.Key))
        {
            var recipeSample = group.First();
            var suitable = recipeSample.SupperSuitable ??
                (recipeSample.MealTypes?.Contains("Supper") == true);
            var canLift = !recipeSample.RotationHumanOff && suitable;

            var boostRows = group.Where(x => x.Suggestion.Intent == AgentSuggestionIntent.Boost).ToList();
            var hasShow = group.Any(x => x.Suggestion.Intent == AgentSuggestionIntent.Show);
            var hasHide = group.Any(x => x.Suggestion.Intent == AgentSuggestionIntent.Hide);

            if (canLift && boostRows.Count > 0)
            {
                var bestPriority = boostRows.Min(x => x.Suggestion.Priority ?? int.MaxValue);
                var agentCount = boostRows.Select(x => x.Suggestion.AgentId).Distinct(StringComparer.Ordinal).Count();
                var earliestCreatedAt = boostRows.Min(x => x.Suggestion.CreatedAt);
                boosts.Add(new RankedAgentBoost(group.Key, bestPriority, agentCount, earliestCreatedAt));
                cooldownLifted.Add(group.Key);
            }
            else if (canLift && hasShow)
            {
                cooldownLifted.Add(group.Key);
            }
            else if (hasHide)
            {
                hiddenFromDiscovery.Add(group.Key);
            }

            foreach (var row in group.OrderBy(x => x.Suggestion.AgentId, StringComparer.Ordinal))
            {
                var s = row.Suggestion;
                fingerprintBuilder
                    .Append(s.AgentId).Append(':')
                    .Append(s.RecipeId).Append(':')
                    .Append((short)s.Intent).Append(':')
                    .Append(s.Priority).Append(':')
                    .Append(s.CreatedAt.UtcTicks).Append(';');
            }
        }

        var orderedBoosts = boosts
            .OrderBy(b => b.BestPriority)
            .ThenByDescending(b => b.BoostingAgentCount)
            .ThenBy(b => b.EarliestCreatedAt)
            .ThenBy(b => b.RecipeId)
            .ToList();

        var boostRankIndex = new Dictionary<Guid, int>(orderedBoosts.Count);
        for (var i = 0; i < orderedBoosts.Count; i++)
            boostRankIndex[orderedBoosts[i].RecipeId] = i;

        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(fingerprintBuilder.ToString())));
        return new AgentSuggestionSnapshot(fingerprint, orderedBoosts, boostRankIndex, cooldownLifted, hiddenFromDiscovery);
    }

    public async Task<IReadOnlyList<AgentSuggestionReadItem>> ListForAgentAsync(string agentId, CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        var rows = await db.AgentSuggestions.AsNoTracking()
            .Where(s => s.AgentId == agentId && s.ExpiresAt > now)
            .OrderBy(s => s.Intent)
            .ThenBy(s => s.Priority ?? int.MaxValue)
            .ThenBy(s => s.CreatedAt)
            .ThenBy(s => s.RecipeId)
            .ToListAsync(ct);

        return rows.Select(ToReadItem).ToList();
    }

    public async Task<IReadOnlyList<AgentSuggestionReadItem>> SetForAgentAsync(
        string agentId,
        IReadOnlyList<AgentSuggestionWriteItem> items,
        CancellationToken ct = default)
    {
        if (items.Count is < 1 or > MaxBatchSize)
            throw new ArgumentException($"items must contain between 1 and {MaxBatchSize} directives.");

        var dedupedIds = new HashSet<Guid>();
        foreach (var item in items)
        {
            if (item.RecipeId == Guid.Empty)
                throw new ArgumentException("recipeId must be a non-empty UUID.");
            if (!dedupedIds.Add(item.RecipeId))
                throw new ArgumentException($"Duplicate recipeId {item.RecipeId} in batch.");
            if (item.Intent == AgentSuggestionIntent.Boost)
            {
                if (!item.Priority.HasValue)
                    throw new ArgumentException($"priority is required when intent is 'boost' (recipeId {item.RecipeId}).");
            }
            else if (item.Priority.HasValue)
            {
                throw new ArgumentException($"priority must be omitted when intent is '{FormatIntent(item.Intent)}' (recipeId {item.RecipeId}).");
            }
            if (item.TtlSeconds.HasValue && item.TtlSeconds.Value <= 0)
                throw new ArgumentException($"ttlSeconds must be positive (recipeId {item.RecipeId}).");
        }

        var now = clock.UtcNow;
        var recipeIds = dedupedIds.ToArray();

        await using var transaction = await db.Database.BeginTransactionAsync(ct);

        await db.AgentSuggestions
            .Where(s => s.ExpiresAt <= now)
            .ExecuteDeleteAsync(ct);

        var recipes = await db.Recipes.AsNoTracking()
            .Where(r => recipeIds.Contains(r.Id) && r.DeletedAt == null && r.IsReady)
            .ToDictionaryAsync(r => r.Id, ct);

        foreach (var item in items)
        {
            if (!recipes.TryGetValue(item.RecipeId, out var recipe))
                throw new ArgumentException($"Recipe {item.RecipeId} does not exist, is not ready, or is deleted.");

            if (item.Intent is AgentSuggestionIntent.Boost or AgentSuggestionIntent.Show)
            {
                if (recipe.RotationHumanOff)
                    throw new ArgumentException($"Cannot apply '{FormatIntent(item.Intent)}' to recipe {item.RecipeId} because RotationHumanOff is set.");
                if (!RecipeRotation.Suitable(recipe))
                    throw new ArgumentException($"Cannot apply '{FormatIntent(item.Intent)}' to recipe {item.RecipeId} because it is not suitable for supper.");
            }
        }

        var existingRows = await db.AgentSuggestions
            .Where(s => s.AgentId == agentId && recipeIds.Contains(s.RecipeId))
            .ToDictionaryAsync(s => s.RecipeId, ct);

        var saved = new List<AgentSuggestion>(items.Count);
        foreach (var item in items)
        {
            var ttl = item.TtlSeconds ?? DefaultTtlSeconds;
            var expiresAt = now.AddSeconds(ttl);
            var priority = item.Intent == AgentSuggestionIntent.Boost ? item.Priority : null;

            if (existingRows.TryGetValue(item.RecipeId, out var existing))
            {
                existing.Intent = item.Intent;
                existing.Priority = priority;
                existing.UpdatedAt = now;
                existing.ExpiresAt = expiresAt;
                saved.Add(existing);
            }
            else
            {
                var row = new AgentSuggestion
                {
                    AgentId = agentId,
                    RecipeId = item.RecipeId,
                    Intent = item.Intent,
                    Priority = priority,
                    CreatedAt = now,
                    UpdatedAt = now,
                    ExpiresAt = expiresAt
                };
                db.AgentSuggestions.Add(row);
                saved.Add(row);
            }
        }

        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);

        await PublishInvalidatedSafelyAsync(agentId);

        return saved.Select(ToReadItem).ToList();
    }

    public async Task<int> RemoveForAgentAsync(string agentId, IReadOnlyList<Guid>? recipeIds, CancellationToken ct = default)
    {
        int deleted;
        if (recipeIds is { Count: > 0 })
        {
            var targets = recipeIds.Distinct().ToArray();
            deleted = await db.AgentSuggestions
                .Where(s => s.AgentId == agentId && targets.Contains(s.RecipeId))
                .ExecuteDeleteAsync(ct);
        }
        else
        {
            deleted = await db.AgentSuggestions
                .Where(s => s.AgentId == agentId)
                .ExecuteDeleteAsync(ct);
        }

        if (deleted > 0)
            await PublishInvalidatedSafelyAsync(agentId);

        return deleted;
    }

    public async Task<int> ClearActiveHidesForRecipeAsync(Guid recipeId, CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        return await db.AgentSuggestions
            .Where(s => s.RecipeId == recipeId && s.Intent == AgentSuggestionIntent.Hide && s.ExpiresAt > now)
            .ExecuteDeleteAsync(ct);
    }

    private async Task PublishInvalidatedSafelyAsync(string agentId)
    {
        try
        {
            await publisher.PublishAllSuggestionsInvalidatedAsync();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed to publish suggestions_invalidated after agent mutation for {AgentId}", agentId);
        }
    }

    public static string FormatIntent(AgentSuggestionIntent intent) => intent switch
    {
        AgentSuggestionIntent.Boost => "boost",
        AgentSuggestionIntent.Show => "show",
        AgentSuggestionIntent.Hide => "hide",
        _ => throw new ArgumentOutOfRangeException(nameof(intent), intent, "Unknown suggestion intent.")
    };

    public static AgentSuggestionIntent ParseIntent(string raw) => raw.Trim().ToLowerInvariant() switch
    {
        "boost" => AgentSuggestionIntent.Boost,
        "show" => AgentSuggestionIntent.Show,
        "hide" => AgentSuggestionIntent.Hide,
        _ => throw new ArgumentException($"Unsupported intent '{raw}'. Expected 'boost', 'show', or 'hide'.")
    };

    private static AgentSuggestionReadItem ToReadItem(AgentSuggestion row) => new(
        row.RecipeId,
        FormatIntent(row.Intent),
        row.Priority,
        row.CreatedAt,
        row.UpdatedAt,
        row.ExpiresAt);
}
