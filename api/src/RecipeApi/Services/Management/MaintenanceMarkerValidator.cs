using System.Collections.Concurrent;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Services;

/// <summary>
/// Pure non-transactional validation for maintenance operator markers, hex identifiers,
/// and executing assembly digests.
/// </summary>
internal static class MaintenanceMarkerValidator
{
    private static readonly ConcurrentDictionary<string, string> AssemblySha256Cache = new(StringComparer.Ordinal);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record MaintenanceHold(int Version, Guid OperationId, string Candidate,
        DateTimeOffset CreatedAt, string ApiImage, string DatabaseContainer);

    public static bool IsHex(string? value, int length) => value is not null
        && Regex.IsMatch(value, "^[a-f0-9]{" + length + "}$", RegexOptions.CultureInvariant);

    public static string GetAssemblySha256(Assembly assembly)
    {
        ArgumentNullException.ThrowIfNull(assembly);
        var location = assembly.Location;
        return AssemblySha256Cache.GetOrAdd(location, static path =>
        {
            using var stream = File.OpenRead(path);
            return Convert.ToHexStringLower(SHA256.HashData(stream));
        });
    }

    public static void RequireMarker(string root, string expectedMarkerSha256,
        Guid? operationId = null, string? candidate = null)
    {
        try
        {
            var marker = Path.Combine(root, ".maintenance-hold.json");
            if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0
                || (File.GetAttributes(marker) & (FileAttributes.ReparsePoint | FileAttributes.Directory)) != 0)
                throw new InvalidDataException();
            var bytes = File.ReadAllBytes(marker);
            if (bytes.Length is 0 or > 65536 || Convert.ToHexStringLower(SHA256.HashData(bytes)) != expectedMarkerSha256)
                throw new InvalidDataException();
            var hold = FoodVocabularyDefinitions.ReadStrict<MaintenanceHold>(new UTF8Encoding(false, true).GetString(bytes));
            if (hold.Version != 1 || hold.OperationId == Guid.Empty || !IsHex(hold.Candidate, 40)
                || hold.CreatedAt == default || hold.ApiImage is null || !hold.ApiImage.StartsWith("sha256:", StringComparison.Ordinal)
                || !IsHex(hold.ApiImage[7..], 64) || !IsHex(hold.DatabaseContainer, 64)
                || operationId is not null && hold.OperationId != operationId || candidate is not null && hold.Candidate != candidate)
                throw new InvalidDataException();
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException)
        { throw new RecoveryBusyException("Maintenance requires the exact unchanged durable operator hold."); }
    }
}
