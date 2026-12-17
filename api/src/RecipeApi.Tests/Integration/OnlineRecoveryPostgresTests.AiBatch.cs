using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Integration;

public partial class OnlineRecoveryPostgresTests
{
    [PostgresTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AiBatch_RestoreClearsProviderHandlesFailsParkedWorkAndKeepsCapturePace(bool demo)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recovery = scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>();
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Chili", AddedBy = app.DefaultFamilyMemberId };
        db.Recipes.Add(recipe);
        db.FamilySettings.Add(new FamilySetting
        {
            Id = Guid.NewGuid(),
            Key = "capture_pace",
            Value = JsonSerializer.SerializeToElement(new { pace = "economy" })
        });
        await db.SaveChangesAsync();
        await scope.ServiceProvider.GetRequiredService<IRecipeStore>().WriteInfoAsync(new RecipeInfo
        {
            Id = recipe.Id,
            Name = recipe.Name,
            AddedBy = app.DefaultFamilyMemberId,
            FinishedDishImageIndex = -1
        });
        var snapshot = demo
            ? await recovery.CaptureDemoAsync(CancellationToken.None)
            : await recovery.CaptureAsync(CancellationToken.None);
        var taskId = await SeedParkedBatchAsync(db, recipe);

        if (demo) await recovery.RestoreDemoAsync(null, CancellationToken.None);
        else await recovery.RestoreExactAsync(snapshot.SnapshotId!.Value, CancellationToken.None);

        db.ChangeTracker.Clear();
        Assert.Empty(await db.AiBatchJobs.ToListAsync());
        Assert.Empty(await db.AiBatchJobItems.ToListAsync());
        Assert.Equal(TaskStatus.Failed, (await db.WorkflowTasks.SingleAsync(x => x.TaskId == taskId)).Status);
        var pace = await db.FamilySettings.SingleAsync(x => x.Key == "capture_pace");
        Assert.Equal("economy", pace.Value.GetProperty("pace").GetString());
    }

    private static async Task<Guid> SeedParkedBatchAsync(RecipeDbContext db, Recipe recipe)
    {
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            TaskName = "generate_hero",
            ProcessorName = "GenerateHero",
            Status = TaskStatus.WaitingForBatch
        };
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-import",
            Status = WorkflowStatus.Processing,
            Parameters = JsonSerializer.Serialize(new { recipeId = recipe.Id }),
            Tasks = [task]
        };
        var job = new AiBatchJob
        {
            Id = Guid.NewGuid(),
            JobKind = AiBatchJobKind.HeroImage,
            CoalescingProfile = AiBatchCoalescingProfile.DeferredCapture,
            ModelId = "models/hero",
            ExternalJobName = "batches/stale",
            Status = AiBatchJobStatus.Submitted,
            FlushAfterUtc = DateTimeOffset.UtcNow
        };
        db.AddRange(instance, job, new AiBatchJobItem
        {
            Id = Guid.NewGuid(),
            BatchJobId = job.Id,
            RecipeId = recipe.Id,
            WorkflowInstanceId = instance.Id,
            WorkflowTaskId = task.TaskId,
            ItemKey = "hero",
            Status = AiBatchItemStatus.Submitted
        });
        await db.SaveChangesAsync();
        return task.TaskId;
    }
}
