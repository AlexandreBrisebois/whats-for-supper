using System.ComponentModel;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;
using ModelContextProtocol.Server;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Mcp.Models;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Mcp.Tools;

[McpServerToolType]
public sealed class RecipeMcpTools(
    RecipeDbContext db,
    RecipeSearchService searchService,
    McpAgentContext agentContext,
    ILogger<RecipeMcpTools> logger)
{
    public const int MaxBatchRecipeCount = 50;

    [McpServerTool(Name = "list_recipe_manifest")]
    [Description("Return lightweight recipe metadata for incremental cookbook sync. Pass updatedSince to receive only updated and deleted recipes.")]
    public async Task<McpRecipeManifestResponse> ListRecipeManifestAsync(
        [Description("Optional UTC timestamp; when supplied, returns only recipes updated or deleted after this instant.")]
        DateTimeOffset? updatedSince = null,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();

        var readyQuery = db.Recipes.AsNoTracking()
            .Where(r => r.IsReady && r.DeletedAt == null);

        if (updatedSince.HasValue)
        {
            readyQuery = readyQuery.Where(r => r.UpdatedAt > updatedSince.Value);
        }

        var rows = await readyQuery
            .OrderBy(r => r.Id)
            .Select(r => new
            {
                r.Id,
                r.UpdatedAt,
                r.IsDiscoverable,
                r.CookedSuppressed,
                r.RotationHumanOff,
                r.SupperSuitable,
                r.MealTypes,
                r.Rating,
                r.LastCookedDate,
                r.DeletedAt
            })
            .ToListAsync(ct);

        var items = rows.Select(r => new McpRecipeManifestEntry(
            r.Id,
            r.UpdatedAt,
            r.IsDiscoverable,
            r.CookedSuppressed,
            r.RotationHumanOff,
            r.SupperSuitable ?? (r.MealTypes?.Contains("Supper") == true),
            (int)r.Rating,
            r.LastCookedDate,
            r.DeletedAt)).ToList();

        var deletedIds = new HashSet<Guid>();
        if (updatedSince.HasValue)
        {
            var softDeleted = await db.Recipes.AsNoTracking()
                .IgnoreQueryFilters()
                .Where(r => r.DeletedAt != null && r.DeletedAt > updatedSince.Value)
                .Select(r => r.Id)
                .ToListAsync(ct);
            foreach (var id in softDeleted) deletedIds.Add(id);

            var physicallyDeleted = await db.RecipePhysicalDeletions.AsNoTracking()
                .Where(d => (d.CompletedAt ?? d.CreatedAt) > updatedSince.Value)
                .Select(d => d.RecipeId)
                .ToListAsync(ct);
            foreach (var id in physicallyDeleted) deletedIds.Add(id);
        }

        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (ItemCount={ItemCount}, DeletedCount={DeletedCount})",
            "list_recipe_manifest",
            agentId,
            sw.ElapsedMilliseconds,
            items.Count,
            deletedIds.Count);

        return new McpRecipeManifestResponse(items, deletedIds.OrderBy(id => id).ToList());
    }

    [McpServerTool(Name = "get_recipes")]
    [Description("Fetch 1 to 50 ready, undeleted recipes as canonical Schema.org v3 JSON projected from PostgreSQL without disk reads, wrapped with household metadata.")]
    public async Task<McpBatchRecipesResponse> GetRecipesAsync(
        [Description("Batch of 1 to 50 recipe UUIDs.")]
        IReadOnlyList<Guid> recipeIds,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();

        if (recipeIds.Count is < 1 or > MaxBatchRecipeCount)
            throw new McpProtocolException($"recipeIds must contain between 1 and {MaxBatchRecipeCount} identifiers.", McpErrorCode.InvalidParams);

        var distinctIds = recipeIds.Distinct().ToArray();
        var recipes = await db.Recipes.AsNoTracking()
            .Where(r => distinctIds.Contains(r.Id) && r.IsReady && r.DeletedAt == null)
            .ToDictionaryAsync(r => r.Id, ct);

        var found = new List<McpRecipeDetailEntry>(recipes.Count);
        var notFound = new List<Guid>();

        foreach (var id in distinctIds)
        {
            if (!recipes.TryGetValue(id, out var recipe))
            {
                notFound.Add(id);
                continue;
            }

            var schemaOrg = ProjectSchemaOrgDocument(recipe);
            found.Add(new McpRecipeDetailEntry(
                recipe.Id,
                recipe.UpdatedAt,
                recipe.Focuses ?? [],
                recipe.MealTypes ?? [],
                (int)recipe.Rating,
                recipe.Notes,
                recipe.LastCookedDate,
                recipe.IsDiscoverable,
                recipe.CookedSuppressed,
                recipe.RotationHumanOff,
                RecipeRotation.Suitable(recipe),
                schemaOrg));
        }

        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (FoundCount={FoundCount}, NotFoundCount={NotFoundCount})",
            "get_recipes",
            agentId,
            sw.ElapsedMilliseconds,
            found.Count,
            notFound.Count);

        return new McpBatchRecipesResponse(found, notFound);
    }

    [McpServerTool(Name = "search_recipes")]
    [Description("Run an ad-hoc text or filter search across the household recipe library.")]
    public async Task<McpSearchRecipesResponse> SearchRecipesAsync(
        [Description("Search text query (may be empty for filter-only search).")]
        string? query = null,
        [Description("Maximum number of results to return (1..50).")]
        int? limit = 12,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();

        var response = await searchService.SearchAsync(new RecipeSearchRequestDto
        {
            Query = query ?? string.Empty,
            Limit = limit.HasValue ? Math.Clamp(limit.Value, 1, 50) : 12
        }, ct);

        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (ResultCount={ResultCount})",
            "search_recipes",
            agentId,
            sw.ElapsedMilliseconds,
            response.Results.Count);

        return new McpSearchRecipesResponse(
            response.Results.Select(McpSearchMapper.FromSearchResult).ToList(),
            response.SearchMode,
            response.ResultPath);
    }

    private static JsonElement ProjectSchemaOrgDocument(Recipe recipe)
    {
        string json;
        if (recipe.StructuredContent is not null && StructuredRecipeContentStore.Read(recipe) is { } structured)
        {
            json = SchemaOrgRecipeDocumentWriter.Write(
                structured,
                recipe.RawMetadata,
                recipe.Name,
                recipe.Description,
                syncTotalTime: true,
                totalTime: recipe.TotalTime,
                recipeId: recipe.Id,
                inLanguage: recipe.InLanguage,
                prepTime: recipe.PrepTime,
                cookTime: recipe.CookTime,
                isBasedOn: recipe.SourceUrl,
                recipeCuisine: recipe.CuisineType,
                isVegetarian: recipe.IsVegetarian);
        }
        else if (!string.IsNullOrWhiteSpace(recipe.RawMetadata))
        {
            json = recipe.RawMetadata;
        }
        else
        {
            json = JsonSerializer.Serialize(new
            {
                context = "https://schema.org",
                name = recipe.Name,
                description = recipe.Description,
                recipeYield = recipe.Servings.HasValue ? $"{recipe.Servings.Value} servings" : null,
                totalTime = recipe.TotalTime,
                recipeCuisine = recipe.CuisineType
            });
        }

        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }
}
