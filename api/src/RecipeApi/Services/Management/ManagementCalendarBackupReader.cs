using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

[SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Deserialized from JSON by System.Text.Json.")]
internal sealed class CalendarEventBackupDto
{
    public Guid Id { get; set; }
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

    public static async Task<List<CalendarEvent>> ReadCalendarEventsAsync(string path, CancellationToken ct)
    {
        using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path, ct));
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        var dtos = document.RootElement.Deserialize<List<CalendarEventBackupDto>>(JsonDefaults.CamelCase) ?? [];
        var rows = document.RootElement.EnumerateArray().ToList();
        // Dishes live in supper-dishes.json; a recipe on the event itself is the retired layout.
        if (rows.Count > 0 && (!File.Exists(Path.Combine(Path.GetDirectoryName(path)!, "supper-dishes.json"))
            || rows.Any(row => row.TryGetProperty("recipeId", out var recipe) && recipe.ValueKind != JsonValueKind.Null)))
            throw new InvalidDataException("Unsupported calendar backup format; create a new backup with this version.");
        foreach (var (row, dto) in rows.Zip(dtos))
        {
            // Cooked entries may have no observed preparation. Once any preparation value is
            // supplied, require the complete occurrence-owned receipt before merging rows.
            if (!PreparationFields.Any(field => row.TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.Null)) continue;
            if (PreparationFields.Any(field => !row.TryGetProperty(field, out _))
                || dto.Id == Guid.Empty
                || dto.Date == default || dto.Status != CalendarEventStatus.Cooked
                || dto.PreparedOn is null || dto.PreparedOn == default(DateOnly)
                || dto.PreparedAtUtc is null || dto.PreparedAtUtc == default(DateTimeOffset)
                || dto.PreparedServings <= 0 || dto.PreparedOriginalServings <= 0
                || !ScheduleHelpers.IsRemovalToken(dto.PreparationPlanToken)
                || dto.PreparationServingVersion is not { Length: 64 }
                || dto.PreparationServingVersion.Any(c => !char.IsAsciiHexDigitUpper(c)))
                throw new InvalidDataException("Calendar preparation metadata is incomplete or inconsistent; calendar events were not merged.");
        }
        return dtos.Select(dto => dto.ToCalendarEvent()).ToList();
    }
}
