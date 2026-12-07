using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed record CalendarEventBackupEntry(CalendarEvent Event, Guid? LegacyRecipeId);

[SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Deserialized from JSON by System.Text.Json.")]
internal sealed class LegacyCalendarEventBackupDto
{
    public Guid Id { get; set; }
    public Guid? RecipeId { get; set; }
    public DateOnly Date { get; set; }
    public CalendarEventStatus Status { get; set; }
    public short MealSlot { get; set; }
    public string? NonCookingKind { get; set; }
    public string? NonCookingLabel { get; set; }
    public DateOnly? PreparedOn { get; set; }
    public DateTimeOffset? PreparedAtUtc { get; set; }
    public int? PreparedServings { get; set; }
    public int? PreparedOriginalServings { get; set; }
    public string? PreparationPlanToken { get; set; }
    public string? PreparationServingVersion { get; set; }
    public int? VoteCount { get; set; }
    public Guid[]? CandidateIds { get; set; }

    public CalendarEvent ToCalendarEvent() => new()
    {
        Id = Id,
        Date = Date,
        Status = Status,
        MealSlot = MealSlot,
        NonCookingKind = NonCookingKind,
        NonCookingLabel = NonCookingLabel,
        PreparedOn = PreparedOn,
        PreparedAtUtc = PreparedAtUtc,
        PreparedServings = PreparedServings,
        PreparedOriginalServings = PreparedOriginalServings,
        PreparationPlanToken = PreparationPlanToken,
        PreparationServingVersion = PreparationServingVersion,
        VoteCount = VoteCount,
        CandidateIds = CandidateIds
    };
}

internal static class ManagementCalendarBackupReader
{
    private static readonly string[] PreparationFields =
    [
        "preparedOn",
        "preparedAtUtc",
        "preparedServings",
        "preparedOriginalServings",
        "preparationPlanToken",
        "preparationServingVersion"
    ];

    public static async Task<List<CalendarEventBackupEntry>> ReadCalendarEventsAsync(string path, CancellationToken ct)
    {
        using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path, ct));
        var dtos = document.RootElement.Deserialize<List<LegacyCalendarEventBackupDto>>(JsonDefaults.CamelCase) ?? [];
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        var hasDishesFile = Path.GetDirectoryName(path) is { } directory
            && File.Exists(Path.Combine(directory, "supper-dishes.json"));
        foreach (var (row, dto) in document.RootElement.EnumerateArray().Zip(dtos))
        {
            // Legacy Cooked entries honestly have no observed preparation. Once any preparation
            // value is supplied, require the complete occurrence-owned receipt before merging rows.
            if (!PreparationFields.Any(field => row.TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.Null)) continue;
            var missingLegacyRecipe = !hasDishesFile && (dto.RecipeId is null || dto.RecipeId == Guid.Empty);
            if (PreparationFields.Any(field => !row.TryGetProperty(field, out _))
                || dto.Id == Guid.Empty || missingLegacyRecipe
                || dto.Date == default || dto.Status != CalendarEventStatus.Cooked
                || dto.PreparedOn is null || dto.PreparedOn == default(DateOnly)
                || dto.PreparedAtUtc is null || dto.PreparedAtUtc == default(DateTimeOffset)
                || dto.PreparedServings <= 0 || dto.PreparedOriginalServings <= 0
                || !ScheduleService.IsRemovalToken(dto.PreparationPlanToken)
                || dto.PreparationServingVersion is not { Length: 64 }
                || dto.PreparationServingVersion.Any(c => !char.IsAsciiHexDigitUpper(c)))
                throw new InvalidDataException("Calendar preparation metadata is incomplete or inconsistent; calendar events were not merged.");
        }
        return dtos.Select(dto => new CalendarEventBackupEntry(dto.ToCalendarEvent(), dto.RecipeId)).ToList();
    }
}
