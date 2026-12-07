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

/// <summary>
/// Synthesizes a structured Schema.org recipe from a user description.
/// </summary>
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
        using (doc)
        {
            await DoSynthesizeRecipeAsync(recipeId, RecipeAgentSupport.GetDescription(doc), ct, operation);
        }
        return new { Message = RecipeAgentSupport.PublishedMessage(recipeId) };
    }

    public async Task DoSynthesizeRecipeAsync(Guid recipeId, string description, CancellationToken ct, Guid? operationId = null)
    {
        string? requestedName = null;
        if (db is not null)
        {
            var existing = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == recipeId, ct);
            if (existing is { IsSynthesized: true, StructuredContent: not null })
            {
                logger.LogInformation("Synthesized recipe {RecipeId} already persisted; skipping replay.", recipeId);
                return;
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

        var response = await agent.RunAsync(messages: new[] { userMessage }, options: RecipeAgentSupport.GetChatOptions(configuration, expectJson: true), cancellationToken: ct);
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
        var normalizedJson = JsonSerializer.Serialize(recipe, new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = true });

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
        var schemaOrgJson = StructuredRecipeContentStore.ToSchemaOrgJson(content, normalizedJson, recipe.Name, generatedDescription);

        var effectiveClock = clock ?? new SystemClock();
        if (db is not null)
        {
            await using var transaction = await RecipeRotation.LockAsync(db, recipeId, ct, lockSupperInputs: true);
            var entity = await db.Recipes.SingleOrDefaultAsync(x => x.Id == recipeId, ct)
                ?? throw new KeyNotFoundException($"Recipe {recipeId} not found.");
            if (entity.IsSynthesized && entity.StructuredContent is not null)
            {
                if (transaction is not null) await transaction.CommitAsync(ct);
                return;
            }

            entity.Name = recipe.Name;
            if (!string.IsNullOrWhiteSpace(generatedDescription)) entity.Description = generatedDescription;
            if (!string.IsNullOrWhiteSpace(recipe.TotalTime)) entity.TotalTime = recipe.TotalTime;
            entity.IsSynthesized = true;
            entity.RawMetadata = schemaOrgJson;
            entity.StructuredContent = JsonSerializer.Serialize(content, RecipeAgentSupport.WebJson);
            entity.FoodMappingEvidence = evidence;
            entity.Servings = content.Servings;
            entity.Ingredients = JsonSerializer.Serialize(content.IngredientLines.Select(StructuredRecipeContentStore.Render), RecipeAgentSupport.WebJson);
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
