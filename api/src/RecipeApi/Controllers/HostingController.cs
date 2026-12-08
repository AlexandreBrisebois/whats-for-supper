using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/hosting")]
public sealed class HostingController(HostingService hostingService) : ControllerBase
{
    [ProducesResponseType(typeof(HostingSetupDefaultsDto), StatusCodes.Status200OK)]
    [HttpGet("setup-defaults")]
    public async Task<IActionResult> GetSetupDefaults(CancellationToken ct)
    {
        return Ok(await hostingService.GetSetupDefaultsAsync(ct));
    }

    [ProducesResponseType(typeof(HostingPastGuestsDto), StatusCodes.Status200OK)]
    [HttpGet("past-guests")]
    public async Task<IActionResult> GetPastGuests([FromQuery] string? q, [FromQuery] Guid? excludeOccasionId, CancellationToken ct)
    {
        return Ok(await hostingService.GetPastGuestsAsync(q, excludeOccasionId, ct));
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

        try
        {
            var (overview, _) = await hostingService.CreateOccasionAsync(dto, familyMemberId, GetConnectionId(), reference, ct);
            return CreatedAtAction(nameof(GetOverview), new { id = overview.Id }, overview);
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
    }

    [ProducesResponseType(typeof(HostingOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status404NotFound)]
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> GetOverview(
        Guid id,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        try
        {
            return Ok(await hostingService.GetOverviewAsync(id, familyMemberId, ct));
        }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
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
        try
        {
            return Ok(await hostingService.PatchOccasionAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.AddCandidateAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.RemoveCandidateAsync(id, recipeId, mutationId, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.AddParticipantAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.RemoveParticipantAsync(id, pid, mutationId, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.UpdateParticipantDietaryRestrictionsAsync(id, pid, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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

        try
        {
            return Ok(await hostingService.GetParticipantVotesAsync(id, participantId.Value, ct));
        }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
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
        try
        {
            return Ok(await hostingService.CastHouseholdVoteAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.ChooseWinnerAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.ChangeDishAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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

        try
        {
            return Ok(await hostingService.MoveDateAsync(id, dto, reference, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.CancelOccasionAsync(id, dto, familyMemberId, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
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
        try
        {
            return Ok(await hostingService.IssueParticipantLinkAsync(id, pid, dto, GetConnectionId(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
    }

    [AllowAnonymous]
    [ProducesResponseType(typeof(HostingGuestViewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(HostingErrorDto), StatusCodes.Status503ServiceUnavailable)]
    [HttpGet("guest/{token}")]
    public async Task<IActionResult> GetGuestView(string token, CancellationToken ct)
    {
        if (GetGrantHeader() is not null)
            return ErrorResponse(StatusCodes.Status403Forbidden, "FORBIDDEN_FOR_GRANT", "Borrowed turns cannot read the invitation.");

        try
        {
            return Ok(await hostingService.GetGuestViewAsync(token, ct));
        }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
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
        try
        {
            return Ok(await hostingService.CastGuestVoteAsync(token, recipeId, dto, GetGrantHeader(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingForbiddenException ex) { return ErrorResponse(StatusCodes.Status403Forbidden, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
        catch (HostingGoneException ex) { return ErrorResponse(StatusCodes.Status410Gone, ex.Code, ex.Message); }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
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
        try
        {
            return Ok(await hostingService.UpdateGuestDietaryRestrictionsAsync(token, dto, GetGrantHeader(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingForbiddenException ex) { return ErrorResponse(StatusCodes.Status403Forbidden, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
        catch (HostingGoneException ex) { return ErrorResponse(StatusCodes.Status410Gone, ex.Code, ex.Message); }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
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
        try
        {
            return Ok(await hostingService.IssueHandoffGrantAsync(token, dto, GetGrantHeader(), ct));
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingForbiddenException ex) { return ErrorResponse(StatusCodes.Status403Forbidden, ex.Code, ex.Message); }
        catch (HostingNotFoundException ex) { return ErrorResponse(StatusCodes.Status404NotFound, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
        catch (HostingGoneException ex) { return ErrorResponse(StatusCodes.Status410Gone, ex.Code, ex.Message); }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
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
        try
        {
            var result = await hostingService.CreatePlusOneAsync(token, dto, GetGrantHeader(), ct);
            return StatusCode(StatusCodes.Status201Created, result);
        }
        catch (HostingValidationException ex) { return ErrorResponse(StatusCodes.Status400BadRequest, ex.Code, ex.Message); }
        catch (HostingForbiddenException ex) { return ErrorResponse(StatusCodes.Status403Forbidden, ex.Code, ex.Message); }
        catch (HostingConflictException ex) { return ConflictResponse(ex); }
        catch (HostingGoneException ex) { return ErrorResponse(StatusCodes.Status410Gone, ex.Code, ex.Message); }
        catch (HostingTooManyRequestsException ex)
        {
            Response.Headers.RetryAfter = ex.RetryAfterSeconds.ToString(CultureInfo.InvariantCulture);
            return ErrorResponse(StatusCodes.Status429TooManyRequests, ex.Code, ex.Message);
        }
        catch (HostingSecretUnavailableException ex) { return ErrorResponse(StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message); }
    }

    private ObjectResult ErrorResponse(int statusCode, string code, string message) =>
        StatusCode(statusCode, new HostingErrorDto(statusCode, code, message));

    private ConflictObjectResult ConflictResponse(HostingConflictException ex) =>
        Conflict(new HostingErrorDto(
            StatusCodes.Status409Conflict,
            ex.Code,
            ex.Message,
            ex.CurrentStatus,
            ex.OccasionId,
            ex.OccasionTitle));

    private string? GetConnectionId() => Request.Headers["X-SSE-Connection-ID"].FirstOrDefault();

    private string? GetGrantHeader() =>
        Request.Headers.TryGetValue("X-Hosting-Grant", out var values) ? values.ToString() : null;
}
