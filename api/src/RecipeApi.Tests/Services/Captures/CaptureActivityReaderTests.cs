using System.Text.Json;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Captures;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Captures;

public sealed class CaptureActivityReaderTests : IDisposable
{
    private static readonly DateTimeOffset BaseTime = new(2026, 12, 16, 18, 0, 0, TimeSpan.Zero);

    private readonly RecipeDbContext _db = TestDbContextFactory.Create();
    private readonly CaptureActivityReader _reader;

    public CaptureActivityReaderTests() => _reader = new CaptureActivityReader(_db);

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task EmptyHousehold_HasNoActivity()
    {
        Assert.Empty(await _reader.GetActivityAsync());
        Assert.Empty(await _reader.GetActiveFailuresAsync());
    }

    [Fact]
    public async Task Activity_OrdersByStagePriorityThenNewestFirst()
    {
        var paused = AddIndexedRecipe("Paused stew", "ready", "failed", BaseTime.AddMinutes(50));
        var enriching = AddIndexedRecipe("Enriching stew", "ready", "pending", BaseTime.AddMinutes(40));
        var indexing = AddIndexedRecipe("Indexing stew", "pending", "pending", BaseTime.AddMinutes(30));
        var olderPreparing = AddCapture(AddRecipe("Older", isReady: false), updatedAt: BaseTime.AddMinutes(10));
        var newerPreparing = AddCapture(AddRecipe("Newer", isReady: false), updatedAt: BaseTime.AddMinutes(20));
        var failed = AddCapture(AddRecipe("Failed", isReady: false), status: WorkflowStatus.Paused,
            updatedAt: BaseTime, tasks: [Task("extract_recipe", TaskStatus.Failed)]);
        await _db.SaveChangesAsync();

        var items = await _reader.GetActivityAsync();

        Assert.Equal(
            [failed.Id, newerPreparing.Id, olderPreparing.Id, indexing.Id, enriching.Id, paused.Id],
            items.Select(x => x.Id));
        Assert.Equal(
            ["failed", "preparing", "preparing", "indexing", "enriching", "enrichment_paused"],
            items.Select(x => x.Stage));
    }

    [Fact]
    public async Task Activity_ExcludesCompletedAndNonCaptureWorkflows()
    {
        AddCapture(AddRecipe("Done", isReady: true), status: WorkflowStatus.Completed);
        AddCapture(AddRecipe("Other", isReady: false), workflowId: "recipe-hero-regeneration");
        await _db.SaveChangesAsync();

        Assert.Empty(await _reader.GetActivityAsync());
    }

    [Theory]
    [InlineData(WorkflowStatus.Pending, true)]
    [InlineData(WorkflowStatus.Processing, true)]
    [InlineData(WorkflowStatus.Paused, true)]
    [InlineData(WorkflowStatus.Failed, false)]
    public async Task CaptureWithoutFailedTask_IsPreparingUnlessTheWorkflowFailed(WorkflowStatus status, bool listed)
    {
        var capture = AddCapture(AddRecipe("Chili", isReady: false), status: status);
        await _db.SaveChangesAsync();

        var items = await _reader.GetActivityAsync();

        if (!listed)
        {
            Assert.Empty(items);
            return;
        }
        var item = Assert.Single(items);
        Assert.Equal(capture.Id, item.Id);
        Assert.Equal(capture.Id, item.WorkflowInstanceId);
        Assert.Equal("preparing", item.Stage);
        Assert.False(item.IsReady);
        Assert.Null(item.FriendlyReason);
        Assert.Equal(capture.UpdatedAt, item.UpdatedAt);
    }

    [Theory]
    [InlineData(null, null, "indexing")]
    [InlineData("pending", "pending", "indexing")]
    [InlineData("indexing", "pending", "indexing")]
    [InlineData("failed", "pending", "indexing")]
    [InlineData("ready", "pending", "enriching")]
    [InlineData("ready", "indexing", "enriching")]
    [InlineData("ready", "failed", "enrichment_paused")]
    [InlineData("ready", "ready", "indexing")]
    public async Task ReadyCapture_StageFollowsItsSearchDocument(string? index, string? embedding, string expected)
    {
        var recipe = AddRecipe("Chili", isReady: true);
        if (index is not null) AddSearchDocument(recipe, index, embedding!, BaseTime);
        var capture = AddCapture(recipe);
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Equal(capture.Id, item.Id);
        Assert.Equal(expected, item.Stage);
        Assert.True(item.IsReady);
    }

