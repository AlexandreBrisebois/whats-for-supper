using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Hosting;
using RecipeApi.Services;
using RecipeApi.Infrastructure.Errors;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/hosting")]
[HostingExceptionFilter]
public sealed class HostingController(HostingOccasionService occasions,
    HostingParticipantService participants,
    HostingVotingService voting,
    HostingGuestAccessService guestAccess) : ControllerBase
{
    [ProducesResponseType(typeof(HostingSetupDefaultsDto), StatusCodes.Status200OK)]
    [HttpGet("setup-defaults")]
    public async Task<IActionResult> GetSetupDefaults(CancellationToken ct)
    {
        return Ok(await occasions.GetSetupDefaultsAsync(ct));
    }

    [ProducesResponseType(typeof(HostingPastGuestsDto), StatusCodes.Status200OK)]
    [HttpGet("past-guests")]
    public async Task<IActionResult> GetPastGuests([FromQuery] string? q, [FromQuery] Guid? excludeOccasionId, CancellationToken ct)
    {
        return Ok(await participants.GetPastGuestsAsync(q, excludeOccasionId, ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost]
    public async Task<IActionResult> CreateOccasion(
        [FromBody] CreateHostingOccasionDto dto,
        [FromQuery] string? referenceWeekStartDate,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        if (!DeploymentCalendar.TryParseReference(
            referenceWeekStartDate ?? (Request.Query.ContainsKey("referenceWeekStartDate") ? "" : null),
            out var reference))
        {
            return ErrorResponse(StatusCodes.Status400BadRequest, "INVALID_REFERENCE_DATE", "referenceWeekStartDate must be a yyyy-MM-dd Monday.");
        }

        var (overview, _) = await occasions.CreateOccasionAsync(dto, familyMemberId, GetConnectionId(), reference, ct);
        return CreatedAtAction(nameof(GetOverview), new { id = overview.Id }, overview);
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> GetOverview(
        Guid id,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await occasions.GetOverviewAsync(id, familyMemberId, ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPatch("{id:guid}")]
    public async Task<IActionResult> PatchOccasion(
        Guid id,
        [FromBody] PatchHostingOccasionDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await occasions.PatchOccasionAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/candidates")]
    public async Task<IActionResult> AddCandidate(
        Guid id,
        [FromBody] AddHostingCandidateDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await voting.AddCandidateAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpDelete("{id:guid}/candidates/{recipeId:guid}")]
    public async Task<IActionResult> RemoveCandidate(
        Guid id,
        Guid recipeId,
        [FromHeader(Name = "X-Mutation-Id")] Guid? mutationId,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await voting.RemoveCandidateAsync(id, recipeId, mutationId, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/participants")]
    public async Task<IActionResult> AddParticipant(
        Guid id,
        [FromBody] AddHostingParticipantDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await participants.AddParticipantAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpDelete("{id:guid}/participants/{pid:guid}")]
    public async Task<IActionResult> RemoveParticipant(
        Guid id,
        Guid pid,
        [FromHeader(Name = "X-Mutation-Id")] Guid? mutationId,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await participants.RemoveParticipantAsync(id, pid, mutationId, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPut("{id:guid}/participants/{pid:guid}/dietary-restrictions")]
    public async Task<IActionResult> UpdateParticipantDietaryRestrictions(
        Guid id,
        Guid pid,
        [FromBody] UpdateHostingDietaryRestrictionsDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await participants.UpdateParticipantDietaryRestrictionsAsync(id, pid, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingParticipantVotesDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [HttpGet("{id:guid}/votes")]
    public async Task<IActionResult> GetParticipantVotes(
        Guid id,
        [FromQuery] Guid? participantId,
        CancellationToken ct)
    {
        if (participantId is null || participantId == Guid.Empty)
            return ErrorResponse(StatusCodes.Status400BadRequest, "INVALID_PARTICIPANT", "participantId is required.");

        return Ok(await voting.GetParticipantVotesAsync(id, participantId.Value, ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/votes")]
    public async Task<IActionResult> CastHouseholdVote(
        Guid id,
        [FromBody] CastHostingHouseholdVoteDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await voting.CastHouseholdVoteAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/choose")]
    public async Task<IActionResult> ChooseWinner(
        Guid id,
        [FromBody] ChooseHostingWinnerDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await voting.ChooseWinnerAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPut("{id:guid}/dish")]
    public async Task<IActionResult> ChangeDish(
        Guid id,
        [FromBody] ChangeHostingDishDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await voting.ChangeDishAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(MoveHostingDateResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/date")]
    public async Task<IActionResult> MoveDate(
        Guid id,
        [FromBody] MoveHostingDateDto dto,
        [FromQuery] string? referenceWeekStartDate,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        if (!DeploymentCalendar.TryParseReference(
            referenceWeekStartDate ?? (Request.Query.ContainsKey("referenceWeekStartDate") ? "" : null),
            out var reference))
        {
            return ErrorResponse(StatusCodes.Status400BadRequest, "INVALID_REFERENCE_DATE", "referenceWeekStartDate must be a yyyy-MM-dd Monday.");
        }

        return Ok(await occasions.MoveDateAsync(id, dto, reference, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> CancelOccasion(
        Guid id,
        [FromBody] CancelHostingOccasionDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        return Ok(await occasions.CancelOccasionAsync(id, dto, familyMemberId, GetConnectionId(), ct));
    }

    [ProducesResponseType(typeof(HostingParticipantLinkDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpPost("{id:guid}/participants/{pid:guid}/link")]
    public async Task<IActionResult> IssueParticipantLink(
        Guid id,
        Guid pid,
        [FromBody] IssueHostingLinkDto dto,
        CancellationToken ct)
    {
        return Ok(await guestAccess.IssueParticipantLinkAsync(id, pid, dto, GetConnectionId(), ct));
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingGuestViewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpGet("guest/{token}")]
    public async Task<IActionResult> GetGuestView(string token, CancellationToken ct)
    {
        if (GetGrantHeader() is not null)
            return ErrorResponse(StatusCodes.Status403Forbidden, "FORBIDDEN_FOR_GRANT", "Borrowed turns cannot read the invitation.");

        return Ok(await guestAccess.GetGuestViewAsync(token, ct));
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingGuestVoteResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status410Gone)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpPut("guest/{token}/votes/{recipeId:guid}")]
    public async Task<IActionResult> PutGuestVote(
        string token,
        Guid recipeId,
        [FromBody] HostingGuestVoteDto dto,
        CancellationToken ct)
    {
        return Ok(await guestAccess.CastGuestVoteAsync(token, recipeId, dto, GetGrantHeader(), ct));
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingGuestDietaryResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status410Gone)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpPut("guest/{token}/dietary-restrictions")]
    public async Task<IActionResult> PutGuestDietaryRestrictions(
        string token,
        [FromBody] UpdateHostingDietaryRestrictionsDto dto,
        CancellationToken ct)
    {
        return Ok(await guestAccess.UpdateGuestDietaryRestrictionsAsync(token, dto, GetGrantHeader(), ct));
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingHandoffGrantDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status410Gone)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpPost("guest/{token}/handoff")]
    public async Task<IActionResult> PostGuestHandoff(
        string token,
        [FromBody] HostingHandoffRequestDto dto,
        CancellationToken ct)
    {
        return Ok(await guestAccess.IssueHandoffGrantAsync(token, dto, GetGrantHeader(), ct));
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingHandoffGrantDto), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status410Gone)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status429TooManyRequests)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpPost("guest/{token}/plus-ones")]
    public async Task<IActionResult> PostGuestPlusOne(
        string token,
        [FromBody] HostingPlusOneRequestDto dto,
        CancellationToken ct)
    {
        var result = await guestAccess.CreatePlusOneAsync(token, dto, GetGrantHeader(), ct);
        return StatusCode(StatusCodes.Status201Created, result);
    }

    private ObjectResult ErrorResponse(int statusCode, string code, string message) =>
        StatusCode(statusCode, new HostingErrorDto(statusCode, code, message));

    private string? GetConnectionId() => Request.Headers["X-SSE-Connection-ID"].FirstOrDefault();

    private string? GetGrantHeader() =>
        Request.Headers.TryGetValue("X-Hosting-Grant", out var values) ? values.ToString() : null;
}
