using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using YamlDotNet.Serialization;
using YamlDotNet.Serialization.NamingConventions;
using Xunit;

namespace RecipeApi.Tests.Services;

public class RecipeImportLifecycleTests
{
    [Fact]
    public async Task TriggerImport_WithActiveReport_RecordsAttemptStart()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, sourceUrl: "https://example.com/recipe");
        SeedReport(db, recipe.Id);
        await db.SaveChangesAsync();

        var service = new RecipeImportService(db, await ImportOrchestratorAsync(db, recipe));

        var result = await service.TriggerImport(recipe.Id);

        Assert.Equal((await db.WorkflowInstances.SingleAsync()).Id, result);
        var report = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.Reimporting, report.Status);
        Assert.Equal(result, report.LastWorkflowInstanceId);
        Assert.NotNull(report.LastAttemptAt);
        Assert.Null(report.ReimportedAt);
        Assert.Null(report.LastError);
    }

    [Fact]
    public async Task TriggerImport_WithoutActiveReport_DoesNotCreateOne()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        await db.SaveChangesAsync();

        var service = new RecipeImportService(db, await ImportOrchestratorAsync(db, recipe));

        await service.TriggerImport(recipe.Id);

        Assert.Empty(db.RecipeImportReports);
    }

    [Fact]
    public async Task GetImportStatus_ReturnsNewestPhotoOrUrlAttempt()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        var olderPhoto = Workflow("recipe-import", recipe.Id, DateTimeOffset.UtcNow.AddMinutes(-2));
        var newerUrl = Workflow("url-import", recipe.Id, DateTimeOffset.UtcNow.AddMinutes(-1));
        newerUrl.Status = WorkflowStatus.Completed;
        db.WorkflowInstances.AddRange(olderPhoto, newerUrl);
        await db.SaveChangesAsync();
        var service = new RecipeImportService(
            db,
            Mock.Of<IWorkflowOrchestrator>());

        var result = await service.GetImportStatus(recipe.Id);

        Assert.NotNull(result);
        Assert.Equal(nameof(WorkflowStatus.Completed), result.Status);
    }

    [Fact]
    public async Task LifecycleTransitions_AreGuardedAndKeepFailurePrivate()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        SeedReport(db, recipe.Id);
        await db.SaveChangesAsync();
        var service = new RecipeImportReportService(new RecipeApi.Services.SystemClock(), db);
        var olderAttempt = Guid.NewGuid();
        var newerAttempt = Guid.NewGuid();

        await service.MarkAttemptStartedAsync(recipe.Id, olderAttempt);
        await service.MarkAttemptStartedAsync(recipe.Id, newerAttempt);
        await service.MarkSucceededAsync(recipe.Id, olderAttempt);

        var afterStaleSuccess = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.Reimporting, afterStaleSuccess.Status);
        Assert.Equal(newerAttempt, afterStaleSuccess.LastWorkflowInstanceId);

        await service.MarkFailedAsync(
            recipe.Id,
            newerAttempt,
            "extract_recipe",
            $"private failure\n{new string('x', 2500)}");

        var failed = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.ReimportFailed, failed.Status);
        Assert.NotNull(failed.LastError);
        Assert.True(failed.LastError.Length <= 2000);
        Assert.DoesNotContain('\n', failed.LastError);
        Assert.Equal("reported", RecipeImportReportService.ToPublicDto(failed)!.Status);

        var finalAttempt = Guid.NewGuid();
        await service.MarkAttemptStartedAsync(recipe.Id, finalAttempt);
        await service.MarkSucceededAsync(recipe.Id, finalAttempt);

        var succeeded = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.ReadyToReview, succeeded.Status);
        Assert.NotNull(succeeded.ReimportedAt);
        Assert.Null(succeeded.LastError);
    }

    [Fact]
    public async Task DuplicateOnlyAttemptStart_IsCompleteNoOp()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        var originalWorkflow = Guid.NewGuid();
        var originalAttempt = DatabaseSeeds.Now().AddDays(-2);
        var originalSuccess = DatabaseSeeds.Now().AddDays(-1);
        var originalUpdated = DatabaseSeeds.Now().AddHours(-2);
        SeedReport(db, recipe.Id, ["duplicate"]);
        var report = db.RecipeImportReports.Local.Single();
        report.Status = RecipeImportReportStatus.Reported;
        report.LastWorkflowInstanceId = originalWorkflow;
        report.LastAttemptAt = originalAttempt;
        report.ReimportedAt = originalSuccess;
        report.LastError = "keep me";
        report.UpdatedAt = originalUpdated;
        await db.SaveChangesAsync();

        await new RecipeImportReportService(new RecipeApi.Services.SystemClock(), db).MarkAttemptStartedAsync(recipe.Id, Guid.NewGuid());

        report = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.Reported, report.Status);
        Assert.Equal(originalWorkflow, report.LastWorkflowInstanceId);
        Assert.Equal(originalAttempt, report.LastAttemptAt);
        Assert.Equal(originalSuccess, report.ReimportedAt);
        Assert.Equal("keep me", report.LastError);
        Assert.Equal(originalUpdated, report.UpdatedAt);
    }

    [Theory]
    [InlineData(false, RecipeImportReportStatus.ReadyToReview)]
    [InlineData(true, RecipeImportReportStatus.Reported)]
    public async Task MatchingSuccess_BranchesOnPersistedDuplicateReason(
        bool includesDuplicate,
        RecipeImportReportStatus expectedStatus)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        SeedReport(db, recipe.Id, includesDuplicate
            ? ["ingredients", "duplicate"]
            : ["ingredients"]);
        await db.SaveChangesAsync();
        var service = new RecipeImportReportService(new RecipeApi.Services.SystemClock(), db);
        var attempt = Guid.NewGuid();

        await service.MarkAttemptStartedAsync(recipe.Id, attempt);
        await service.MarkSucceededAsync(recipe.Id, attempt);

        var report = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(expectedStatus, report.Status);
        Assert.Equal(includesDuplicate ? 2 : 1, report.Reasons.Length);
        Assert.NotNull(report.ReimportedAt);
        Assert.Null(report.LastError);
    }

    [Fact]
    public async Task MixedFailureAndStaleCompletion_PreserveExistingGuards()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = SeedRecipe(db, imageCount: 1);
        SeedReport(db, recipe.Id, ["steps", "duplicate"]);
        await db.SaveChangesAsync();
        var service = new RecipeImportReportService(new RecipeApi.Services.SystemClock(), db);
        var staleAttempt = Guid.NewGuid();
        var currentAttempt = Guid.NewGuid();

        await service.MarkAttemptStartedAsync(recipe.Id, staleAttempt);
        await service.MarkAttemptStartedAsync(recipe.Id, currentAttempt);
        await service.MarkFailedAsync(recipe.Id, staleAttempt, "stale", "ignored");
        Assert.Equal(RecipeImportReportStatus.Reimporting, (await db.RecipeImportReports.AsNoTracking().SingleAsync()).Status);

        await service.MarkFailedAsync(recipe.Id, currentAttempt, "extract", "failed");
        var failed = await db.RecipeImportReports.AsNoTracking().SingleAsync();
        Assert.Equal(RecipeImportReportStatus.ReimportFailed, failed.Status);
        Assert.Equal(["steps", "duplicate"], failed.Reasons);
    }

    [Theory]
    [InlineData("recipe-import")]
    [InlineData("url-import")]
    public void ImportWorkflow_AppendsReportSuccessAfterRecipeReady(string workflowId)
    {
        var definition = ReadWorkflow(workflowId);

        var transition = Assert.Single(
            definition.Tasks,
            task => task.Processor == "CompleteRecipeImportReport");
        Assert.Equal(["recipe_ready"], transition.DependsOn);
    }

    [Theory]
    [InlineData("recipe-import", "categorize_recipe")]
    [InlineData("url-import", "categorize_recipe")]
    [InlineData("goto-synthesis", "categorize_recipe")]
    [InlineData("recategorize-ingredients", "categorize_ingredients")]
    public void CompletionWorkflow_ReachesRecipeReadyWithoutRetiredHealthProcessors(
        string workflowId,
        string expectedPredecessor)
    {
        var definition = ReadWorkflow(workflowId);

        var ready = Assert.Single(
            definition.Tasks,
            task => task.Processor == "RecipeReady");

        Assert.Equal([expectedPredecessor], ready.DependsOn);
        Assert.Equal("{{ recipeId }}", ready.Payload["recipeId"]);
        Assert.DoesNotContain(
            definition.Tasks,
            task => task.Processor.Contains("health", StringComparison.OrdinalIgnoreCase) ||
                    task.Processor.Contains("dietary", StringComparison.OrdinalIgnoreCase) ||
                    task.Processor.Contains("balance", StringComparison.OrdinalIgnoreCase));
    }

    [Theory]
    [InlineData("recipe-hero-regeneration")]
    [InlineData("index-recipe-search")]
    public void UpdateOnlyWorkflow_DoesNotRepublishRecipeReady(string workflowId)
    {
        var definition = ReadWorkflow(workflowId);

        Assert.DoesNotContain(
            definition.Tasks,
            task => task.Processor == "RecipeReady");
    }

    [Theory]
    [InlineData("recipe-import")]
    [InlineData("url-import")]
    public void ImportWorkflow_ForwardsOptionalRepairSnapshotOnlyToExtraction(string workflowId)
    {
        var definition = ReadWorkflow(workflowId);

        Assert.Contains("repairReasons?", definition.Parameters);
        Assert.Contains("repairNote?", definition.Parameters);

        var extraction = Assert.Single(definition.Tasks, task => task.Processor == "ExtractRecipe");
        Assert.Equal("{{ repairReasons }}", extraction.Payload["repairReasons"]);
        Assert.Equal("{{ repairNote }}", extraction.Payload["repairNote"]);

        Assert.All(
            definition.Tasks.Where(task => task.Processor != "ExtractRecipe"),
            task =>
            {
                Assert.DoesNotContain("repairReasons", task.Payload.Keys);
                Assert.DoesNotContain("repairNote", task.Payload.Keys);
            });
    }

    [Theory]
    [InlineData("goto-synthesis")]
    [InlineData("recategorize-ingredients")]
    public void UnrelatedWorkflow_DoesNotMutateImportReport(string workflowId)
    {
        var definition = ReadWorkflow(workflowId);
        Assert.DoesNotContain(
            definition.Tasks,
            task => task.Processor == "CompleteRecipeImportReport");
    }

    private static async Task<WorkflowOrchestrator> ImportOrchestratorAsync(RecipeDbContext db, Recipe recipe)
    {
        var storage = new InMemoryStorageProvider();
        await new RecipeRepository(storage).SaveInfoAsync(new RecipeInfo
        {
            Id = recipe.Id,
            SourceUrl = recipe.SourceUrl,
            ImageCount = recipe.ImageCount
        }, default);
        var workflowId = recipe.SourceUrl is null ? "recipe-import" : "url-import";
        await storage.SaveAsync("workflows", workflowId + ".yaml", """
            name: synthetic-import
            parameters: [recipeId, url?]
            tasks:
              - name: extract
                processor: ExtractRecipe
                payload:
                  recipeId: "{{recipeId}}"
            """);
        var clock = new SystemClock();
        return new WorkflowOrchestrator(clock, new WorkflowRepository(storage), db);
    }

    private static WorkflowDefinition ReadWorkflow(string workflowId)
    {
        var path = Path.Combine(
            AppContext.BaseDirectory,
            "src",
            "RecipeApi",
            "Workflows",
            $"{workflowId}.yaml");
        var yaml = File.ReadAllText(path);
        return new DeserializerBuilder()
            .WithNamingConvention(UnderscoredNamingConvention.Instance)
            .Build()
            .Deserialize<WorkflowDefinition>(yaml);
    }

    private static Recipe SeedRecipe(
        RecipeDbContext db,
        int imageCount = 0,
        string? sourceUrl = null)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Lifecycle recipe",
            ImageCount = imageCount,
            SourceUrl = sourceUrl,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.Add(recipe);
        return recipe;
    }

    private static void SeedReport(RecipeDbContext db, Guid recipeId, string[]? reasons = null)
    {
        db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = recipeId,
            Reasons = reasons ?? ["ingredients"],
            Note = "Check quantities"
        });
    }

    private static WorkflowInstance Workflow(
        string workflowId,
        Guid recipeId,
        DateTimeOffset createdAt) => new()
        {
            Id = Guid.NewGuid(),
            WorkflowId = workflowId,
            Status = WorkflowStatus.Processing,
            Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
            {
                ["recipeId"] = recipeId.ToString()
            }),
            CreatedAt = createdAt,
            UpdatedAt = createdAt
        };
}
