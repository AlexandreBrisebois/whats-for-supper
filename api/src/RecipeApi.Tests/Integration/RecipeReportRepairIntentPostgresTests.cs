using RecipeApi.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Tests.Services;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public sealed class RecipeReportRepairIntentPostgresTests(ITestOutputHelper output)
{
    [PostgresFact]
    public Task FeedbackCommit_FreezesOriginalDefinitionBeforeLaterDefinitionChanges() => RunAsync(x => RecipeReportRepairIntentTests.CheckFrozenDefinitionAsync(x));

    [PostgresFact]
    public Task CrashAfterFeedbackCommit_RetryUsesOriginalCommandAndBaseline() => RunAsync(x => RecipeReportRepairIntentTests.CheckCrashRetryAsync(x));

    [PostgresFact]
    public Task FailedOriginalCapture_UnchangedRetryCannotAcquireFreshAuthority() => RunAsync(x => RecipeReportRepairIntentTests.CheckFailedCaptureAsync(x));

    [PostgresFact]
    public Task WorkerPickup_ReconcilesCommittedFeedbackWithoutAnotherSubmission() => RunAsync(x => RecipeReportRepairIntentTests.CheckWorkerReconciliationAsync(x));

    [PostgresFact]
    public Task HistoricalFeedbackWithoutCapture_UnchangedSaveNeverBuildsTodaysCommand() => RunAsync(x => RecipeReportRepairIntentTests.CheckHistoricalFeedbackAsync(x));

    private Task RunAsync(Func<Action<DbContextOptionsBuilder<RecipeDbContext>>, Task> check) =>
        new TomorrowPushPostgresTests(output).WithDatabase(settings =>
            check(builder => builder.UseNpgsql(settings.ConnectionString)));
}
