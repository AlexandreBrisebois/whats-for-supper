using System.Text.Json;
using System.Text.Json.Nodes;
using Google.GenAI;
using Google.GenAI.Types;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Agents;

public class RecipeHeroAgent : IWorkflowProcessor
{
    private readonly IRecipeStore recipeStore;
    private readonly RecipeDbContext db;
    private readonly AiBatchCoordinatorService batches;
    private readonly ImageService images;
    private readonly ILogger<RecipeHeroAgent> logger;
    private readonly IHttpClientFactory? httpClientFactory;
    private readonly DemoModeOptions _demoMode;
    private readonly GeminiOptions _geminiOptions;

    [ActivatorUtilitiesConstructor]
    public RecipeHeroAgent(
        IRecipeStore recipeStore,
        RecipeDbContext db,
        AiBatchCoordinatorService batches,
        ImageService images,
        IConfiguration configuration,
        ILogger<RecipeHeroAgent> logger,
        IHttpClientFactory? httpClientFactory = null,
        IOptions<GeminiOptions>? geminiOptions = null)
    {
        this.recipeStore = recipeStore;
        this.db = db;
        this.batches = batches;
        this.images = images;
        this.logger = logger;
        this.httpClientFactory = httpClientFactory;
        _demoMode = new(configuration);
        _geminiOptions = geminiOptions?.Value ?? GeminiOptions.FromConfiguration(configuration);
    }

    internal const string ImageAspectRatio = "1:1";
    internal const string ImageSize = "2K";

    public string ProcessorName => "GenerateHero";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        _demoMode.EnsureAiAvailable();
        if (string.IsNullOrEmpty(task.Payload))
            throw new ArgumentException("Task payload is empty.");

        using var doc = JsonDocument.Parse(task.Payload);
        if (!doc.RootElement.TryGetProperty("recipeId", out var idProp) && !doc.RootElement.TryGetProperty("RecipeId", out idProp))
            throw new ArgumentException("Task payload does not contain recipeId.");

        var recipeId = idProp.GetGuid();
        var force = ReadForce(doc.RootElement);

        if (await EnqueueAsync(task, recipeId, force, ct) is { } deferred) return deferred;