    [Fact]
    public async Task ActiveStep_PrefersNewestProcessingTaskThenOldestPendingTask()
    {
        var processing = AddCapture(AddRecipe("Processing", isReady: false), tasks:
        [
            Task("convert_pdf", TaskStatus.Processing, updatedAt: BaseTime),
            Task("extract_recipe", TaskStatus.Processing, updatedAt: BaseTime.AddMinutes(1), retryCount: 2),
            Task("generate_hero", TaskStatus.Pending)
        ]);
        var pending = AddCapture(AddRecipe("Pending", isReady: false), tasks:
        [
            Task("sync_recipe", TaskStatus.Pending, createdAt: BaseTime.AddMinutes(1)),
            Task("generate_hero", TaskStatus.Pending, createdAt: BaseTime, retryCount: 1)
        ]);
        var waiting = AddCapture(AddRecipe("Waiting", isReady: false), tasks: [Task("sync_recipe", TaskStatus.Waiting)]);
        await _db.SaveChangesAsync();

        var items = (await _reader.GetActivityAsync()).ToDictionary(x => x.Id);

        Assert.Equal(("extract_recipe", "Extracting recipe", 2), Step(items[processing.Id]));
        Assert.Equal(("generate_hero", "Creating photo", 1), Step(items[pending.Id]));
        Assert.Equal((null, null, 0), Step(items[waiting.Id]));

        static (string?, string?, int) Step(CaptureActivityItemDto item) => (item.StepName, item.StepLabel, item.RetryCount);
    }

    [Theory]
    [InlineData("recipe-import", "Captured Recipe", null, "photos", null, "Captured Recipe")]
    [InlineData("recipe-import", "Nana's pie", null, "photos", "Nana's pie", "Nana's pie")]
    [InlineData("recipe-import", null, "https://example.com/pie", "photos", "https://example.com/pie", "https://example.com/pie")]
    [InlineData("url-import", "Captured Recipe", "https://example.com/pie", "url", "https://example.com/pie", "https://example.com/pie")]
    [InlineData("url-import", "Nana's pie", "https://example.com/pie", "url", "https://example.com/pie", "Nana's pie")]
    [InlineData("goto-synthesis", "Creating Recipe...", null, "description", null, "Creating Recipe...")]
    [InlineData("goto-synthesis", "Nana's pie", null, "description", "Nana's pie", "Nana's pie")]
    public async Task UnreadyCapture_TitleAndPreviewFallBackPastPlaceholders(string workflowId, string? name,
        string? sourceUrl, string sourceType, string? preview, string title)
    {
        AddCapture(AddRecipe(name, isReady: false, sourceUrl: sourceUrl), workflowId: workflowId);
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Equal(workflowId, item.SourceWorkflowId);
        Assert.Equal(sourceType, item.SourceType);
        Assert.Equal(preview, item.PreviewText);
        Assert.Equal(title, item.Title);
    }

    [Theory]
    [InlineData("goto-synthesis", "description", "Slow chili")]
    [InlineData("url-import", "url", "https://example.com/parameter")]
    [InlineData("recipe-import", "url", "https://example.com/parameter")]
    public async Task CaptureParameters_SupplyPreviewBeforeTheRecipeIsNamed(string workflowId, string parameter, string value)
    {
        AddCapture(AddRecipe("Importing Recipe", isReady: false, sourceUrl: "https://example.com/stored"), workflowId: workflowId,
            parameters: new() { [parameter] = value });
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Equal(value, item.PreviewText);
        Assert.Equal(value, item.Title);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("{\"recipeId\":\"not-a-guid\"}")]
    [InlineData("{\"description\":\"Slow chili\"}")]
    public async Task CaptureWithoutUsableRecipeIdentity_IsStillListed(string? parameters)
    {
        var capture = AddCapture(null, workflowId: "goto-synthesis");
        capture.Parameters = parameters;
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Null(item.RecipeId);
        Assert.Equal("preparing", item.Stage);
        Assert.Equal(parameters?.Contains("Slow chili", StringComparison.Ordinal) == true ? "Slow chili" : string.Empty, item.Title);
    }

    [Fact]
    public async Task LegacyPascalCaseRecipeIdentity_IsRecognized()
    {
        var recipe = AddRecipe("Chili", isReady: false);
        var capture = AddCapture(recipe);
        capture.Parameters = JsonSerializer.Serialize(new { RecipeId = recipe.Id });
        await _db.SaveChangesAsync();

        Assert.Equal(recipe.Id, Assert.Single(await _reader.GetActivityAsync()).RecipeId);
    }

