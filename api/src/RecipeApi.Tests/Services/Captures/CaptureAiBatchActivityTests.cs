using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Models;
using RecipeApi.Tests.Services.Ai.Batch;
using Xunit;
using static RecipeApi.Tests.Services.Ai.Batch.AiBatchTestHost;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Captures;

public sealed class CaptureAiBatchActivityTests : IAsyncLifetime
{
    private AiBatchTestHost _host = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _host = await CreateAsync();
        _client = _host.App.CreateAuthenticatedClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _host.DisposeAsync();
    }

    [Theory]
    [InlineData(AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting, "collecting")]
    [InlineData(AiBatchItemStatus.Queued, AiBatchJobStatus.Submitting, "collecting")]
    [InlineData(AiBatchItemStatus.Submitted, AiBatchJobStatus.Running, "submitted")]
    public async Task ParkedCapture_IsListedAsQueuedWithItsSubstate(string itemStatus, string jobStatus, string substate)
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(capture, itemStatus, jobStatus);
        await _host.QueryAsync(db => db.Recipes.ExecuteUpdateAsync(x => x.SetProperty(r => r.ImageCount, 2)));

        var item = Assert.Single(await ActivityAsync());

        Assert.Equal("queued_batch", item.GetProperty("stage").GetString());
        Assert.Equal(substate, item.GetProperty("batchSubstate").GetString());
        Assert.True(item.GetProperty("canProcessNow").GetBoolean());
        Assert.Equal(2, item.GetProperty("imageCount").GetInt32());
        Assert.Equal("generate_hero", item.GetProperty("stepName").GetString());
    }

    [Fact]
    public async Task LiveCapture_IsNotPromotable()
    {
        await _host.AddCaptureAsync(tier: "fast");

        var item = Assert.Single(await ActivityAsync());

        Assert.Equal("preparing", item.GetProperty("stage").GetString());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("batchSubstate").ValueKind);
        Assert.False(item.GetProperty("canProcessNow").GetBoolean());
        Assert.Equal(0, item.GetProperty("imageCount").GetInt32());
    }

    [Fact]
    public async Task FailedCapture_OutranksItsQueuedBatchItem()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.Failed);
        await _host.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        await _host.QueryAsync(db => db.WorkflowInstances.ExecuteUpdateAsync(x => x.SetProperty(i => i.Status, WorkflowStatus.Paused)));

        var item = Assert.Single(await ActivityAsync());

        Assert.Equal("failed", item.GetProperty("stage").GetString());
        Assert.False(item.GetProperty("canProcessNow").GetBoolean());
    }

    [Fact]
    public async Task QueuedCaptures_AreListedAfterActiveOnes()
    {
        var queued = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(queued, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        _host.Clock.UtcNow = Start.AddMinutes(-5);
        var active = await _host.AddCaptureAsync();

        Assert.Equal([active.InstanceId, queued.InstanceId], (await ActivityAsync()).Select(x => x.GetProperty("id").GetGuid()));
    }

    [Fact]
    public async Task ProcessNow_MovesTheCaptureFromQueuedToPreparing()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.AddItemAsync(capture, AiBatchItemStatus.Submitted, AiBatchJobStatus.Running);

        using var response = await _client.PostAsync($"/api/captures/{capture.InstanceId}/process-now", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var data = await ReadDataAsync(response);
        Assert.True(data.GetProperty("promoted").GetBoolean());
        Assert.Equal(capture.InstanceId, data.GetProperty("workflowInstanceId").GetGuid());
        Assert.Equal(capture.RecipeId, data.GetProperty("recipeId").GetGuid());
        Assert.Equal("preparing", Assert.Single(await ActivityAsync()).GetProperty("stage").GetString());

        using var repeated = await _client.PostAsync($"/api/captures/{capture.InstanceId}/process-now", null);
        Assert.Equal(HttpStatusCode.Conflict, repeated.StatusCode);
        Assert.Contains("NOT_QUEUED_BATCH", await repeated.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task ProcessNow_ForAnUnknownCapture_IsNotFound()
    {
        using var response = await _client.PostAsync($"/api/captures/{Guid.NewGuid()}/process-now", null);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Flush_ReportsWhatItSealedAndIsSafeToRepeat()
    {
        await _host.EnqueueAsync(HeroRequest(await _host.AddCaptureAsync()));
        await _host.EnqueueAsync(HeroRequest(await _host.AddCaptureAsync()));

        foreach (var (buckets, items) in new[] { (1, 2), (0, 0) })
        {
            using var response = await _client.PostAsync("/api/captures/batch/flush", null);
            Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
            var data = await ReadDataAsync(response);
            Assert.Equal(buckets, data.GetProperty("flushedBuckets").GetInt32());
            Assert.Equal(items, data.GetProperty("flushedItems").GetInt32());
        }
    }

    [Fact]
    public async Task DemoMode_RefusesBothActions()
    {
        await using var demo = await CreateAsync(demo: true);
        var capture = await demo.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var itemId = await demo.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        using var client = demo.App.CreateAuthenticatedClient();

        using var promotion = await client.PostAsync($"/api/captures/{capture.InstanceId}/process-now", null);
        using var flush = await client.PostAsync("/api/captures/batch/flush", null);

        Assert.Equal(HttpStatusCode.Forbidden, promotion.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, flush.StatusCode);
        Assert.Equal(AiBatchItemStatus.Queued, (await demo.ItemAsync(itemId)).Status);
    }

    private async Task<List<JsonElement>> ActivityAsync()
    {
        using var response = await _client.GetAsync("/api/captures/activity");
        return (await ReadDataAsync(response)).GetProperty("items").EnumerateArray().ToList();
    }

    private static async Task<JsonElement> ReadDataAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data");
}
