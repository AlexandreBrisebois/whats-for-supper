namespace RecipeApi.Mcp.Models;

public sealed record McpSuggestionInput(
    Guid RecipeId,
    string Intent,
    int? Priority = null,
    int? TtlSeconds = null);

public sealed record McpSuggestionItem(
    Guid RecipeId,
    string Intent,
    int? Priority,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    DateTimeOffset ExpiresAt);

public sealed record McpSuggestionListResponse(
    string AgentId,
    IReadOnlyList<McpSuggestionItem> Items);

public sealed record McpRemoveSuggestionsResponse(
    string AgentId,
    int RemovedCount);
