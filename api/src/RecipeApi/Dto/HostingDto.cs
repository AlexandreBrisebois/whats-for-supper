using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record HostingShortlistItemDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("heroUrl")] string HeroUrl,
    [property: JsonPropertyName("ingredientLines")] IReadOnlyList<string> IngredientLines,
    [property: JsonPropertyName("voteCount")] int VoteCount);

public sealed record HostingTallyItemDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("likes")] int Likes,
    [property: JsonPropertyName("passes")] int Passes);

public sealed record HostingParticipantDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("familyMemberId")] Guid? FamilyMemberId,
    [property: JsonPropertyName("displayName")] string DisplayName,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("addedByName")] string? AddedByName,
    [property: JsonPropertyName("included")] bool Included,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions,
    [property: JsonPropertyName("dietaryRestrictionsFrom")] string? DietaryRestrictionsFrom);

public sealed record HostingOverviewDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("version")] int Version,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("supperDate")] DateOnly SupperDate,
    [property: JsonPropertyName("canShare")] bool CanShare,
    [property: JsonPropertyName("shortlist")] IReadOnlyList<HostingShortlistItemDto> Shortlist,
    [property: JsonPropertyName("tally")] IReadOnlyList<HostingTallyItemDto> Tally,
    [property: JsonPropertyName("myVotes")] Dictionary<string, string> MyVotes,
    [property: JsonPropertyName("participants")] IReadOnlyList<HostingParticipantDto> Participants,
    [property: JsonPropertyName("headcount")] int Headcount,
    [property: JsonPropertyName("portions")] int Portions,
    [property: JsonPropertyName("chosenRecipeId")] Guid? ChosenRecipeId = null);

public sealed record HostingSetupDefaultMemberDto(
    [property: JsonPropertyName("familyMemberId")] Guid FamilyMemberId,
    [property: JsonPropertyName("displayName")] string DisplayName,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions,
    [property: JsonPropertyName("dietaryRestrictionsFrom")] string? DietaryRestrictionsFrom);

public sealed record HostingSetupDefaultsDto(
    [property: JsonPropertyName("members")] IReadOnlyList<HostingSetupDefaultMemberDto> Members);

public sealed record CreateHostingGuestInputDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record CreateHostingMemberDietaryInputDto(
    [property: JsonPropertyName("familyMemberId")] Guid FamilyMemberId,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record CreateHostingOccasionDto(
    [property: JsonPropertyName("supperDate")] DateOnly SupperDate,
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("title")] string? Title = null,
    [property: JsonPropertyName("excludedFamilyMemberIds")] IReadOnlyList<Guid>? ExcludedFamilyMemberIds = null,
    [property: JsonPropertyName("guests")] IReadOnlyList<CreateHostingGuestInputDto>? Guests = null,
    [property: JsonPropertyName("memberDietaryRestrictions")] IReadOnlyList<CreateHostingMemberDietaryInputDto>? MemberDietaryRestrictions = null,
    [property: JsonPropertyName("displaced")] MoveHostingDisplacedDto? Displaced = null);

public sealed record AddHostingCandidateDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record IssueHostingLinkDto(
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record HostingParticipantLinkDto(
    [property: JsonPropertyName("participantId")] Guid ParticipantId,
    [property: JsonPropertyName("token")] string Token,
    [property: JsonPropertyName("path")] string Path);

public sealed record HostingGuestOccasionSummaryDto(
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("supperDate")] DateOnly SupperDate,
    [property: JsonPropertyName("dateChanged")] bool DateChanged);

public sealed record HostingGuestMeDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions,
    [property: JsonPropertyName("hasVoted")] bool HasVoted,
    [property: JsonPropertyName("hasCompletedOnce")] bool HasCompletedOnce);

public sealed record HostingGuestDishDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("heroUrl")] string HeroUrl,
    [property: JsonPropertyName("ingredientLines")] IReadOnlyList<string> IngredientLines,
    [property: JsonPropertyName("myVote")] string? MyVote);

public sealed record HostingGuestOtherGuestDto(
    [property: JsonPropertyName("participantId")] Guid ParticipantId,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("voted")] bool Voted);

public sealed record HostingGuestMenuDishDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("heroUrl")] string HeroUrl,
    [property: JsonPropertyName("ingredientLines")] IReadOnlyList<string> IngredientLines);

public sealed record HostingGuestMenuDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("heroUrl")] string HeroUrl,
    [property: JsonPropertyName("ingredientLines")] IReadOnlyList<string> IngredientLines,
    [property: JsonPropertyName("dishes")] IReadOnlyList<HostingGuestMenuDishDto> Dishes);

