using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record BootstrapDto
{
    [JsonPropertyName("currentMemberId")]
    public required Guid? CurrentMemberId { get; init; }

    [JsonPropertyName("familyMembers")]
    public required IReadOnlyList<FamilyMemberDto> FamilyMembers { get; init; }

    [JsonPropertyName("featureFlags")]
    public required IReadOnlyList<FeatureFlagDto> FeatureFlags { get; init; }

    [JsonPropertyName("demoMode")]
    public required bool DemoMode { get; init; }

    [JsonPropertyName("aiStatus")]
    public string AiStatus { get; init; } = "active";

    [JsonPropertyName("aiPausedReason")]
    public string? AiPausedReason { get; init; }

    [JsonPropertyName("currentWeek")]
    public required ScheduleDays CurrentWeek { get; init; }

    [JsonPropertyName("votingSession")]
    public required VotingSessionSnapshot VotingSession { get; init; }

    [JsonPropertyName("captureActivity")]
    public required IReadOnlyList<CaptureActivityItemDto> CaptureActivity { get; init; }

    [JsonPropertyName("activeGoto")]
    public required GoToItemDto? ActiveGoto { get; init; }
}
