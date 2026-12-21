using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services;

[method: ActivatorUtilitiesConstructor]
public sealed class BootstrapService(
    FamilyService familyService,
    FeatureFlagService featureFlagService,
    FeatureFlagRegistry featureFlagRegistry,
    DemoModeOptions demoMode,
    ScheduleReadService scheduleRead,
    VotingSession votingSession,
    CaptureFailureService captureFailureService,
    GoToService goToService,
    IAiCapabilityService aiCapability)
{
    public BootstrapService(
        FamilyService familyService,
        FeatureFlagService featureFlagService,
        FeatureFlagRegistry featureFlagRegistry,
        DemoModeOptions demoMode,
        ScheduleReadService scheduleRead,
        VotingSession votingSession,
        CaptureFailureService captureFailureService,
        GoToService goToService)
        : this(
            familyService,
            featureFlagService,
            featureFlagRegistry,
            demoMode,
            scheduleRead,
            votingSession,
            captureFailureService,
            goToService,
            ActiveAiCapabilityService.Instance)
    {
    }
    public async Task<BootstrapDto> GetBootstrapAsync(
        Guid? familyMemberId,
        CancellationToken cancellationToken = default)
    {
        var members = await familyService.GetAllFamilyMembers();
        var memberDtos = members.Select(ToFamilyMemberDto).ToList();

        Guid? currentMemberId = familyMemberId is { } requestedId
            && members.Any(m => m.Id == requestedId)
            ? requestedId
            : null;

        var featureFlags = currentMemberId is { } boundMemberId
            ? await featureFlagService.GetSnapshotAsync(boundMemberId, cancellationToken)
            : ResolveUnboundFeatureFlags();

        var currentWeek = await scheduleRead.GetScheduleAsync(0);
        var voting = await votingSession.ReadAsync(cancellationToken);
        var captureActivity = await captureFailureService.GetActivityAsync(cancellationToken);

        var activeGoto = currentMemberId is not null && ShouldLoadActiveGoto(currentWeek)
            ? await goToService.GetActiveGoToAsync()
            : null;

        return new BootstrapDto
        {
            CurrentMemberId = currentMemberId,
            FamilyMembers = memberDtos,
            FeatureFlags = featureFlags,
            DemoMode = demoMode.Enabled,
            AiStatus = AiCapabilityService.ToApiStatus(aiCapability.Status),
            AiPausedReason = AiCapabilityService.ToApiPausedReason(aiCapability.PausedReason),
            CurrentWeek = currentWeek,
            VotingSession = voting,
            CaptureActivity = captureActivity,
            ActiveGoto = activeGoto,
        };
    }

    private IReadOnlyList<FeatureFlagDto> ResolveUnboundFeatureFlags() =>
        featureFlagRegistry.All.Select(definition =>
            definition.Mode == FeatureFlagMode.OptIn
                ? new FeatureFlagDto(
                    definition.Key,
                    FeatureFlagService.Resolve(definition.Mode, null),
                    "opt-in",
                    false,
                    definition.DisplayName,
                    definition.Description)
                : new FeatureFlagDto(
                    definition.Key,
                    FeatureFlagService.Resolve(definition.Mode, null),
                    definition.Mode == FeatureFlagMode.On ? "on" : "off"))
        .ToList();

    private static bool ShouldLoadActiveGoto(ScheduleDays currentWeek)
    {
        var todayText = currentWeek.Calendar.Today.ToString("yyyy-MM-dd");
        var today = currentWeek.Days.FirstOrDefault(d => d.Date == todayText);
        if (today is null || today.Status == (int)CalendarEventStatus.Cooked)
            return false;

        return today.Plan switch
        {
            MysteryPlan => true,
            EmptyPlan => today.OccurrenceId is null,
            _ => false,
        };
    }

    private static FamilyMemberDto ToFamilyMemberDto(FamilyMember member) => new()
    {
        Id = member.Id,
        Name = member.Name,
        BrowseViewMode = member.BrowseViewMode,
        BrowseSortMode = member.BrowseSortMode,
        PreferredLanguage = member.PreferredLanguage,
        CookingViewMode = member.CookingViewMode,
        ContrastMode = member.ContrastMode,
        CreatedAt = member.CreatedAt,
        UpdatedAt = member.UpdatedAt,
    };
}
