using System.ComponentModel;
using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;
using ModelContextProtocol.Server;
using RecipeApi.Data;
using RecipeApi.Mcp.Models;
using RecipeApi.Models;
using RecipeApi.Services;

namespace RecipeApi.Mcp.Tools;

[McpServerToolType]
public sealed class MealPlanMcpTools(
    RecipeDbContext db,
    IClock clock,
    DeploymentCalendar calendar,
    HistoricalInterestService historicalInterest,
    McpAgentContext agentContext,
    ILogger<MealPlanMcpTools> logger)
{
    public const int MaxWeekSpan = 52;

    [McpServerTool(Name = "get_meal_plans")]
    [Description("Read materialized weekly meal plans across a bounded week-offset range (up to 52 weeks), including portions, hosting flags, non-cooking kinds, dishes, and weekly grocery extras.")]
    public async Task<McpMealPlansResponse> GetMealPlansAsync(
        [Description("Start week offset relative to current week (e.g. -4).")]
        int fromWeekOffset = -4,
        [Description("End week offset relative to current week (e.g. 1).")]
        int toWeekOffset = 1,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();

        if (toWeekOffset < fromWeekOffset)
            throw new McpProtocolException("toWeekOffset must be greater than or equal to fromWeekOffset.", McpErrorCode.InvalidParams);

        var weekCount = toWeekOffset - fromWeekOffset + 1;
        if (weekCount > MaxWeekSpan)
            throw new McpProtocolException($"Requested week range ({weekCount} weeks) exceeds maximum allowed span of {MaxWeekSpan} weeks.", McpErrorCode.InvalidParams);

        var context = calendar.Capture(clock.UtcNow);
        var startMonday = context.WeekStart(fromWeekOffset);
        var endSunday = context.WeekStart(toWeekOffset).AddDays(6);

        var usual = await SupperServingsService.ReadUsualAsync(db, ct);

        var weeklyPlans = await db.WeeklyPlans.AsNoTracking()
            .Where(p => p.WeekStartDate >= startMonday && p.WeekStartDate <= endSunday)
            .ToDictionaryAsync(p => p.WeekStartDate, ct);

        var events = await db.CalendarEvents.AsNoTracking()
            .Include(e => e.Dishes)
            .Where(e => e.MealSlot == 0 && e.Date >= startMonday && e.Date <= endSunday)
            .ToDictionaryAsync(e => e.Date, ct);

        var servings = await db.SupperServings.AsNoTracking()
            .Where(s => s.Date >= startMonday && s.Date <= endSunday)
            .ToDictionaryAsync(s => s.Date, ct);

        var hostingDates = (await db.HostingOccasions.AsNoTracking()
            .Where(h => h.SupperDate >= startMonday && h.SupperDate <= endSunday && h.Status != "cancelled")
            .Select(h => h.SupperDate)
            .Distinct()
            .ToListAsync(ct)).ToHashSet();

        var extras = await db.GroceryExtraOccurrences.AsNoTracking()
            .Where(x => x.RemovedAt == null && x.WeekStartDate >= startMonday && x.WeekStartDate <= endSunday)
            .OrderBy(x => x.WeekStartDate)
            .ThenBy(x => x.GrocerySection)
            .ThenBy(x => x.Name)
            .ToListAsync(ct);

        var extrasByWeek = extras
            .GroupBy(x => x.WeekStartDate)
            .ToDictionary(g => g.Key, g => g.Select(x => new McpGroceryExtraEntry(x.Name, x.GrocerySection, x.Checked)).ToList());

        var weeks = new List<McpMealPlanWeekEntry>(weekCount);
        for (var offset = fromWeekOffset; offset <= toWeekOffset; offset++)
        {
            var monday = context.WeekStart(offset);
            var status = weeklyPlans.TryGetValue(monday, out var plan)
                ? plan.Status.ToString()
                : WeeklyPlanStatus.Draft.ToString();

            var days = new List<McpMealPlanDayEntry>(7);
            for (var d = 0; d < 7; d++)
            {
                var date = monday.AddDays(d);
                events.TryGetValue(date, out var evt);
                servings.TryGetValue(date, out var serving);

                var effectiveServings = evt?.PreparedServings
                    ?? serving?.OverrideServings
                    ?? serving?.InheritedServings
                    ?? usual.Count;

                var dishes = evt is null
                    ? []
                    : SupperDishes.Order(evt.Dishes)
                        .Select(dish => new McpSupperDishEntry(dish.RecipeId, dish.Role, dish.Position))
                        .ToList();

                days.Add(new McpMealPlanDayEntry(
                    date.ToString("yyyy-MM-dd"),
                    (evt?.Status ?? CalendarEventStatus.Planned).ToString(),
                    effectiveServings,
                    hostingDates.Contains(date),
                    evt?.NonCookingKind,
                    evt?.NonCookingLabel,
                    dishes));
            }

            var weekExtras = extrasByWeek.TryGetValue(monday, out var list) ? list : [];
            weeks.Add(new McpMealPlanWeekEntry(
                offset,
                monday.ToString("yyyy-MM-dd"),
                status,
                weekExtras,
                days));
        }

        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (WeekCount={WeekCount})",
            "get_meal_plans",
            agentId,
            sw.ElapsedMilliseconds,
            weeks.Count);

        return new McpMealPlansResponse(context.Today.ToString("yyyy-MM-dd"), usual.Count, weeks);
    }

    [McpServerTool(Name = "get_historical_interest")]
    [Description("Read qualifying weekly household interest counts (H) and member-anonymous current-round matched recipe IDs. Never exposes member identities or individual votes.")]
    public async Task<McpHistoricalInterestResponse> GetHistoricalInterestAsync(CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();

        var snapshot = await historicalInterest.CaptureAsync(ct);
        var familySize = await db.FamilyMembers.AsNoTracking().CountAsync(ct);
        var requiredLikes = FamilyMatchRule.RequiredLikes(familySize);
        var matchedIds = await db.RecipeMatches.AsNoTracking()
            .Where(m => m.LikeCount >= requiredLikes)
            .OrderBy(m => m.RecipeId)
            .Select(m => m.RecipeId)
            .ToListAsync(ct);

        var counts = snapshot.Counts.ToDictionary(kvp => kvp.Key.ToString(), kvp => kvp.Value, StringComparer.Ordinal);

        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (HistoryCount={HistoryCount}, MatchedCount={MatchedCount})",
            "get_historical_interest",
            agentId,
            sw.ElapsedMilliseconds,
            counts.Count,
            matchedIds.Count);

        return new McpHistoricalInterestResponse(snapshot.Weeks, snapshot.Generation, counts, matchedIds);
    }
}
