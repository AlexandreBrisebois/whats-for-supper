using System.ComponentModel;
using System.Diagnostics;
using ModelContextProtocol;
using ModelContextProtocol.Server;
using RecipeApi.Mcp.Models;
using RecipeApi.Models;
using RecipeApi.Services;

namespace RecipeApi.Mcp.Tools;

[McpServerToolType]
public sealed class SuggestionMcpTools(
    AgentSuggestionService suggestionService,
    McpAgentContext agentContext,
    ILogger<SuggestionMcpTools> logger)
{
    [McpServerTool(Name = "list_my_suggestions")]
    [Description("List active (non-expired) boost, show, and hide directives owned by the calling agent.")]
    public async Task<McpSuggestionListResponse> ListMySuggestionsAsync(CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();
        var items = await suggestionService.ListForAgentAsync(agentId, ct);
        var mapped = items.Select(ToMcpItem).ToList();
        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (BoostCount={BoostCount}, ShowCount={ShowCount}, HideCount={HideCount})",
            "list_my_suggestions",
            agentId,
            sw.ElapsedMilliseconds,
            mapped.Count(i => i.Intent == "boost"),
            mapped.Count(i => i.Intent == "show"),
            mapped.Count(i => i.Intent == "hide"));
        return new McpSuggestionListResponse(agentId, mapped);
    }

    [McpServerTool(Name = "set_suggestions")]
    [Description("Atomically upsert 1 to 100 TTL-bounded boost, show, or hide directives for the calling agent.")]
    public async Task<McpSuggestionListResponse> SetSuggestionsAsync(
        [Description("Directives to upsert (1..100). Each boost requires priority; show and hide must omit priority.")]
        IReadOnlyList<McpSuggestionInput> items,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();
        try
        {
            var writes = items.Select(i => new AgentSuggestionWriteItem(
                i.RecipeId,
                AgentSuggestionService.ParseIntent(i.Intent),
                i.Priority,
                i.TtlSeconds)).ToList();

            var saved = await suggestionService.SetForAgentAsync(agentId, writes, ct);
            var mapped = saved.Select(ToMcpItem).ToList();
            sw.Stop();
            logger.LogInformation(
                "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (BoostCount={BoostCount}, ShowCount={ShowCount}, HideCount={HideCount})",
                "set_suggestions",
                agentId,
                sw.ElapsedMilliseconds,
                writes.Count(i => i.Intent == AgentSuggestionIntent.Boost),
                writes.Count(i => i.Intent == AgentSuggestionIntent.Show),
                writes.Count(i => i.Intent == AgentSuggestionIntent.Hide));
            return new McpSuggestionListResponse(agentId, mapped);
        }
        catch (ArgumentException ex)
        {
            throw new McpProtocolException(ex.Message, McpErrorCode.InvalidParams);
        }
    }

    [McpServerTool(Name = "remove_suggestions")]
    [Description("Remove directives owned by the calling agent. Omit or pass empty recipeIds to remove all of the caller's directives.")]
    public async Task<McpRemoveSuggestionsResponse> RemoveSuggestionsAsync(
        [Description("Optional recipe IDs to remove. When omitted or empty, all directives owned by the calling agent are removed.")]
        IReadOnlyList<Guid>? recipeIds = null,
        CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var agentId = agentContext.GetRequiredAgentId();
        var removed = await suggestionService.RemoveForAgentAsync(agentId, recipeIds, ct);
        sw.Stop();
        logger.LogInformation(
            "MCP tool {ToolName} completed for {AgentId} in {ElapsedMs}ms (RemovedCount={RemovedCount})",
            "remove_suggestions",
            agentId,
            sw.ElapsedMilliseconds,
            removed);
        return new McpRemoveSuggestionsResponse(agentId, removed);
    }

    private static McpSuggestionItem ToMcpItem(AgentSuggestionReadItem item) => new(
        item.RecipeId,
        item.Intent,
        item.Priority,
        item.CreatedAt,
        item.UpdatedAt,
        item.ExpiresAt);
}
