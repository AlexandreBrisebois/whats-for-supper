using System.Text;
using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Portability;

namespace RecipeApi.Services.Management;

internal static class ManagementSharedHelpers
{
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
    internal static readonly JsonSerializerOptions CompactCamelCase = new(JsonDefaults.CamelCase) { WriteIndented = false };

    internal static async Task WriteJsonAsync<T>(string path, T value, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true);
        await JsonSerializer.SerializeAsync(stream, value, JsonDefaults.CamelCase, ct);
        await stream.FlushAsync(ct);
    }

    internal static async Task<T?> ReadJsonAsync<T>(string path, CancellationToken ct)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
        return await JsonSerializer.DeserializeAsync<T>(stream, JsonDefaults.CamelCase, ct);
    }

    internal static async Task<bool> WriteIfChangedAtomicallyAsync(string path, string content, CancellationToken ct)
    {
        var bytes = Utf8NoBom.GetBytes(content);
        if (File.Exists(path) && await FileEqualsBytesAsync(path, bytes, ct))
            return false;

        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true))
            {
                await stream.WriteAsync(bytes, ct);
                await stream.FlushAsync(ct);
            }
            File.Move(temporary, path, overwrite: true);
            return true;
        }
        finally
        {
            if (File.Exists(temporary))
                File.Delete(temporary);
        }
    }

    private static async Task<bool> FileEqualsBytesAsync(string path, byte[] expected, CancellationToken ct)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
        if (stream.Length != expected.Length)
            return false;

        var buffer = new byte[Math.Min(expected.Length, StreamBufferSize)];
        var offset = 0;
        while (offset < expected.Length)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, Math.Min(buffer.Length, expected.Length - offset)), ct);
            if (read == 0)
                return false;
            if (!buffer.AsSpan(0, read).SequenceEqual(expected.AsSpan(offset, read)))
                return false;
            offset += read;
        }
        return true;
    }

    internal static string SerializeRecipeBackup(Recipe recipe) =>
        PortableRecipeEnvelopeBuilder.BuildStrictBoundary1RecipeJson(recipe);

    internal static string EscapeCsvField(string value) =>
        StreamingCsvCodec.EscapeField(value);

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
