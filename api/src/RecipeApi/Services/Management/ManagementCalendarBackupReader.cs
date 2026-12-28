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

    private static readonly HashSet<string> ValidDishRoles = ["main", "side", "dessert", "appetizer", "beverage"];
    private static readonly HashSet<string> ValidHostingStatuses = ["open", "chosen", "cancelled"];

    public static async Task<List<CalendarEvent>> ReadCalendarEventsAsync(string path, CancellationToken ct)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 16384, useAsync: true);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        var eventsElement = document.RootElement.ValueKind == JsonValueKind.Object
            && document.RootElement.TryGetProperty("calendarEvents", out var prop)
            ? prop
            : document.RootElement;
        if (eventsElement.ValueKind == JsonValueKind.Null) return [];
        if (eventsElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("calendarEvents must be a JSON array.");
        return ParseCalendarEventArray(eventsElement, out _);
    }

    internal static (List<CalendarEvent> Events, Dictionary<Guid, List<SupperDishBackupDto>> DishesByOccurrence)
        ParseCalendarEventsAndDishes(JsonElement root)
    {
        if (!root.TryGetProperty("calendarEvents", out var eventsElement) || eventsElement.ValueKind == JsonValueKind.Null)
            return ([], []);
        if (eventsElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("calendarEvents must be a JSON array.");
        var events = ParseCalendarEventArray(eventsElement, out var dishesByOccurrence);
        return (events, dishesByOccurrence);
    }

    private static List<CalendarEvent> ParseCalendarEventArray(
        JsonElement eventsElement,
        out Dictionary<Guid, List<SupperDishBackupDto>> dishesByOccurrence)
    {
        var dtos = eventsElement.Deserialize<List<CalendarEventBackupDto>>(JsonDefaults.CamelCase) ?? [];
        var rows = eventsElement.EnumerateArray().ToList();
        dishesByOccurrence = [];

        if (rows.Any(row => row.TryGetProperty("recipeId", out var recipe) && recipe.ValueKind != JsonValueKind.Null))
            throw new InvalidDataException("Unsupported calendar backup format; create a new backup with this version.");

        foreach (var (row, dto) in rows.Zip(dtos))
        {
            if (PreparationFields.Any(field => row.TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.Null))
            {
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

            if (row.TryGetProperty("dishes", out var dishesElement) && dishesElement.ValueKind != JsonValueKind.Null)
            {
                if (dishesElement.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException("calendarEvents[].dishes must be a JSON array.");
                var dishes = dishesElement.Deserialize<List<SupperDishBackupDto>>(JsonDefaults.CamelCase) ?? [];
                var normalized = new List<SupperDishBackupDto>(dishes.Count);
                foreach (var dish in dishes)
                {
                    var occId = dish.OccurrenceId == Guid.Empty ? dto.Id : dish.OccurrenceId;
                    if (occId == Guid.Empty
                        || dish.RecipeId == Guid.Empty
                        || string.IsNullOrWhiteSpace(dish.Role)
                        || !ValidDishRoles.Contains(dish.Role)
                        || dish.Position < 0
                        || (dish.PreparedOn is null) != (dish.PreparedAtUtc is null))
                        throw new InvalidDataException("calendarEvents[].dishes contains an invalid dish entry.");
                    normalized.Add(dish with { OccurrenceId = occId });
                }
                if (normalized.Count > 0)
                    dishesByOccurrence[dto.Id] = normalized;
            }

            if (dto.PreparedOn is not null && !dishesByOccurrence.ContainsKey(dto.Id))
                throw new InvalidDataException("Prepared calendar event has no nested dishes in household-state.json.");
        }

        return dtos.Select(dto => dto.ToCalendarEvent()).ToList();
    }

    internal static (List<HostingOccasionBackupDto> Occasions, List<HostingGuestTokenBackupDto> Tokens)
        ParseHostingOccasionsAndTokens(JsonElement root)
    {
        if (!root.TryGetProperty("hostingOccasions", out var occasionsElement) || occasionsElement.ValueKind == JsonValueKind.Null)
            return ([], []);
        if (occasionsElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("hostingOccasions must be a JSON array.");

        var occasions = new List<HostingOccasionBackupDto>();
        var tokens = new List<HostingGuestTokenBackupDto>();
        foreach (var item in occasionsElement.EnumerateArray())
        {
            var occasion = item.Deserialize<HostingOccasionBackupDto>(JsonDefaults.CamelCase)
                ?? throw new InvalidDataException("hostingOccasions contains an invalid occasion entry.");
            if (occasion.Id == Guid.Empty
                || string.IsNullOrWhiteSpace(occasion.Status)
                || !ValidHostingStatuses.Contains(occasion.Status)
                || occasion.Version < 1
                || string.IsNullOrWhiteSpace(occasion.Document))
                throw new InvalidDataException("hostingOccasions contains an invalid occasion entry.");

            using var parsedDoc = JsonDocument.Parse(occasion.Document);
            if (parsedDoc.RootElement.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("hostingOccasions contains a non-object document.");

            occasions.Add(occasion);

            if (item.TryGetProperty("guestTokens", out var tokensElement) && tokensElement.ValueKind != JsonValueKind.Null)
            {
                if (tokensElement.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException("hostingOccasions[].guestTokens must be a JSON array.");
                var parsedTokens = tokensElement.Deserialize<List<HostingGuestTokenBackupDto>>(JsonDefaults.CamelCase) ?? [];
                foreach (var token in parsedTokens)
                {
                    if (string.IsNullOrWhiteSpace(token.TokenSha256)
                        || token.OccasionId == Guid.Empty
                        || token.ParticipantId == Guid.Empty)
                        throw new InvalidDataException("hostingOccasions[].guestTokens contains an invalid token entry.");
                    tokens.Add(token);
                }
            }
        }

        return (occasions, tokens);
    }
}
