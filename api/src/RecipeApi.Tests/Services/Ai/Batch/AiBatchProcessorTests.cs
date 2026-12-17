using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai.Batch;
using Xunit;
using static RecipeApi.Tests.Services.Ai.Batch.AiBatchTestHost;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchProcessorTests : IAsyncLifetime
{
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await CreateAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task CollectingBucket_IsSentOnlyOnceItsWindowCloses()
    {
        var capture = await _host.AddCaptureAsync();
        await _host.InScopeAsync(async services =>
        {
            using var photo = new MemoryStream([7, 8, 9]);
            await services.GetRequiredService<IRecipeStore>().SaveOriginalImageAsync(capture.RecipeId, 0, "image/jpeg", photo);
        });
        var item = await _host.EnqueueAsync(HeroRequest(capture) with { OriginalImageIndex = 0 });

        Assert.True(await _host.TickAsync());
        Assert.Empty(_host.Gemini.Calls);

        _host.Clock.UtcNow = Start.AddMinutes(10);
        Assert.True(await _host.TickAsync());

        var sent = Assert.Single(_host.Gemini.Sent);
        Assert.Equal("Plate it", sent.Text);
        Assert.Equal([7, 8, 9], sent.Image!);
        var stored = await _host.ItemAsync(item!.ItemId);
        Assert.Equal(sent.Key, stored.ItemKey);
        Assert.Equal(AiBatchItemStatus.Submitted, stored.Status);
        Assert.Equal(AiBatchJobStatus.Submitted, stored.BatchJob.Status);
        Assert.Equal("files/in-1", stored.BatchJob.InputFileName);
        Assert.Equal("batches/2", stored.BatchJob.ExternalJobName);
        Assert.Equal(_host.Clock.UtcNow, stored.BatchJob.SubmittedAt);
    }

    [Fact]
    public async Task FinishedBatch_CompletesTheParkedTaskReleasesTheNextStepAndCleansUp()
    {
        var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
        Assert.Equal(TaskStatus.WaitingForBatch, (await _host.TaskAsync(capture.HeroTaskId)).Status);
        _host.Gemini.State = new(AiBatchJobStatus.Running);
        Assert.True(await _host.TickAsync());
        Assert.Equal(AiBatchJobStatus.Running, (await _host.ItemAsync(itemId)).BatchJob.Status);

        _host.Gemini.Complete();
        Assert.False(await _host.TickAsync());

        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.Completed, hero.Status);
        Assert.Contains("saved", hero.Result);
        Assert.Equal(TaskStatus.Pending, (await _host.TaskAsync(capture.SyncTaskId)).Status);
        var item = await _host.ItemAsync(itemId);
        Assert.Equal(AiBatchItemStatus.Succeeded, item.Status);
        Assert.Equal(AiBatchJobStatus.Succeeded, item.BatchJob.Status);
        Assert.Equal(1, item.BatchJob.SucceededCount);
        Assert.NotNull(item.BatchJob.CompletedAt);
        Assert.NotNull(item.BatchJob.RemoteCleanedAt);
        Assert.Empty(_host.Gemini.Files);
        Assert.Empty(_host.Gemini.Jobs);

        _host.Gemini.Calls.Clear();
        Assert.False(await _host.TickAsync());
        Assert.Empty(_host.Gemini.Calls);
    }

    [Theory]
    [InlineData(AiBatchJobStatus.Succeeded, "Gemini returned no result")]
    [InlineData(AiBatchJobStatus.Expired, "expired")]
    [InlineData(AiBatchJobStatus.Failed, "failed")]
    public async Task ItemWithoutAResult_FailsItsTaskThroughTheExistingFailurePath(string jobStatus, string reason)
    {
        var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
        _host.Gemini.Answer = _ => null;
        _host.Gemini.State = new(jobStatus, jobStatus == AiBatchJobStatus.Succeeded ? "files/batch-out" : null);

        await _host.TickAsync();

        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.Failed, hero.Status);
        Assert.Contains(reason, hero.ErrorMessage);
        Assert.Equal(WorkflowStatus.Paused, hero.Instance.Status);
        Assert.Equal(TaskStatus.Waiting, (await _host.TaskAsync(capture.SyncTaskId)).Status);
        Assert.Equal(AiBatchItemStatus.Failed, (await _host.ItemAsync(itemId)).Status);
        Assert.NotNull((await _host.ItemAsync(itemId)).BatchJob.RemoteCleanedAt);
    }

    [Fact]
    public async Task OneBadResult_DoesNotAffectTheRestOfTheBatch()
    {
        var first = await _host.AddCaptureAsync();
        var second = await _host.AddCaptureAsync();
        var bad = (await _host.EnqueueAsync(HeroRequest(first)))!.ItemId;
        var good = (await _host.EnqueueAsync(HeroRequest(second)))!.ItemId;
        await _host.FlushAsync();
        await _host.TickAsync();
        _host.Results.Respond = (item, _) => item.Id == bad ? throw new IOException("Disk is full") : BatchItemOutcome.Succeeded();
        _host.Gemini.Complete();

        await _host.TickAsync();

        var failed = await _host.ItemAsync(bad);
        Assert.Equal(AiBatchItemStatus.Failed, failed.Status);
        Assert.Equal("Disk is full", failed.ErrorMessage);
        Assert.Equal(AiBatchItemStatus.Succeeded, (await _host.ItemAsync(good)).Status);
        Assert.Equal(AiBatchJobStatus.PartiallySucceeded, failed.BatchJob.Status);
        Assert.Equal((1, 1), (failed.BatchJob.SucceededCount, failed.BatchJob.FailedCount));
    }

    [Fact]
    public async Task PromotedCapture_DiscardsItsLateBatchResult()
    {
        var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
        Assert.Equal(AiBatchPromotionStatus.Promoted, (await _host.PromoteAsync(capture.InstanceId)).Status);
        _host.Gemini.Complete();

        await _host.TickAsync();

        Assert.Empty(_host.Results.Handled);
        Assert.Equal(AiBatchItemStatus.PromotedLive, (await _host.ItemAsync(itemId)).Status);
        Assert.Equal(TaskStatus.Pending, (await _host.TaskAsync(capture.HeroTaskId)).Status);
        Assert.Empty(_host.Gemini.Jobs);
    }

    [Fact]
    public async Task PromotionRacingTheResult_HasExactlyOneWinner()
    {
        for (var attempt = 0; attempt < 5; attempt++)
        {
            _host.Gemini.State = new(AiBatchJobStatus.Submitted);
            var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
            _host.Results.Handled.Clear();
            _host.Gemini.Complete();

            var promotion = _host.PromoteAsync(capture.InstanceId);
            await Task.WhenAll(promotion, _host.TickAsync());

            var promoted = (await promotion).Status == AiBatchPromotionStatus.Promoted;
            Assert.Equal(promoted ? AiBatchItemStatus.PromotedLive : AiBatchItemStatus.Succeeded, (await _host.ItemAsync(itemId)).Status);
            Assert.Equal(promoted ? TaskStatus.Pending : TaskStatus.Completed, (await _host.TaskAsync(capture.HeroTaskId)).Status);
            Assert.Equal(promoted ? 0 : 1, _host.Results.Handled.Count);
        }
    }

    [Fact]
    public async Task PromotionDuringUpload_IsNotUndoneBySubmission()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var itemId = (await _host.EnqueueAsync(HeroRequest(capture)))!.ItemId;
        await _host.FlushAsync();
        _host.Gemini.BeforeCall = async call =>
        {
            if (call == "create") await _host.PromoteAsync(capture.InstanceId);
        };

        await _host.TickAsync();

        Assert.Equal(AiBatchItemStatus.PromotedLive, (await _host.ItemAsync(itemId)).Status);
        Assert.Equal(TaskStatus.Pending, (await _host.TaskAsync(capture.HeroTaskId)).Status);
    }

    [Fact]
    public async Task BucketWhoseItemsWereAllPromoted_ClosesWithoutCallingGemini()
    {
        var capture = await _host.AddCaptureAsync();
        await _host.EnqueueAsync(HeroRequest(capture));
        await _host.PromoteAsync(capture.InstanceId);
        _host.Clock.UtcNow = Start.AddMinutes(10);

        Assert.False(await _host.TickAsync());

        Assert.Empty(_host.Gemini.Calls);
        Assert.Equal(AiBatchJobStatus.Cancelled, (await _host.JobsAsync()).Single().Status);
    }

    [Fact]
    public async Task RestartDuringSubmission_ReturnsTheBucketAfterFiveMinutesAndRemovesTheOrphanedUpload()
    {
        var capture = await _host.AddCaptureAsync();
        var itemId = (await _host.EnqueueAsync(HeroRequest(capture)))!.ItemId;
        _host.Gemini.Files.Add("files/orphan");
        await _host.QueryAsync(db => db.AiBatchJobs.ExecuteUpdateAsync(x => x
            .SetProperty(j => j.Status, AiBatchJobStatus.Submitting)
            .SetProperty(j => j.InputFileName, "files/orphan")));

        _host.Clock.UtcNow = Start.AddMinutes(5);
        Assert.True(await _host.TickAsync());
        Assert.Empty(_host.Gemini.Calls);

        _host.Clock.UtcNow = Start.AddMinutes(5).AddSeconds(1);
        await _host.TickAsync();

        var item = await _host.ItemAsync(itemId);
        Assert.Equal(AiBatchItemStatus.Submitted, item.Status);
        Assert.Equal(AiBatchJobStatus.Submitted, item.BatchJob.Status);
        Assert.DoesNotContain("files/orphan", _host.Gemini.Files);
        Assert.Single(_host.Gemini.Sent);
    }

    [Theory]
    [InlineData("upload")]
    [InlineData("create")]
    public async Task ProviderOutageDuringSubmission_KeepsTheWorkAndRetriesLater(string failingCall)
    {
        var capture = await _host.AddCaptureAsync();
        var itemId = (await _host.EnqueueAsync(HeroRequest(capture)))!.ItemId;
        await _host.FlushAsync();
        _host.Gemini.BeforeCall = call => call == failingCall
            ? throw new HttpRequestException("high demand", null, HttpStatusCode.ServiceUnavailable)
            : Task.CompletedTask;

        Assert.True(await _host.TickAsync());

        var waiting = await _host.ItemAsync(itemId);
        Assert.Equal(AiBatchItemStatus.Queued, waiting.Status);
        Assert.Equal(AiBatchJobStatus.Collecting, waiting.BatchJob.Status);
        Assert.Equal(Start.AddMinutes(5), waiting.BatchJob.FlushAfterUtc);
        Assert.Null(waiting.BatchJob.InputFileName);
        Assert.Empty(_host.Gemini.Files);

        _host.Gemini.BeforeCall = _ => Task.CompletedTask;
        _host.Clock.UtcNow = Start.AddMinutes(5);
        await _host.TickAsync();
        Assert.Equal(AiBatchItemStatus.Submitted, (await _host.ItemAsync(itemId)).Status);
    }

    [Fact]
    public async Task ProviderOutageLongerThanADay_FailsTheWorkInsteadOfWaitingForever()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.EnqueueAsync(HeroRequest(capture));
        _host.Gemini.BeforeCall = _ => throw new HttpRequestException("high demand", null, HttpStatusCode.ServiceUnavailable);
        _host.Clock.UtcNow = Start.AddHours(24);

        await _host.TickAsync();

        Assert.Equal(TaskStatus.Failed, (await _host.TaskAsync(capture.HeroTaskId)).Status);
    }

    [Fact]
    public async Task RejectedSubmission_FailsTheWorkImmediately()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var itemId = (await _host.EnqueueAsync(HeroRequest(capture)))!.ItemId;
        await _host.FlushAsync();
        _host.Gemini.BeforeCall = call => call == "create"
            ? throw new HttpRequestException("API key not valid", null, HttpStatusCode.BadRequest)
            : Task.CompletedTask;

        await _host.TickAsync();

        var item = await _host.ItemAsync(itemId);
        Assert.Equal(AiBatchItemStatus.Failed, item.Status);
        Assert.Equal(AiBatchJobStatus.Failed, item.BatchJob.Status);
        Assert.Contains("API key not valid", (await _host.TaskAsync(capture.HeroTaskId)).ErrorMessage);
        Assert.Empty(_host.Gemini.Files);
    }

    [Fact]
    public async Task FailedCleanup_IsRetriedWithoutIngestingTwice()
    {
        var (_, itemId) = await _host.AddSubmittedCaptureAsync();
        _host.Gemini.Complete();
        _host.Gemini.BeforeCall = call => call == "delete-job"
            ? throw new HttpRequestException("busy", null, HttpStatusCode.ServiceUnavailable)
            : Task.CompletedTask;

        Assert.True(await _host.TickAsync());
        Assert.Null((await _host.ItemAsync(itemId)).BatchJob.RemoteCleanedAt);

        _host.Gemini.BeforeCall = _ => Task.CompletedTask;
        Assert.False(await _host.TickAsync());
        Assert.NotNull((await _host.ItemAsync(itemId)).BatchJob.RemoteCleanedAt);
        Assert.Single(_host.Results.Handled);
    }

    [Fact]
    public async Task InterruptedIngestion_ResumesWithTheRemainingItems()
    {
        var first = (await _host.EnqueueAsync(HeroRequest(await _host.AddCaptureAsync())))!.ItemId;
        var second = (await _host.EnqueueAsync(HeroRequest(await _host.AddCaptureAsync())))!.ItemId;
        await _host.FlushAsync();
        await _host.TickAsync();
        _host.Gemini.Complete();
        var keyOfFirst = _host.Gemini.Sent[0].Key;
        _host.Gemini.Answer = x => x.Key == keyOfFirst ? new(x.Key) { Image = [1] } : throw new IOException("Connection reset");

        Assert.True(await _host.TickAsync());
        Assert.Single(_host.Results.Handled);

        _host.Gemini.Answer = x => new(x.Key) { Image = [1] };
        Assert.False(await _host.TickAsync());

        Assert.Equal(2, _host.Results.Handled.Count);
        Assert.Equal(AiBatchItemStatus.Succeeded, (await _host.ItemAsync(first)).Status);
        Assert.Equal(AiBatchItemStatus.Succeeded, (await _host.ItemAsync(second)).Status);
    }

    [Fact]
    public async Task RemoteJobThatDisappeared_FailsItsItems()
    {
        var (capture, _) = await _host.AddSubmittedCaptureAsync();
        _host.Gemini.BeforeCall = call => call == "get"
            ? throw new HttpRequestException("gone", null, HttpStatusCode.NotFound)
            : Task.CompletedTask;

        await _host.TickAsync();

        Assert.Equal(TaskStatus.Failed, (await _host.TaskAsync(capture.HeroTaskId)).Status);
        Assert.Equal(AiBatchJobStatus.Expired, (await _host.JobsAsync()).Single().Status);
    }

    [Fact]
    public async Task RemoteJobStillUnfinishedAfterFilesExpire_FailsItsItems()
    {
        var (capture, _) = await _host.AddSubmittedCaptureAsync();
        _host.Clock.UtcNow = Start.AddHours(48);

        await _host.TickAsync();

        Assert.Equal(TaskStatus.Failed, (await _host.TaskAsync(capture.HeroTaskId)).Status);
        Assert.Equal(AiBatchJobStatus.Expired, (await _host.JobsAsync()).Single().Status);
    }

    [Fact]
    public async Task TaskStillExecuting_KeepsItsResultForTheNextTick()
    {
        var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
        _host.Gemini.Complete();
        await _host.InScopeAsync(async services =>
        {
            var db = services.GetRequiredService<RecipeApi.Data.RecipeDbContext>();
            await using var executing = await WorkflowExecutionLease.EnterAsync(db, capture.HeroTaskId, wait: false, CancellationToken.None);
            Assert.True(await _host.TickAsync());
        });
        Assert.Equal(AiBatchItemStatus.Submitted, (await _host.ItemAsync(itemId)).Status);
        Assert.Empty(_host.Results.Handled);

        Assert.False(await _host.TickAsync());
        Assert.Equal(TaskStatus.Completed, (await _host.TaskAsync(capture.HeroTaskId)).Status);
    }

    [Fact]
    public async Task TaskAlreadySettledElsewhere_SupersedesItsResult()
    {
        var (capture, itemId) = await _host.AddSubmittedCaptureAsync();
        await _host.QueryAsync(db => db.WorkflowTasks.Where(x => x.TaskId == capture.HeroTaskId)
            .ExecuteUpdateAsync(x => x.SetProperty(t => t.Status, TaskStatus.Failed)));
        _host.Gemini.Complete();

        await _host.TickAsync();

        Assert.Empty(_host.Results.Handled);
        Assert.Equal(AiBatchItemStatus.Superseded, (await _host.ItemAsync(itemId)).Status);
    }

    [Fact]
    public async Task FollowUpNotification_RunsAfterTheResultIsCommitted()
    {
        var (_, itemId) = await _host.AddSubmittedCaptureAsync();
        string? observed = null;
        _host.Results.Respond = (_, _) => BatchItemOutcome.Succeeded() with
        {
            AfterCommit = async _ => observed = (await _host.ItemAsync(itemId)).Status
        };
        _host.Gemini.Complete();

        await _host.TickAsync();

        Assert.Equal(AiBatchItemStatus.Succeeded, observed);
    }

    [Fact]
    public async Task EmbeddingWork_NeedsNoUploadOrWorkflowTask()
    {
        var embeddings = new RecordingBatchResultHandler(AiBatchJobKind.Embeddings);
        await using var host = await CreateAsync(services =>
        {
            services.RemoveAll<IBatchResultHandler>();
            services.AddSingleton<IBatchResultHandler>(embeddings);
        });
        var itemId = (await host.EnqueueAsync(EmbeddingRequest((await host.AddCaptureAsync()).RecipeId)))!.ItemId;
        host.Clock.UtcNow = Start.AddSeconds(60);
        await host.TickAsync();
        host.Gemini.Answer = x => new(x.Key) { Embedding = [0.5f] };
        host.Gemini.Complete();

        Assert.False(await host.TickAsync());

        Assert.Equal(["create", "get", "read-embeddings", "delete-job"], host.Gemini.Calls);
        Assert.Equal([0.5f], Assert.Single(embeddings.Handled).Embedding!);
        Assert.Equal(AiBatchItemStatus.Succeeded, (await host.ItemAsync(itemId)).Status);
    }

    [Fact]
    public async Task DemoMode_LeavesTheProviderUntouched()
    {
        await using var demo = await CreateAsync(demo: true);
        var capture = await demo.AddCaptureAsync();
        await demo.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        demo.Clock.UtcNow = Start.AddHours(1);

        Assert.False(await demo.TickAsync());
        Assert.Empty(demo.Gemini.Calls);
    }

    [Fact]
    public async Task OverlappingTicks_SubmitABucketOnce()
    {
        await _host.EnqueueAsync(HeroRequest(await _host.AddCaptureAsync()));
        await _host.FlushAsync();

        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => _host.TickAsync()));

        Assert.Single(_host.Gemini.Calls, x => x == "create");
    }
}