public sealed record HostingGuestViewDto(
    [property: JsonPropertyName("state")] string State,
    [property: JsonPropertyName("expiredReason")] string? ExpiredReason,
    [property: JsonPropertyName("occasion")] HostingGuestOccasionSummaryDto Occasion,
    [property: JsonPropertyName("me")] HostingGuestMeDto Me,
    [property: JsonPropertyName("dishes")] IReadOnlyList<HostingGuestDishDto> Dishes,
    [property: JsonPropertyName("newDishIds")] IReadOnlyList<Guid> NewDishIds,
    [property: JsonPropertyName("otherGuests")] IReadOnlyList<HostingGuestOtherGuestDto> OtherGuests,
    [property: JsonPropertyName("menu")] HostingGuestMenuDto? Menu);

public sealed record HostingGuestVoteDto(
    [property: JsonPropertyName("vote")] string Vote,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record HostingGuestVoteResultDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("vote")] string Vote,
    [property: JsonPropertyName("hasCompletedOnce")] bool HasCompletedOnce);

public sealed record HostingErrorDto(
    [property: JsonPropertyName("status")] int Status,
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("message")] string Message,
    [property: JsonPropertyName("currentStatus")] string? CurrentStatus = null,
    [property: JsonPropertyName("occasionId")] Guid? OccasionId = null,
    [property: JsonPropertyName("occasionTitle")] string? OccasionTitle = null);

public sealed record PatchHostingOccasionDto(
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("title")] string? Title = null,
    [property: JsonPropertyName("toggleFamilyMemberId")] Guid? ToggleFamilyMemberId = null,
    [property: JsonPropertyName("included")] bool? Included = null);

public sealed record AddHostingParticipantDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record UpdateHostingDietaryRestrictionsDto(
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record HostingPastGuestItemDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record HostingPastOccasionDto(
    [property: JsonPropertyName("occasionId")] Guid OccasionId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("supperDate")] DateOnly SupperDate,
    [property: JsonPropertyName("guestCount")] int GuestCount,
    [property: JsonPropertyName("guests")] IReadOnlyList<HostingPastGuestItemDto> Guests);

public sealed record HostingPastGuestsDto(
    [property: JsonPropertyName("occasions")] IReadOnlyList<HostingPastOccasionDto> Occasions);

public sealed record HostingGuestDietaryResultDto(
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions);

public sealed record HostingHandoffRequestDto(
    [property: JsonPropertyName("participantId")] Guid ParticipantId,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record HostingPlusOneRequestDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("dietaryRestrictions")] string? DietaryRestrictions = null);

public sealed record HostingHandoffGrantDto(
    [property: JsonPropertyName("grant")] string Grant,
    [property: JsonPropertyName("expiresAtUtc")] DateTimeOffset ExpiresAtUtc,
    [property: JsonPropertyName("targetParticipantId")] Guid TargetParticipantId,
    [property: JsonPropertyName("targetName")] string TargetName,
    [property: JsonPropertyName("hasDietaryRestrictions")] bool HasDietaryRestrictions,
    [property: JsonPropertyName("unvotedRecipeIds")] IReadOnlyList<Guid> UnvotedRecipeIds);

public sealed record HostingParticipantVotesDto(
    [property: JsonPropertyName("participantId")] Guid ParticipantId,
    [property: JsonPropertyName("displayName")] string DisplayName,
    [property: JsonPropertyName("votes")] Dictionary<string, string> Votes);

public sealed record CastHostingHouseholdVoteDto(
    [property: JsonPropertyName("participantId")] Guid ParticipantId,
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("vote")] string Vote,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record ChooseHostingWinnerDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("expectedStatus")] string ExpectedStatus,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record ChangeHostingDishDto(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("mutationId")] Guid MutationId);

public sealed record CancelHostingOccasionDto(
    [property: JsonPropertyName("expectedStatus")] string ExpectedStatus,
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("dishDisposition")] string? DishDisposition = null);

public sealed record MoveHostingDisplacedDto(
    [property: JsonPropertyName("action")] string Action,
    [property: JsonPropertyName("expectedPlanToken")] string? ExpectedPlanToken = null,
    [property: JsonPropertyName("cookedDisposition")] string? CookedDisposition = null);

public sealed record MoveHostingDateDto(
    [property: JsonPropertyName("date")] DateOnly Date,
    [property: JsonPropertyName("mutationId")] Guid MutationId,
    [property: JsonPropertyName("cookedDisposition")] string? CookedDisposition = null,
    [property: JsonPropertyName("displaced")] MoveHostingDisplacedDto? Displaced = null);

public sealed record MoveHostingDateResultDto(
    [property: JsonPropertyName("overview")] HostingOverviewDto Overview,
    [property: JsonPropertyName("displacedDestinationDate")] DateOnly? DisplacedDestinationDate = null);
