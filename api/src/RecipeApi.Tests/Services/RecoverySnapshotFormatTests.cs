using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

/// <summary>Only the current snapshot format can be restored; older backups must be recaptured.</summary>
public sealed class RecoverySnapshotFormatTests
{
    [Theory]
    [InlineData(1, false)]
    [InlineData(2, true)]
    public async Task ReadCurrentSnapshot_RejectsRetiredFormatsAndAsksForANewCapture(int version, bool demo)
    {
        // Not the system temp folder: it is a symbolic link on macOS, which recovery rejects.
        var root = Directory.CreateDirectory(Path.Combine(AppContext.BaseDirectory, "retired-snapshot-" + Guid.NewGuid().ToString("N"))).FullName;
        try
        {
            var id = Guid.NewGuid();
            Directory.CreateDirectory(Path.Combine(root, "recipes"));
            await File.WriteAllTextAsync(Path.Combine(root, "manifest.json"),
                $$"""{"version":{{version}},"id":"{{id}}","capturedAt":"2026-10-01T00:00:00Z","schema":"{{new string('a', 64)}}","tables":[],"files":[]}""");

            var error = await Assert.ThrowsAsync<InvalidDataException>(
                () => RecoverySnapshotReader.ReadCurrentSnapshotAsync(root, id, demo, CancellationToken.None));

            Assert.Contains("capture a new snapshot", error.Message, StringComparison.Ordinal);
        }
        finally { Directory.Delete(root, true); }
    }
}
