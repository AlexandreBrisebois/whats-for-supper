using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Agents;

/// <summary>
/// Generates a concise food-writer description for an extracted recipe.
/// </summary>
public sealed class GenerateDescriptionProcessor(
    IChatClient chatClient,
    IPromptRepository promptRepository,
    IConfiguration configuration,
    ILogger<GenerateDescriptionProcessor> logger,
    RecipeDbContext? db,
    IRecipeStore? recipeStore,
    RecipeRepository? recipeRepository,
    IClock? clock) : IWorkflowProcessor
{
    public string ProcessorName => "GenerateDescription";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var (doc, recipeId, _) = RecipeAgentSupport.ParseRecipePayload(task);
        using (doc)
        {
            await DoGenerateDescriptionAsync(recipeId, ct);
        }
        return new { Message = RecipeAgentSupport.PublishedMessage(recipeId) };
    }

    public async Task DoGenerateDescriptionAsync(Guid recipeId, CancellationToken ct)
    {
        var info = await RecipeAgentSupport.ReadInfoRequiredAsync(recipeStore, recipeRepository, recipeId, ct);
        var json = await RecipeAgentSupport.ReadRecipeJsonRequiredAsync(recipeStore, recipeRepository, recipeId, ct);
        var images = await RecipeAgentSupport.ReadOriginalImagesAsync(recipeStore, recipeRepository, recipeId, info.ImageCount, ct);

        await RecipeAgentSupport.GenerateCandidateDescriptionAsync(
            chatClient, promptRepository, configuration, logger, recipeId, json, info, images, rethrowOnError: true, ct);
        await RecipeAgentSupport.WriteInfoAsync(recipeStore, recipeRepository, info, ct);

        if (db is not null && !string.IsNullOrWhiteSpace(info.Description))
        {
            await using var transaction = await RecipeRotation.LockAsync(db, recipeId, ct);
            var entity = await db.Recipes.SingleOrDefaultAsync(x => x.Id == recipeId, ct);
            if (entity is not null)
            {
                entity.Description = info.Description;
                entity.UpdatedAt = (clock ?? new SystemClock()).UtcNow;
                await db.SaveChangesAsync(ct);
            }
            if (transaction is not null) await transaction.CommitAsync(ct);
        }
    }
}
