using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Services.Management;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Management;

public sealed class ManagementDreamingReportServiceTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private DataRootResolver _dataRoot = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task GenerateDreamingReportAsync_WritesDreamingLatestAtomicallyAcrossDays_AndPrunesRetiredDatedReports()
    {
        var reportsRoot = Path.Combine(_dataRoot.Root, "reports");
        Directory.CreateDirectory(reportsRoot);

        var oldDayOne = Path.Combine(reportsRoot, "dreaming-2026-12-26.md");
        var oldDayTwo = Path.Combine(reportsRoot, "dreaming-2026-12-27.md");
        var nonMatchingNotes = Path.Combine(reportsRoot, "dreaming-notes.md");
        var nonMatchingAlpha = Path.Combine(reportsRoot, "dreaming-2026-12-2x.md");
        await File.WriteAllTextAsync(oldDayOne, "old 1");
        await File.WriteAllTextAsync(oldDayTwo, "old 2");
        await File.WriteAllTextAsync(nonMatchingNotes, "keep notes");
        await File.WriteAllTextAsync(nonMatchingAlpha, "keep alpha");

        var dayOne = new DateTimeOffset(2026, 12, 28, 6, 0, 0, TimeSpan.Zero);
        var dayTwo = new DateTimeOffset(2026, 12, 29, 6, 0, 0, TimeSpan.Zero);
        var clock = new MutableClock(dayOne);
        var service = new ManagementDreamingReportService(_db, _dataRoot, clock, NullLogger.Instance);
        var expectedPath = Path.Combine(reportsRoot, "dreaming-latest.md");

        var firstResult = await service.GenerateDreamingReportAsync();

        Assert.Equal(expectedPath, firstResult.Path);
        Assert.True(File.Exists(expectedPath));
        Assert.False(File.Exists(oldDayOne));
        Assert.False(File.Exists(oldDayTwo));
        Assert.Equal("keep notes", await File.ReadAllTextAsync(nonMatchingNotes));
        Assert.Equal("keep alpha", await File.ReadAllTextAsync(nonMatchingAlpha));
        var firstMarkdown = await File.ReadAllTextAsync(expectedPath);
        Assert.Contains($"Generated: {dayOne:O}", firstMarkdown);
        Assert.Empty(Directory.GetFiles(reportsRoot, ".dreaming-latest.*.tmp"));

        clock.UtcNow = dayTwo;
        var secondResult = await service.GenerateDreamingReportAsync();

        Assert.Equal(expectedPath, secondResult.Path);
        Assert.True(File.Exists(expectedPath));
        var secondMarkdown = await File.ReadAllTextAsync(expectedPath);
        Assert.Contains($"Generated: {dayTwo:O}", secondMarkdown);
        Assert.DoesNotContain($"Generated: {dayOne:O}", secondMarkdown);
        Assert.Equal(
            [nonMatchingAlpha, expectedPath, nonMatchingNotes],
            Directory.GetFiles(reportsRoot).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        Assert.Empty(Directory.GetFiles(reportsRoot, ".dreaming-latest.*.tmp"));
    }

    [Fact]
    public async Task GenerateDreamingReportAsync_CreatesReportsDirectoryAndWritesDreamingLatest()
    {
        var reportsRoot = Path.Combine(_dataRoot.Root, "reports");
        if (Directory.Exists(reportsRoot))
        {
            Directory.Delete(reportsRoot, recursive: true);
        }

        var now = new DateTimeOffset(2026, 12, 28, 6, 0, 0, TimeSpan.Zero);
        var service = new ManagementDreamingReportService(_db, _dataRoot, new MutableClock(now), NullLogger.Instance);

        var result = await service.GenerateDreamingReportAsync();

        var expectedPath = Path.Combine(reportsRoot, "dreaming-latest.md");
        Assert.Equal(expectedPath, result.Path);
        Assert.True(File.Exists(expectedPath));
        Assert.Equal(0, result.FailedWorkflows);
        Assert.Equal(0, result.StuckWorkflows);
        Assert.Equal([expectedPath], Directory.GetFiles(reportsRoot));
    }

    private sealed class MutableClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }
}
