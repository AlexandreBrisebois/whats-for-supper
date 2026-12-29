using RecipeApi.Infrastructure;

namespace RecipeApi.Mcp;

public sealed class McpAgentContext(IHttpContextAccessor httpContextAccessor)
{
    public string GetRequiredAgentId()
    {
        var httpContext = httpContextAccessor.HttpContext
            ?? throw new InvalidOperationException("No active HTTP context for MCP request.");
        if (httpContext.Items.TryGetValue(AgentIdResolver.HeaderName, out var cached) && cached is string resolved && !string.IsNullOrEmpty(resolved))
            return resolved;
        if (AgentIdResolver.TryResolve(httpContext.Request.Headers, out var parsed))
            return parsed;
        throw new InvalidOperationException($"Missing or invalid {AgentIdResolver.HeaderName} header.");
    }
}
