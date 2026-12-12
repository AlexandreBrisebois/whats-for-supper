using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Hosting;

namespace RecipeApi.Services;

public sealed class HostingService
{
    private readonly HostingOccasionService _occasions;
    private readonly HostingParticipantService _participants;
    private readonly HostingVotingService _voting;
    private readonly HostingGuestAccessService _guestAccess;

    public HostingService(
        RecipeDbContext db,
        HostingWriteCoordinator coordinator,
        IClock clock,
        DeploymentCalendar calendar,
        IConfiguration configuration,
        IScheduleEventPublisher publisher,
        ScheduleReadService scheduleRead,
        SupperProjectionInvalidation projectionInvalidation,
        ILogger<HostingService> logger,
        GroceryRecomputeService? groceryRecomputeService = null)
    {
        var context = new HostingSharedContext(
            db,
            coordinator,
            clock,
            calendar,
            configuration,
            projectionInvalidation,
            new HostingCommitNotifier(clock, calendar, publisher, scheduleRead, logger, groceryRecomputeService));
        _occasions = new HostingOccasionService(context);
        _participants = new HostingParticipantService(context);
        _voting = new HostingVotingService(context);
        _guestAccess = new HostingGuestAccessService(context);
    }

    public Task<HostingSetupDefaultsDto> GetSetupDefaultsAsync(CancellationToken ct = default) =>
        _occasions.GetSetupDefaultsAsync(ct);

    public Task<HostingPastGuestsDto> GetPastGuestsAsync(
        string? q,
        Guid? excludeOccasionId,
        CancellationToken ct = default) =>
        _participants.GetPastGuestsAsync(q, excludeOccasionId, ct);

    public Task<(HostingOverviewDto Overview, bool Replay)> CreateOccasionAsync(
        CreateHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        DateOnly? referenceWeekStartDate = null,
        CancellationToken ct = default) =>
        _occasions.CreateOccasionAsync(dto, activeFamilyMemberId, excludeConnectionId, referenceWeekStartDate, ct);

    public Task<HostingOverviewDto> PatchOccasionAsync(
        Guid id,
        PatchHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _occasions.PatchOccasionAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> AddParticipantAsync(
        Guid id,
        AddHostingParticipantDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _participants.AddParticipantAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> RemoveParticipantAsync(
        Guid id,
        Guid participantId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _participants.RemoveParticipantAsync(id, participantId, mutationId, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> RemoveCandidateAsync(
        Guid id,
        Guid recipeId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _voting.RemoveCandidateAsync(id, recipeId, mutationId, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> UpdateParticipantDietaryRestrictionsAsync(
        Guid id,
        Guid participantId,
        UpdateHostingDietaryRestrictionsDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _participants.UpdateParticipantDietaryRestrictionsAsync(
            id,
            participantId,
            dto,
            activeFamilyMemberId,
            excludeConnectionId,
            ct);

    public Task<HostingOverviewDto> GetOverviewAsync(
        Guid id,
        Guid? activeFamilyMemberId,
        CancellationToken ct = default) =>
        _occasions.GetOverviewAsync(id, activeFamilyMemberId, ct);

    public Task<HostingParticipantVotesDto> GetParticipantVotesAsync(
        Guid id,
        Guid participantId,
        CancellationToken ct = default) =>
        _voting.GetParticipantVotesAsync(id, participantId, ct);

    public Task<HostingOverviewDto> CastHouseholdVoteAsync(
        Guid id,
        CastHostingHouseholdVoteDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _voting.CastHouseholdVoteAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> ChooseWinnerAsync(
        Guid id,
        ChooseHostingWinnerDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _voting.ChooseWinnerAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> ChangeDishAsync(
        Guid id,
        ChangeHostingDishDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _voting.ChangeDishAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<MoveHostingDateResultDto> MoveDateAsync(
        Guid id,
        MoveHostingDateDto dto,
        DateOnly? referenceWeekStartDate,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _occasions.MoveDateAsync(id, dto, referenceWeekStartDate, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> CancelOccasionAsync(
        Guid id,
        CancelHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _occasions.CancelOccasionAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingOverviewDto> AddCandidateAsync(
        Guid id,
        AddHostingCandidateDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _voting.AddCandidateAsync(id, dto, activeFamilyMemberId, excludeConnectionId, ct);

    public Task<HostingParticipantLinkDto> IssueParticipantLinkAsync(
        Guid id,
        Guid participantId,
        IssueHostingLinkDto dto,
        string? excludeConnectionId = null,
        CancellationToken ct = default) =>
        _guestAccess.IssueParticipantLinkAsync(id, participantId, dto, excludeConnectionId, ct);

    public Task<HostingGuestViewDto> GetGuestViewAsync(string token, CancellationToken ct = default) =>
        _guestAccess.GetGuestViewAsync(token, ct);

    public Task<HostingGuestVoteResultDto> CastGuestVoteAsync(
        string token,
        Guid recipeId,
        HostingGuestVoteDto dto,
        string? grantHeader = null,
        CancellationToken ct = default) =>
        _guestAccess.CastGuestVoteAsync(token, recipeId, dto, grantHeader, ct);

    public Task<HostingGuestDietaryResultDto> UpdateGuestDietaryRestrictionsAsync(
        string token,
        UpdateHostingDietaryRestrictionsDto dto,
        string? grantHeader = null,
        CancellationToken ct = default) =>
        _guestAccess.UpdateGuestDietaryRestrictionsAsync(token, dto, grantHeader, ct);

    public Task<HostingHandoffGrantDto> IssueHandoffGrantAsync(
        string token,
        HostingHandoffRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default) =>
        _guestAccess.IssueHandoffGrantAsync(token, dto, grantHeader, ct);

    public Task<HostingHandoffGrantDto> CreatePlusOneAsync(
        string token,
        HostingPlusOneRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default) =>
        _guestAccess.CreatePlusOneAsync(token, dto, grantHeader, ct);
}
