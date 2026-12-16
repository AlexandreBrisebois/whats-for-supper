using System.Diagnostics;
using System.Text.Json;
using Microsoft.Agents.AI;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Utils;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Agents;

public sealed class SynthesizeRecipeProcessor(
    IChatClient chatClient,
    IPromptRepository promptRepository,
    IConfiguration configuration,
    ILogger<SynthesizeRecipeProcessor> logger,
    RecipeDbContext? db,
    IRecipeStore? recipeStore,
    RecipeRepository? recipeRepository,
    FoodVocabularyStore? vocabulary,
    IClock? clock) : IWorkflowProcessor
{
    public string ProcessorName => "SynthesizeRecipe";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var (doc, recipeId, operation) = RecipeAgentSupport.ParseRecipePayload(task);
        TwoPassTelemetryReceipt? telemetry;
        using (doc)
        {
            var rebuildMode = RecipeAgentSupport.GetOptionalString(doc, "rebuildMode");
            if (rebuildMode is "upgrade-v3" or "force-rebuild")
            {
                telemetry = await UpgradeExistingToV3Async(recipeId, rebuildMode, operation, ct);
            }
            else
            {
                telemetry = await DoSynthesizeRecipeInternalAsync(recipeId, RecipeAgentSupport.GetDescription(doc), ct, operation);
            }
        }
        return telemetry is not null
            ? new { Message = RecipeAgentSupport.PublishedMessage(recipeId), ContentSchemaVersion = 3, TwoPass = telemetry }
            : new { Message = RecipeAgentSupport.PublishedMessage(recipeId) };
    }

    public Task DoSynthesizeRecipeAsync(Guid recipeId, string description, CancellationToken ct, Guid? operationId = null) =>
        DoSynthesizeRecipeInternalAsync(recipeId, description, ct, operationId);

    private async Task<TwoPassTelemetryReceipt?> DoSynthesizeRecipeInternalAsync(Guid recipeId, string description, CancellationToken ct, Guid? operationId = null)
    {
        string? requestedName = null;
        if (db is not null)
        {
            var existing = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == recipeId, ct);
            if (existing is { IsSynthesized: true, StructuredContent: not null })
            {
                logger.LogInformation("Synthesized recipe {RecipeId} already persisted; skipping replay.", recipeId);
                return null;
            }
            requestedName = existing?.Name;
        }

        if (string.IsNullOrWhiteSpace(requestedName))
        {
            requestedName = (await RecipeAgentSupport.ReadInfoOrDefaultAsync(recipeStore, recipeRepository, recipeId, ct))?.Name;
        }

        logger.LogInformation("Synthesizing recipe {RecipeId} from description: {Description}", recipeId, description);

        var instructions = promptRepository.GetPrompt(PromptType.RecipeSynthesis);
        var translationInstruction = RecipeAgentSupport.GetTranslationInstruction(configuration);
        if (translationInstruction != null)
        {
            instructions += translationInstruction;
        }

        var agent = chatClient.AsAIAgent(name: "RecipeSynthesizer", instructions: instructions);
        var userPrompt = $"Description: {description}";
        if (!string.IsNullOrWhiteSpace(requestedName) &&
            !string.Equals(requestedName.Trim(), description.Trim(), StringComparison.Ordinal))
        {
            userPrompt += $"\nRecipe Name: {requestedName.Trim()}";
        }
        var userMessage = new ChatMessage(ChatRole.User, userPrompt);

        var pass1Stopwatch = Stopwatch.StartNew();
        var response = await agent.RunAsync(messages: new[] { userMessage }, options: RecipeAgentSupport.GetChatOptions(configuration, expectJson: true), cancellationToken: ct);
        pass1Stopwatch.Stop();
        var pass1InputTokens = response.Usage?.InputTokenCount ?? 0;
        var pass1OutputTokens = response.Usage?.OutputTokenCount ?? 0;
        var initialResult = TryParseSynthesis(response.Text, requestedName, recipeId);

        SchemaOrgRecipe? recipe;
        if (initialResult?.IsSemanticallyComplete == true)
        {
            recipe = initialResult.Recipe!;
        }
        else
        {
            logger.LogWarning("Initial synthesis for {RecipeId} was incomplete or invalid JSON; running single-turn refinement.", recipeId);
            var refinedText = await RefineSynthesisAsync(userMessage, response, instructions, ct);
            var refinedResult = TryParseSynthesis(refinedText, requestedName, recipeId);

            if (refinedResult?.IsSemanticallyComplete == true)
            {
                recipe = refinedResult.Recipe!;
            }
            else if (HasUsableSynthesisContent(initialResult?.Recipe) && !HasUsableSynthesisContent(refinedResult?.Recipe))
            {
                recipe = initialResult!.Recipe!;
            }
            else if (HasUsableSynthesisContent(refinedResult?.Recipe))
            {
                recipe = refinedResult!.Recipe!;
            }
            else if (HasUsableSynthesisContent(initialResult?.Recipe))
            {
                recipe = initialResult!.Recipe!;
            }
            else
            {
                logger.LogWarning("Synthesis produced no usable recipe content for {RecipeId}. Falling back with requested/truncated name.", recipeId);
                recipe = SynthesisFallback(requestedName, description);
            }
        }

        recipe.Context = "https://schema.org/";
        recipe.Type = "Recipe";
        var twoPass = await TwoPassRecipeExtractionCoordinator.BindStepsAndAssembleAsync(
            chatClient,
            promptRepository,
            configuration,
            logger,
            recipeId,
            recipe,
            null,
            ct,
            pass1Stopwatch.ElapsedMilliseconds,
            pass1InputTokens,
            pass1OutputTokens);
        var normalizedJson = twoPass.NormalizedJson;

        var generatedDescription = recipe.Description;
        if (string.IsNullOrWhiteSpace(generatedDescription))
        {
            try
            {
                var descInstructions = promptRepository.GetPrompt(PromptType.DescriptionGeneration);
                if (translationInstruction != null) descInstructions += translationInstruction;
                var descAgent = chatClient.AsAIAgent(name: "RecipeDescriptor", instructions: descInstructions);
                var descResponse = await descAgent.RunAsync(
                    messages: new[] { new ChatMessage(ChatRole.User, $"Recipe JSON:\n{normalizedJson}") },
                    options: RecipeAgentSupport.GetChatOptions(configuration),
                    cancellationToken: ct);
                if (!string.IsNullOrWhiteSpace(descResponse.Text))
                {
                    generatedDescription = descResponse.Text.Trim();
                    recipe.Description = generatedDescription;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Optional synthesis description generation failed for {RecipeId}", recipeId);
            }
        }

        var authority = vocabulary is not null ? await vocabulary.CaptureAuthorityAsync(null, ct) : null;
        var operation = operationId ?? Guid.NewGuid();
        var (content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, normalizedJson, sourceUrl: null, authority: authority, operationId: operation, origin: "source");
        var schemaOrgJson = StructuredRecipeContentStore.ToSchemaOrgJson(content, normalizedJson, recipe.Name, generatedDescription, recipeId: recipeId);

        var effectiveClock = clock ?? new SystemClock();
        if (db is not null)
        {
            await using var transaction = await RecipeRotation.LockAsync(db, recipeId, ct, lockSupperInputs: true);
            var entity = await db.Recipes.SingleOrDefaultAsync(x => x.Id == recipeId, ct)
                ?? throw new KeyNotFoundException($"Recipe {recipeId} not found.");
            if (entity.IsSynthesized && entity.StructuredContent is not null)
            {
                if (transaction is not null) await transaction.CommitAsync(ct);
                return null;
            }

            entity.Name = recipe.Name;
            if (!string.IsNullOrWhiteSpace(generatedDescription)) entity.Description = generatedDescription;
            if (!string.IsNullOrWhiteSpace(recipe.TotalTime)) entity.TotalTime = recipe.TotalTime;
            entity.ContentSchemaVersion = content.ContentSchemaVersion;
            entity.InLanguage = twoPass.Document.InLanguage;
            entity.PrepTime = twoPass.Document.PrepTime;
            entity.CookTime = twoPass.Document.CookTime;
            entity.IsSynthesized = true;
            entity.RawMetadata = schemaOrgJson;
            entity.StructuredContent = JsonSerializer.Serialize(content, RecipeAgentSupport.WebJson);
            entity.FoodMappingEvidence = evidence;
            entity.Servings = content.Servings;
            entity.UpdatedAt = effectiveClock.UtcNow;
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }

        await RecipeAgentSupport.WriteRecipeJsonAsync(recipeStore, recipeRepository, recipeId, schemaOrgJson, ct);
        var info = await RecipeAgentSupport.ReadInfoOrDefaultAsync(recipeStore, recipeRepository, recipeId, ct) ?? new RecipeInfo { Id = recipeId };
        info.Name = recipe.Name;
        if (!string.IsNullOrWhiteSpace(generatedDescription)) info.Description = generatedDescription;
        if (!string.IsNullOrWhiteSpace(recipe.TotalTime)) info.TotalTime = recipe.TotalTime;
        info.IsSynthesized = true;
        await RecipeAgentSupport.WriteInfoAsync(recipeStore, recipeRepository, info, ct);

        logger.LogInformation("Saved synthesized Schema.org recipe for {RecipeId}", recipeId);
        return twoPass.Telemetry;
    }

    private async Task<TwoPassTelemetryReceipt?> UpgradeExistingToV3Async(
        Guid recipeId,
        string rebuildMode,
        Guid? operationId,
        CancellationToken ct)
    {
        var existing = db is not null
            ? await db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == recipeId, ct)
            : null;
        if (rebuildMode == "upgrade-v3" && existing is { ContentSchemaVersion: >= 3, StructuredContent: not null })
        {
            return null;
        }

        var info = await RecipeAgentSupport.ReadInfoOrDefaultAsync(recipeStore, recipeRepository, recipeId, ct);
        var isSynthesized = existing?.IsSynthesized ?? info?.IsSynthesized ?? false;
        var hasUsableOriginal = !isSynthesized && await HasUsableOriginalArtifactsAsync(recipeId, info?.ImageCount ?? existing?.ImageCount ?? 0, ct);
        if (hasUsableOriginal)
        {
            return null;
        }

        var existingJson = await ReadExistingRecipeJsonAsync(recipeId, existing?.RawMetadata, ct);
        if (string.IsNullOrWhiteSpace(existingJson))
        {
            var fallbackDescription = existing?.Description ?? existing?.Name ?? info?.Description ?? info?.Name;
            if (isSynthesized && !string.IsNullOrWhiteSpace(fallbackDescription))
            {
                return await DoSynthesizeRecipeInternalAsync(recipeId, fallbackDescription, ct, operationId);
            }
            return null;
        }

        var parsed = TryParseSynthesis(existingJson, existing?.Name ?? info?.Name, recipeId);
        if (parsed?.Recipe is null)
        {
            return null;
        }

        var recipe = parsed.Recipe;
        recipe.Context = "https://schema.org/";
        recipe.Type = "Recipe";
        var twoPass = await TwoPassRecipeExtractionCoordinator.BindStepsAndAssembleAsync(
            chatClient,
            promptRepository,
            configuration,
            logger,
            recipeId,
            recipe,
            existing?.SourceUrl ?? info?.SourceUrl,
            ct,
            0,
            0,
            0);
        var normalizedJson = twoPass.NormalizedJson;

        var authority = vocabulary is not null ? await vocabulary.CaptureAuthorityAsync(existing?.FoodMappingEvidence, ct) : null;
        var operation = operationId ?? Guid.NewGuid();
        var effectiveClock = clock ?? new SystemClock();

        StructuredRecipeContent finalContent;
        string? finalEvidence;
        if (rebuildMode == "upgrade-v3" && existing is { StructuredContent: not null })
        {
            var observed = StructuredRecipeContentStore.Observe(existing);
            var current = StructuredRecipeContentStore.Read(existing)
                ?? throw new InvalidDataException("Upgrade requires existing structured content.");
            var hasHumanEdits = db is not null && await db.StructuredRecipeOperations.AsNoTracking()
                .AnyAsync(x => x.RecipeId == recipeId && x.OriginalRequest != null && x.OriginalRequest.Contains("\"kind\":\"edit\""), ct);
            var prepared = StructuredRecipeContentStore.PrepareContentRepair(
                observed, normalizedJson, ["ingredients", "steps"], hasHumanEdits ? null : current, Guid.NewGuid().ToString("N"));
            if (authority is not null)
            {
                var mapped = FoodMappingQualification.PrepareCapturedPhotoRepair(
                    prepared, authority, operation, current, existing.FoodMappingEvidence, existing.SourceUrl);
                finalContent = mapped.Export.Content;
                finalEvidence = mapped.Evidence;
            }
            else
            {
                finalContent = prepared.Content;
                finalEvidence = existing.FoodMappingEvidence;
            }
        }
        else
        {
            (finalContent, finalEvidence) = StructuredRecipeContentStore.FromSchemaOrg(
                recipeId, normalizedJson, existing?.SourceUrl ?? info?.SourceUrl, authority: authority, operationId: operation, origin: "source");
        }

        var recipeName = existing?.Name ?? twoPass.Document.Name;
        var recipeDescription = existing?.Description ?? info?.Description ?? twoPass.Document.Description;
        var schemaOrgJson = StructuredRecipeContentStore.ToSchemaOrgJson(finalContent, normalizedJson, recipeName, recipeDescription, recipeId: recipeId);
        await RecipeAgentSupport.WriteRecipeJsonAsync(recipeStore, recipeRepository, recipeId, schemaOrgJson, ct);

        if (db is not null)
        {
            await using var transaction = await RecipeRotation.LockAsync(db, recipeId, ct, lockSupperInputs: true);
            var entity = await db.Recipes.SingleOrDefaultAsync(x => x.Id == recipeId, ct);
            if (entity is not null)
            {
                entity.ContentSchemaVersion = finalContent.ContentSchemaVersion;
                if (!string.IsNullOrWhiteSpace(twoPass.Document.InLanguage)) entity.InLanguage = twoPass.Document.InLanguage;
                if (!string.IsNullOrWhiteSpace(twoPass.Document.PrepTime)) entity.PrepTime = twoPass.Document.PrepTime;
                if (!string.IsNullOrWhiteSpace(twoPass.Document.CookTime)) entity.CookTime = twoPass.Document.CookTime;
                entity.RawMetadata = schemaOrgJson;
                entity.StructuredContent = JsonSerializer.Serialize(finalContent, RecipeAgentSupport.WebJson);
                entity.FoodMappingEvidence = finalEvidence;
                entity.Servings = finalContent.Servings;
                entity.UpdatedAt = effectiveClock.UtcNow;
                await db.SaveChangesAsync(ct);
            }
            if (transaction is not null) await transaction.CommitAsync(ct);
        }

        return twoPass.Telemetry;
    }

    private async Task<bool> HasUsableOriginalArtifactsAsync(Guid recipeId, int imageCount, CancellationToken ct)
    {
        if (imageCount > 0)
        {
            var images = await RecipeAgentSupport.ReadOriginalImagesAsync(recipeStore, recipeRepository, recipeId, imageCount, ct);
            if (images.Count > 0) return true;
        }
        if (recipeRepository is not null)
        {
            var html = await recipeRepository.GetContentHtmlAsync(recipeId, ct);
            if (!string.IsNullOrWhiteSpace(html)) return true;
        }
        return false;
    }

    private async Task<string?> ReadExistingRecipeJsonAsync(Guid recipeId, string? rawMetadata, CancellationToken ct)
    {
        if (recipeStore is not null && await recipeStore.RecipeJsonExistsAsync(recipeId, ct))
        {
            return await recipeStore.ReadRecipeJsonAsync(recipeId, ct);
        }
        if (recipeRepository is not null)
        {
            try
            {
                return await recipeRepository.GetRecipeJsonAsync(recipeId, ct);
            }
            catch (FileNotFoundException)
            {
            }
        }
        return rawMetadata;
    }

    private RecipeExtractionParseResult? TryParseSynthesis(string? rawText, string? requestedName, Guid recipeId)
    {
        var sanitized = JsonUtils.SanitizeJson(rawText ?? string.Empty);
        if (string.IsNullOrWhiteSpace(sanitized))
        {
            return null;
        }

        try
        {
            var parsed = RecipeExtractionParser.ParseAndNormalize(sanitized);
            if (parsed.Recipe is not null &&
                string.IsNullOrWhiteSpace(parsed.Recipe.Name) &&
                !string.IsNullOrWhiteSpace(requestedName))
            {
                parsed.Recipe.Name = requestedName.Trim();
                return new RecipeExtractionParseResult(
                    parsed.Recipe,
                    RecipeExtractionParser.IsSemanticallyComplete(parsed.Recipe));
            }
            return parsed;
        }
        catch (JsonException ex)
        {
            logger.LogError(ex, "Failed to deserialize synthesis response for {RecipeId}. JSON (first 500): {Sample}",
                recipeId, sanitized.Length > 500 ? sanitized[..500] : sanitized);
            return null;
        }
    }

    private async Task<string?> RefineSynthesisAsync(
        ChatMessage originalUserMessage,
        AgentResponse initialResponse,
        string instructions,
        CancellationToken ct)
    {
        var messages = new List<ChatMessage> { originalUserMessage };
        foreach (var msg in initialResponse.Messages)
        {
            if (msg.Role != ChatRole.User || !msg.Text.StartsWith("Description: ", StringComparison.Ordinal))
            {
                messages.Add(msg);
            }
        }

        messages.Add(new ChatMessage(
            ChatRole.User,
            "Your previous response was either invalid JSON or missing ingredients/instructions. " +
            "Return ONLY valid, complete Schema.org/Recipe JSON with a concise name, non-empty recipeIngredient, " +
            "matching supply entries, and recipeInstructions containing HowToSection objects with HowToStep items. " +
            "No markdown, no commentary."));

        var refiner = chatClient.AsAIAgent(name: "RecipeSynthesizerRefiner", instructions: instructions);
        var refined = await refiner.RunAsync(messages: messages, options: RecipeAgentSupport.GetChatOptions(configuration, expectJson: true), cancellationToken: ct);
        return refined.Text;
    }

    private static bool HasUsableSynthesisContent(SchemaOrgRecipe? recipe) =>
        !string.IsNullOrWhiteSpace(recipe?.Name) &&
        ((recipe.RecipeIngredient?.Any(x => !string.IsNullOrWhiteSpace(x)) == true) ||
         (recipe.RecipeInstructions?.SelectMany(section => section.ItemListElement ?? [])
             .Any(step => !string.IsNullOrWhiteSpace(step.Text)) == true));

    private static SchemaOrgRecipe SynthesisFallback(string? requestedName, string description) => new()
    {
        Name = !string.IsNullOrWhiteSpace(requestedName)
            ? requestedName.Trim()
            : FallbackNameFromDescription(description),
        RecipeIngredient = [],
        RecipeInstructions = [],
        TotalTime = null
    };

    private static string FallbackNameFromDescription(string description)
    {
        if (string.IsNullOrWhiteSpace(description))
        {
            return "Untitled Recipe";
        }

        var firstLine = description
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .FirstOrDefault() ?? description.Trim();
        return firstLine.Length <= 120 ? firstLine : firstLine[..120].TrimEnd();
    }
}
