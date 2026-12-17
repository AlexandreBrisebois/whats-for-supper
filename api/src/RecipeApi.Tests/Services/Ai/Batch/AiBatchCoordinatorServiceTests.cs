using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai.Batch;
using Xunit;
using static RecipeApi.Tests.Services.Ai.Batch.AiBatchTestHost;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchCoordinatorServiceTests : IAsyncLifetime
{
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await CreateAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task DeferredCaptures_ShareOneBucketWhoseQuietWindowSlides()
    {
        var first = await EnqueueHeroAsync(await _host.AddCaptureAsync());
        Assert.Equal(Start.AddMinutes(10), (await _host.ItemAsync(first)).BatchJob.FlushAfterUtc);

        _host.Clock.UtcNow = Start.AddMinutes(8);
        var second = await _host.ItemAsync(await EnqueueHeroAsync(await _host.AddCaptureAsync()));

        Assert.Equal((await _host.ItemAsync(first)).BatchJobId, second.BatchJobId);
        Assert.Equal(Start.AddMinutes(18), second.BatchJob.FlushAfterUtc);
        Assert.Equal(2, second.BatchJob.ItemCount);
    }

    [Fact]
    public async Task ContinuousScanning_StillFlushesThirtyMinutesAfterTheFirstCapture()
    {
        Guid last = default;
        for (var minute = 0; minute <= 27; minute += 9)
        {
            _host.Clock.UtcNow = Start.AddMinutes(minute);
            last = await EnqueueHeroAsync(await _host.AddCaptureAsync());
        }

        Assert.Single(await _host.JobsAsync());
        Assert.Equal(Start.AddMinutes(30), (await _host.ItemAsync(last)).BatchJob.FlushAfterUtc);
    }

    [Fact]
    public async Task BulkWork_FlushesAfterSixtySecondsOfQuiet()
    {
        var first = await _host.AddCaptureAsync();
        await _host.EnqueueAsync(EmbeddingRequest(first.RecipeId));
        _host.Clock.UtcNow = Start.AddSeconds(50);
        await _host.EnqueueAsync(EmbeddingRequest((await _host.AddCaptureAsync()).RecipeId));

        var job = Assert.Single(await _host.JobsAsync());
        Assert.Equal(Start.AddSeconds(110), job.FlushAfterUtc);
        Assert.Equal(2, job.ItemCount);
    }

    [Fact]
    public async Task ElapsedBucket_IsNotReopenedByLaterWork()
    {
        await EnqueueHeroAsync(await _host.AddCaptureAsync());
        _host.Clock.UtcNow = Start.AddMinutes(10);
        await EnqueueHeroAsync(await _host.AddCaptureAsync());

        var jobs = await _host.JobsAsync();
        Assert.Equal([1, 1], jobs.Select(x => x.ItemCount));
        Assert.Equal(Start.AddMinutes(10), jobs[0].FlushAfterUtc);
    }

    [Fact]
    public async Task DifferentKindsAndProfiles_NeverShareABucket()
    {
        var capture = await _host.AddCaptureAsync();
        await EnqueueHeroAsync(capture);
        await _host.EnqueueAsync(EmbeddingRequest(capture.RecipeId));
        var regeneration = await _host.AddCaptureAsync(workflowId: "recipe-hero-regeneration");
        await _host.EnqueueAsync(HeroRequest(regeneration) with { CoalescingProfile = AiBatchCoalescingProfile.Bulk });

        Assert.Equal(3, (await _host.JobsAsync()).Count);
    }

    [Fact]
    public async Task HundredthItem_SealsTheBucket()
    {
        var first = await EnqueueHeroAsync(await _host.AddCaptureAsync());
        await _host.QueryAsync(db => db.AiBatchJobs.ExecuteUpdateAsync(x => x.SetProperty(j => j.ItemCount, 99)));
        _host.Clock.UtcNow = Start.AddMinutes(1);

        await EnqueueHeroAsync(await _host.AddCaptureAsync());
        var overflow = await _host.ItemAsync(await EnqueueHeroAsync(await _host.AddCaptureAsync()));

        var full = (await _host.ItemAsync(first)).BatchJob;
        Assert.Equal(100, full.ItemCount);
        Assert.Equal(Start.AddMinutes(1), full.FlushAfterUtc);
        Assert.NotEqual(full.Id, overflow.BatchJobId);
    }

    [Fact]
    public async Task FortyMegabytesOfPhotos_SealsTheBucketWithoutStoringTheImages()
    {
        var capture = await _host.AddCaptureAsync();
        await _host.InScopeAsync(async services =>
        {
            using var image = new MemoryStream(new byte[21 * 1024 * 1024]);
            await services.GetRequiredService<IRecipeStore>().SaveOriginalImageAsync(capture.RecipeId, 0, "image/jpeg", image);
        });
        var other = await _host.AddCaptureAsync();
        await _host.InScopeAsync(async services =>
        {
            using var image = new MemoryStream(new byte[21 * 1024 * 1024]);
            await services.GetRequiredService<IRecipeStore>().SaveOriginalImageAsync(other.RecipeId, 0, "image/jpeg", image);
        });

        var first = await _host.EnqueueAsync(HeroRequest(capture) with { OriginalImageIndex = 0 });
        Assert.Equal(Start.AddMinutes(10), (await _host.JobsAsync()).Single().FlushAfterUtc);
        await _host.EnqueueAsync(HeroRequest(other) with { OriginalImageIndex = 0 });

        Assert.Equal(Start, (await _host.JobsAsync()).Single().FlushAfterUtc);
        Assert.InRange((await _host.ItemAsync(first!.ItemId)).RequestPayload.Length, 1, 200);
    }

    [Fact]
    public async Task RepeatedEnqueueForTheSameTask_ReturnsTheOpenItem()
    {
        var capture = await _host.AddCaptureAsync();
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => _host.EnqueueAsync(HeroRequest(capture))));

        Assert.Single(results.Select(x => x!.ItemId).Distinct());
        Assert.Equal(1, (await _host.JobsAsync()).Single().ItemCount);
    }

    [Fact]
    public async Task ConcurrentCaptures_OpenOneBucketAndCountEveryItem()
    {
        var captures = new List<BatchCapture>();
        for (var i = 0; i < 12; i++) captures.Add(await _host.AddCaptureAsync());

        await Task.WhenAll(captures.Select(x => _host.EnqueueAsync(HeroRequest(x))));

        Assert.Equal(12, Assert.Single(await _host.JobsAsync()).ItemCount);
        Assert.Equal(12, await _host.QueryAsync(db => db.AiBatchJobItems.CountAsync()));
    }

    [Fact]
    public async Task NewerContent_SupersedesTheQueuedVersionOfTheSameRecipe()
    {
        var recipeId = (await _host.AddCaptureAsync()).RecipeId;
        var stale = await _host.EnqueueAsync(EmbeddingRequest(recipeId, "old"));
        var repeated = await _host.EnqueueAsync(EmbeddingRequest(recipeId, "old"));
        var current = await _host.EnqueueAsync(EmbeddingRequest(recipeId, "new"));

        Assert.Equal(stale, repeated);
        Assert.Equal(AiBatchItemStatus.Superseded, (await _host.ItemAsync(stale!.ItemId)).Status);
        Assert.Equal(AiBatchItemStatus.Queued, (await _host.ItemAsync(current!.ItemId)).Status);
    }

    [Fact]
    public async Task LiveWorkflow_IsNotDeferred()
    {
        var capture = await _host.AddCaptureAsync(tier: CapturePace.Fast);

        Assert.Null(await _host.EnqueueAsync(HeroRequest(capture)));
        Assert.Empty(await _host.JobsAsync());
    }

    [Fact]
    public async Task DemoMode_NeverQueuesProviderWork()
    {
        await using var demo = await CreateAsync(demo: true);
        var capture = await demo.AddCaptureAsync();

        await Assert.ThrowsAsync<DemoAiUnavailableException>(() => demo.EnqueueAsync(HeroRequest(capture)));
        Assert.Empty(await demo.JobsAsync());
    }

    [Fact]
    public async Task Flush_SealsWaitingBucketsOnce()
    {
        Assert.Equal(new(0, 0), await _host.FlushAsync());
        var capture = await _host.AddCaptureAsync();
        await EnqueueHeroAsync(capture);
        await EnqueueHeroAsync(await _host.AddCaptureAsync());
        await _host.EnqueueAsync(EmbeddingRequest(capture.RecipeId));

        Assert.Equal(new(2, 3), await _host.FlushAsync());
        Assert.Equal(new(0, 0), await _host.FlushAsync());

        Assert.All(await _host.JobsAsync(), x =>
        {
            Assert.Equal(AiBatchJobStatus.Collecting, x.Status);
            Assert.Equal(Start, x.FlushAfterUtc);
        });
    }

    [Theory]
    [InlineData(AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting)]
    [InlineData(AiBatchItemStatus.Submitted, AiBatchJobStatus.Running)]
    public async Task Promotion_MovesTheParkedTaskToTheLiveQueue(string itemStatus, string jobStatus)
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var itemId = await _host.AddItemAsync(capture, itemStatus, jobStatus);

        var promoted = await _host.PromoteAsync(capture.InstanceId);

        Assert.Equal(new(AiBatchPromotionStatus.Promoted, capture.RecipeId), promoted);
        Assert.Equal(AiBatchItemStatus.PromotedLive, (await _host.ItemAsync(itemId)).Status);
        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.Pending, hero.Status);
        Assert.Null(hero.ScheduledAt);
        Assert.Contains("\"executionTier\": \"fast\"", hero.Instance.Parameters);
        Assert.Contains(capture.RecipeId.ToString(), hero.Instance.Parameters);
        Assert.Null(await _host.EnqueueAsync(HeroRequest(capture)));
    }

    [Fact]
    public async Task ConcurrentPromotions_PromoteExactlyOnce()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);

        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => _host.PromoteAsync(capture.InstanceId)));

        Assert.Single(results, x => x.Status == AiBatchPromotionStatus.Promoted);
        Assert.Equal(4, results.Count(x => x.Status == AiBatchPromotionStatus.NotPromotable));
    }

    [Fact]
    public async Task Promotion_LeavesOtherRecipesAndUnrelatedWorkQueued()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        var other = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var otherItem = await _host.AddItemAsync(other, AiBatchItemStatus.Queued, AiBatchJobStatus.Submitting);

        await _host.PromoteAsync(capture.InstanceId);

        Assert.Equal(AiBatchItemStatus.Queued, (await _host.ItemAsync(otherItem)).Status);
        Assert.Equal(TaskStatus.WaitingForBatch, (await _host.TaskAsync(other.HeroTaskId)).Status);
    }

    [Theory]
    [InlineData(WorkflowStatus.Paused)]
    [InlineData(WorkflowStatus.Failed)]
    [InlineData(WorkflowStatus.Completed)]
    public async Task InactiveCapture_IsNotPromotable(WorkflowStatus status)
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        await _host.QueryAsync(db => db.WorkflowInstances.ExecuteUpdateAsync(x => x.SetProperty(i => i.Status, status)));

        Assert.Equal(AiBatchPromotionStatus.NotPromotable, (await _host.PromoteAsync(capture.InstanceId)).Status);
    }

    [Fact]
    public async Task UnknownOrNonCaptureWorkflow_IsNotFound()
    {
        var regeneration = await _host.AddCaptureAsync(workflowId: "recipe-hero-regeneration");

        Assert.Equal(AiBatchPromotionStatus.NotFound, (await _host.PromoteAsync(Guid.NewGuid())).Status);
        Assert.Equal(AiBatchPromotionStatus.NotFound, (await _host.PromoteAsync(regeneration.InstanceId)).Status);
    }

    private async Task<Guid> EnqueueHeroAsync(BatchCapture capture)
    {
        var result = await _host.EnqueueAsync(HeroRequest(capture));
        Assert.NotNull(result);
        return result.ItemId;
    }
}
