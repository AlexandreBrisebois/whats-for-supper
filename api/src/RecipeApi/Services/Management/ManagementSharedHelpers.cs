using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Portability;

namespace RecipeApi.Services.Management;

internal static class ManagementSharedHelpers
{
    internal static async Task WriteJsonAsync<T>(string path, T value, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var json = JsonSerializer.Serialize(value, JsonDefaults.CamelCase);
        await File.WriteAllTextAsync(path, json, ct);
    }

    internal static async Task<T?> ReadJsonAsync<T>(string path, CancellationToken ct)
    {
        var json = await File.ReadAllTextAsync(path, ct);
        return JsonSerializer.Deserialize<T>(json, JsonDefaults.CamelCase);
    }

    internal static string SerializeRecipeBackup(Recipe recipe) =>
        PortableRecipeEnvelopeBuilder.BuildStrictBoundary1RecipeJson(recipe);

    internal static string EscapeCsvField(string value)
    {
        if (value.Contains(',') || value.Contains('"') || value.Contains('\n') || value.Contains('\r'))
            return $"\"{value.Replace("\"", "\"\"")}\"";
        return value;
    }

    internal static async Task<List<string[]>> ReadCsvRecordsAsync(string path, CancellationToken ct)
    {
        var text = await File.ReadAllTextAsync(path, ct);
        using var parser = new Microsoft.VisualBasic.FileIO.TextFieldParser(new StringReader(text))
        {
            HasFieldsEnclosedInQuotes = true,
            TrimWhiteSpace = false
        };
        parser.SetDelimiters(",");
        var records = new List<string[]>();
        while (!parser.EndOfData)
        {
            ct.ThrowIfCancellationRequested();
            try { records.Add(parser.ReadFields() ?? []); }
            catch (Microsoft.VisualBasic.FileIO.MalformedLineException)
            {
                records.Add([parser.ErrorLine]);
            }
        }
        return records;
    }

    internal static void FillMissingMemberTimestamps(IEnumerable<FamilyMember> members, DateTimeOffset now)
    {
        foreach (var member in members)
        {
            if (member.CreatedAt == default) member.CreatedAt = now;
            if (member.UpdatedAt == default) member.UpdatedAt = now;
        }
    }
}

internal sealed record RecipeImportReportBackup(
    Guid RecipeId,
    string[] Reasons,
    string? Note,
    RecipeImportReportStatus Status,
    Guid? ReportedBy,
    Guid? UpdatedBy,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    Guid? LastWorkflowInstanceId,
    DateTimeOffset? LastAttemptAt,
    DateTimeOffset? ReimportedAt,
    string? LastError)
{
    public static RecipeImportReportBackup FromEntity(RecipeImportReport report) => new(
        report.RecipeId,
        report.Reasons,
        report.Note,
        report.Status,
        report.ReportedBy,
        report.UpdatedBy,
        report.CreatedAt,
        report.UpdatedAt,
        report.LastWorkflowInstanceId,
        report.LastAttemptAt,
        report.ReimportedAt,
        report.LastError);
}