    [Fact]
    public async Task DeletedRecipe_DoesNotSupplyCaptureDetails()
    {
        var recipe = AddRecipe("Deleted chili", isReady: true);
        recipe.DeletedAt = BaseTime;
        AddSearchDocument(recipe, "pending", "pending", BaseTime);
        AddCapture(recipe);
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Equal(recipe.Id, item.RecipeId);
        Assert.Equal("preparing", item.Stage);
        Assert.Equal(string.Empty, item.Title);
        Assert.False(item.IsReady);
    }

    [Theory]
    [InlineData("https://example.com/pie", 2, "url")]
    [InlineData(null, 2, "photos")]
    [InlineData(null, 0, "description")]
    public async Task SearchDocumentWithoutWorkflow_IsListedAgainstItsRecipe(string? sourceUrl, int images, string sourceType)
    {
        var recipe = AddRecipe("Pie", isReady: true, sourceUrl: sourceUrl, imageCount: images);
        AddSearchDocument(recipe, "ready", "failed", lastIndexedAt: null);
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());

        Assert.Equal(recipe.Id, item.Id);
        Assert.Equal(recipe.Id, item.RecipeId);
        Assert.Null(item.WorkflowInstanceId);
        Assert.Null(item.SourceWorkflowId);
        Assert.Equal("enrichment_paused", item.Stage);
        Assert.Equal("Your recipe is saved and keyword-searchable, but smart search enrichment paused.", item.FriendlyReason);
        Assert.Equal(sourceType, item.SourceType);
        Assert.Equal(sourceUrl, item.PreviewText);
        Assert.Equal("Pie", item.Title);
        Assert.True(item.IsReady);
        Assert.Equal(recipe.UpdatedAt, item.UpdatedAt);
    }

    [Theory]
    [InlineData("failed", "pending", true)]
    [InlineData("ready", "ready", true)]
    [InlineData("pending", "pending", false)]
    public async Task SearchDocumentWithoutListableStage_IsOmitted(string index, string embedding, bool recipeReady)
    {
        AddSearchDocument(AddRecipe("Pie", isReady: recipeReady), index, embedding, BaseTime);
        await _db.SaveChangesAsync();

        Assert.Empty(await _reader.GetActivityAsync());
    }

    [Fact]
    public async Task SuspectedDuplicates_AreFlaggedFromImportReports()
    {
        var duplicate = AddRecipe("Duplicate", isReady: false);
        var indexedDuplicate = AddIndexedRecipe("Indexed duplicate", "pending", "pending", BaseTime);
        var reported = AddRecipe("Reported", isReady: false);
        AddCapture(duplicate);
        AddCapture(reported);
        _db.RecipeImportReports.AddRange(
            new RecipeImportReport { RecipeId = duplicate.Id, Reasons = ["duplicate"] },
            new RecipeImportReport { RecipeId = indexedDuplicate.Id, Reasons = ["duplicate"] },
            new RecipeImportReport { RecipeId = reported.Id, Reasons = ["steps"] });
        await _db.SaveChangesAsync();

        var flagged = (await _reader.GetActivityAsync()).Where(x => x.IsSuspectedDuplicate).Select(x => x.RecipeId);

        Assert.Equal(new Guid?[] { duplicate.Id, indexedDuplicate.Id }.Order(), flagged.Order());
    }

    [Fact]
    public async Task FailedCapture_ReportsItsNewestFailureInFamilyLanguage()
    {
        var recipe = AddRecipe("Chili", isReady: false);
        var capture = AddCapture(recipe, status: WorkflowStatus.Failed, tasks:
        [
            Task("extract_recipe", TaskStatus.Failed, updatedAt: BaseTime, retryCount: 1),
            Task("generate_hero", TaskStatus.Failed, updatedAt: BaseTime.AddMinutes(3), retryCount: 4, error: "raw provider trace")
        ]);
        await _db.SaveChangesAsync();

        var item = Assert.Single(await _reader.GetActivityAsync());
        var failure = Assert.Single(await _reader.GetActiveFailuresAsync());
        var details = await _reader.GetFailureDetailsAsync(capture.Id);

        const string reason = "Couldn’t create the recipe photo yet. Retry to pick up from this step.";
        Assert.Equal("failed", item.Stage);
        Assert.Equal("generate_hero", item.StepName);
        Assert.Equal(reason, item.FriendlyReason);
        Assert.Equal(4, item.RetryCount);
        Assert.Equal(BaseTime.AddMinutes(3), item.UpdatedAt);
        Assert.Equal((capture.Id, recipe.Id, "generate_hero", reason, 4),
            (failure.WorkflowInstanceId, failure.RecipeId!.Value, failure.FailedStep, failure.FriendlyReason, failure.RetryCount));
        Assert.Equal("raw provider trace", details!.ErrorMessage);
        Assert.Equal(reason, details.FriendlyReason);
    }

    [Theory]
    [InlineData("url-import", "initialize_url_import", "UrlCaptureInitialization")]
    [InlineData("recipe-import", null, null)]
    public async Task PendingInitialization_ExplainsThatImportHasNotStarted(string workflowId, string? taskName, string? processorName)
    {
        AddCapture(AddRecipe("Captured Recipe", isReady: false), workflowId: workflowId, status: WorkflowStatus.Paused,
            tasks: [Task(taskName ?? RecipeApi.Services.RecipeFollowupInitialization.TaskName, TaskStatus.Failed,
                processor: processorName ?? RecipeApi.Services.RecipeFollowupInitialization.ProcessorName)]);
        await _db.SaveChangesAsync();

        Assert.Equal("Your recipe was saved, but its import has not started. Retry to start importing it.",
            Assert.Single(await _reader.GetActivityAsync()).FriendlyReason);
    }

    [Fact]
    public async Task FailedCapture_SuppressesItsSearchDocumentEntry()
    {
        var recipe = AddIndexedRecipe("Chili", "ready", "failed", BaseTime);
        AddCapture(recipe, status: WorkflowStatus.Paused, tasks: [Task("queue_search_index", TaskStatus.Failed)]);
        await _db.SaveChangesAsync();

        Assert.Equal("failed", Assert.Single(await _reader.GetActivityAsync()).Stage);
    }

    [Fact]
    public async Task FailureDetails_AreAbsentForUnknownOrHealthyCaptures()
    {
        var healthy = AddCapture(AddRecipe("Chili", isReady: false));
        await _db.SaveChangesAsync();

        Assert.Null(await _reader.GetFailureDetailsAsync(healthy.Id));
        Assert.Null(await _reader.GetFailureDetailsAsync(Guid.NewGuid()));
    }

    private Recipe AddRecipe(string? name, bool isReady, string? sourceUrl = null, int imageCount = 0)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            IsReady = isReady,
            SourceUrl = sourceUrl,
            ImageCount = imageCount,
            CreatedAt = BaseTime,
            UpdatedAt = BaseTime
        };
        _db.Recipes.Add(recipe);
        return recipe;
    }

    private void AddSearchDocument(Recipe recipe, string index, string embedding, DateTimeOffset? lastIndexedAt) =>
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            IndexStatus = index,
            EmbeddingStatus = embedding,
            LastIndexedAt = lastIndexedAt
        });

    private Recipe AddIndexedRecipe(string name, string index, string embedding, DateTimeOffset lastIndexedAt)
    {
        var recipe = AddRecipe(name, isReady: true);
        AddSearchDocument(recipe, index, embedding, lastIndexedAt);
        return recipe;
    }

    private WorkflowInstance AddCapture(Recipe? recipe, string workflowId = "recipe-import",
        WorkflowStatus status = WorkflowStatus.Processing, DateTimeOffset? updatedAt = null,
        WorkflowTask[]? tasks = null, Dictionary<string, string>? parameters = null)
    {
        parameters ??= [];
        if (recipe is not null) parameters["recipeId"] = recipe.Id.ToString();
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = workflowId,
            Status = status,
            Parameters = JsonSerializer.Serialize(parameters),
            CreatedAt = BaseTime,
            UpdatedAt = updatedAt ?? BaseTime,
            Tasks = tasks ?? [Task("extract_recipe", TaskStatus.Pending)]
        };
        _db.WorkflowInstances.Add(instance);
        return instance;
    }

    private static WorkflowTask Task(string name, TaskStatus status, DateTimeOffset? createdAt = null,
        DateTimeOffset? updatedAt = null, int retryCount = 0, string? error = null, string processor = "Mock") => new()
        {
            TaskId = Guid.NewGuid(),
            TaskName = name,
            ProcessorName = processor,
            Status = status,
            RetryCount = retryCount,
            ErrorMessage = error,
            CreatedAt = createdAt ?? BaseTime,
            UpdatedAt = updatedAt ?? BaseTime
        };
}
