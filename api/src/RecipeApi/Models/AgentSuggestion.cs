namespace RecipeApi.Models;

public enum AgentSuggestionIntent : short
{
    Boost = 0,
    Show = 1,
    Hide = 2
}

public sealed class AgentSuggestion
{
    public string AgentId { get; set; } = string.Empty;
    public Guid RecipeId { get; set; }
    public AgentSuggestionIntent Intent { get; set; }
    public int? Priority { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
}
