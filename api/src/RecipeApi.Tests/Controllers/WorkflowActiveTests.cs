using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public class WorkflowActiveTests
{
    [Fact]
    public async Task GetActive_ReportsTaskCountForEachActiveInstance()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var instanceId = Guid.NewGuid();
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var instance = new WorkflowInstance { Id = instanceId, WorkflowId = "active", Status = WorkflowStatus.Processing };
            db.WorkflowInstances.Add(instance);
            for (var i = 0; i < 3; i++)
            {
                db.WorkflowTasks.Add(new WorkflowTask
                {
                    Instance = instance,
                    InstanceId = instanceId,
                    TaskName = $"task-{i}",
                    ProcessorName = "active"
                });
            }
            await db.SaveChangesAsync();
        }

        using var client = app.CreateAuthenticatedClient();
        var response = await client.GetFromJsonAsync<JsonElement>("/api/workflows/active");

        var summary = Assert.Single(response.GetProperty("data").EnumerateArray());
        Assert.Equal(3, summary.GetProperty("taskCount").GetInt32());
    }
}