        await CreateHeroImageAsync(recipeId, force, ct);
        return new { Message = ReturnedMessage(recipeId, force) };
    }

    private static string ReturnedMessage(Guid recipeId, bool force) => $"Generated hero image for {recipeId} (Force={force})";

    private static bool ReadForce(JsonElement input) =>
        (input.TryGetProperty("force", out var value) || input.TryGetProperty("Force", out value))
        && (value.ValueKind == JsonValueKind.True || value.ValueKind == JsonValueKind.String
            && string.Equals(value.GetString(), "true", StringComparison.OrdinalIgnoreCase));

    internal static Guid ValidateOriginalHistory(string? payload, string? returned)
    {
        static void Require(bool valid)
        {
            if (!valid) throw new InvalidDataException("Original hero processor differs from its invocation.");
        }
        static void UniqueObject(JsonElement value)
        {
            Require(value.ValueKind == JsonValueKind.Object);
            var names = value.EnumerateObject().Select(x => x.Name).ToArray();
            Require(names.Distinct(StringComparer.Ordinal).Count() == names.Length);
        }
        using var input = JsonDocument.Parse(payload ?? "null");
        UniqueObject(input.RootElement);
        var hasId = input.RootElement.TryGetProperty("recipeId", out var id)
            || input.RootElement.TryGetProperty("RecipeId", out id);
        Guid recipeId = default;
        Require(hasId && id.ValueKind == JsonValueKind.String && id.TryGetGuid(out recipeId) && recipeId != Guid.Empty);
        var force = ReadForce(input.RootElement);
        using var receipt = JsonDocument.Parse(returned ?? "null");
        UniqueObject(receipt.RootElement);
        Require(receipt.RootElement.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.String
            && message.GetString() == ReturnedMessage(recipeId, force));
        return recipeId;
    }

    private async Task<BatchDeferredResult?> EnqueueAsync(WorkflowTask task, Guid recipeId, bool force, CancellationToken ct)
    {
        var parameters = await db.WorkflowInstances.Where(x => x.Id == task.InstanceId).Select(x => x.Parameters).SingleAsync(ct);
        var tier = JsonNode.Parse(parameters ?? "{}")?[CapturePace.ExecutionTierParameter]?.GetValue<string>();
        if (tier != CapturePace.Economy && !force) return null;
        if (!force && (await recipeStore.HasHeroImageAsync(recipeId, ct) || await IsUserHeroAsync(recipeId, ct))) return null;

        var prompt = await BuildPromptAsync(recipeId, ct);
        return await batches.EnqueueAsync(new(
            AiBatchJobKind.HeroImage,
            GetModelId(),
            force ? AiBatchCoalescingProfile.Bulk : AiBatchCoalescingProfile.DeferredCapture,
            recipeId,
            prompt.Text)
        {
            OriginalImageIndex = prompt.OriginalImageIndex,
            WorkflowInstanceId = task.InstanceId,
            WorkflowTaskId = task.TaskId
        }, ct);
    }

    private async Task<HeroPrompt> BuildPromptAsync(Guid recipeId, CancellationToken ct)
    {
        var info = await recipeStore.ReadInfoAsync(recipeId, ct)
            ?? throw new InvalidDataException($"Recipe metadata is missing for {recipeId}.");

        if (info.FinishedDishImageIndex >= 0 && info.FinishedDishImageIndex < info.ImageCount
            && await recipeStore.ReadOriginalImageAsync(recipeId, info.FinishedDishImageIndex, ct) is { } finishedDish)
        {
            await finishedDish.Stream.DisposeAsync();
            logger.LogInformation("Generating hero image using designated finished dish image at index {Index}", info.FinishedDishImageIndex);
            return new("Generate a high-quality hero image based on the provided finished dish image. Focus on a beautiful, plated presentation. Do not include any text, logos, or recipe names in the image.",
                info.FinishedDishImageIndex);
        }

        logger.LogInformation("No designated finished dish image found for recipe {RecipeId}. Attempting to generate from recipe summary.", recipeId);
        var recipeJson = await recipeStore.ReadRecipeJsonAsync(recipeId, ct);
        if (string.IsNullOrWhiteSpace(recipeJson))
            throw new InvalidDataException($"No dish photo or recipe.json is available to plate a hero for recipe {recipeId}.");
        return new($"Generate a high-quality hero image of the finished dish for this recipe based on its summary. Focus on a beautiful, plated presentation. Do not include any text, logos, or recipe names in the image.\n\nRecipe Summary (JSON):\n{CompactRecipePromptSummaryBuilder.Build(recipeJson)}");
    }

    private sealed record HeroPrompt(string Text, int? OriginalImageIndex = null);

    private string GetApiKey() => _geminiOptions.ApiKey;

    private string GetModelId() => _geminiOptions.ImageModelId;

    public async Task CreateHeroImageAsync(Guid recipeId, bool force = false, CancellationToken ct = default)
    {
        _demoMode.EnsureAiAvailable();
        var modelId = GetModelId();
        if (!force && (await recipeStore.HasHeroImageAsync(recipeId, ct) || await IsUserHeroAsync(recipeId, ct)))
        {
            logger.LogInformation("Hero image already exists or is user-uploaded for recipe {RecipeId}. Skipping.", recipeId);
            return;
        }

        var apiKey = GetApiKey();
        if (string.IsNullOrEmpty(apiKey))
            throw new InvalidOperationException($"GEMINI_API_KEY is not configured; recipe {recipeId} cannot get a hero image.");

        var httpOptions = new HttpOptions { Timeout = 600000 };
        using var client = new Client(apiKey: apiKey, httpOptions: httpOptions,
            clientOptions: httpClientFactory is null ? null : new ClientOptions
            {
                HttpClientFactory = () =>
                {
                    var httpClient = httpClientFactory.CreateClient("recipe-hero");
                    httpClient.Timeout = Timeout.InfiniteTimeSpan;
                    return httpClient;
                }
            });
        var prompt = await BuildPromptAsync(recipeId, ct);
        var content = new Content { Role = "user", Parts = [new Part { Text = prompt.Text }] };
        if (prompt.OriginalImageIndex is { } index)
        {
            var dish = await recipeStore.ReadOriginalImageAsync(recipeId, index, ct)
                ?? throw new InvalidDataException($"Original image {index} is missing for recipe {recipeId}.");
            await using var source = dish.Stream;
            using var ms = new MemoryStream();
            await source.CopyToAsync(ms, ct);
            content.Parts.Add(new Part { InlineData = new Blob { Data = ms.ToArray(), MimeType = dish.ContentType } });
        }

        try
        {
            var response = await client.Models.GenerateContentAsync(modelId, content, new GenerateContentConfig
            {
                ThinkingConfig = new ThinkingConfig
                {
                    ThinkingLevel = ThinkingLevel.Minimal
                },
                ImageConfig = new ImageConfig { AspectRatio = ImageAspectRatio, ImageSize = ImageSize }
            }, cancellationToken: ct);
            var candidate = response.Candidates?.FirstOrDefault();
            var part = candidate?.Content?.Parts?.FirstOrDefault(p => p.InlineData != null && p.Thought != true);

            if (part?.InlineData?.Data != null)
            {
                await images.ReplaceHeroImageAsync(recipeId, part.InlineData.Data, ct);
                var recipe = await db.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId, ct);
                if (recipe is not null)
                {
                    recipe.HeroSource = "ai";
                    await db.SaveChangesAsync(ct);
                }
                logger.LogInformation("Saved hero image for recipe {RecipeId}", recipeId);
            }
            else
            {
                var textResponse = candidate?.Content?.Parts?.FirstOrDefault(p => !string.IsNullOrEmpty(p.Text))?.Text;
                logger.LogWarning("Gemini did not return an image for recipe {RecipeId}. Response: {Text}", recipeId, textResponse);
                throw new InvalidDataException("Gemini did not return a hero image.");
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to call Gemini for hero image generation for recipe {RecipeId}", recipeId);
            throw;
        }
    }

    private async Task<bool> IsUserHeroAsync(Guid recipeId, CancellationToken ct) =>
        await db.Recipes.AsNoTracking()
            .Where(r => r.Id == recipeId)
            .Select(r => r.HeroSource)
            .SingleOrDefaultAsync(ct) == "user";
}
