using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public class ManagementSyncControllerTests
{
    [Fact]
    public async Task SyncToDisk_EnqueuesSyncToDiskWorkflow_AndReturns202()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        factory.WorkflowOrchestratorMock
            .Setup(o => o.TriggerAsync("sync-to-disk", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
            .ReturnsAsync(new WorkflowInstance { Id = instanceId, WorkflowId = "sync-to-disk", Status = WorkflowStatus.Pending });

        using var client = factory.CreateClient();
        var response = await client.PostAsync("/api/management/sync/to-disk", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Sync to disk task enqueued.", body.GetProperty("message").GetString());
        Assert.Equal(instanceId, body.GetProperty("taskId").GetGuid());
    }

    [Fact]
    public async Task SyncFromDisk_EnqueuesSyncFromDiskWorkflow_AndReturns202()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        factory.WorkflowOrchestratorMock
            .Setup(o => o.TriggerAsync("sync-from-disk", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
            .ReturnsAsync(new WorkflowInstance { Id = instanceId, WorkflowId = "sync-from-disk", Status = WorkflowStatus.Pending });

        using var client = factory.CreateClient();
        var response = await client.PostAsync("/api/management/sync/from-disk", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Sync from disk task enqueued.", body.GetProperty("message").GetString());
        Assert.Equal(instanceId, body.GetProperty("taskId").GetGuid());
    }

    [Theory]
    [InlineData("/api/management/disaster-recovery")]
    [InlineData("/api/management/backup")]
    [InlineData("/api/management/seed")]
    public async Task RetiredManagementRoutes_Return404(string path)
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();

        var response = await client.PostAsync(path, null);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Status_SelectsNewestSyncToDiskWorkflow()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;
            db.WorkflowInstances.Add(new WorkflowInstance
            {
                Id = instanceId,
                WorkflowId = "sync-to-disk",
                Status = WorkflowStatus.Completed,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();
        }

        using var client = factory.CreateClient();
        var response = await client.GetAsync("/api/management/status");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(instanceId, body.GetProperty("workflowId").GetGuid());
        Assert.Equal("sync-to-disk", body.GetProperty("workflowType").GetString());
    }
}
