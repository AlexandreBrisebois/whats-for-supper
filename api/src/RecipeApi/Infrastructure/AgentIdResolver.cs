using System.Text.RegularExpressions;

namespace RecipeApi.Infrastructure;

public static partial class AgentIdResolver
{
    public const string HeaderName = "X-Agent-Id";
    public const int MaxLength = 64;

    [GeneratedRegex("^[A-Za-z0-9._-]+$", RegexOptions.CultureInvariant)]
    private static partial Regex AllowedPattern();

    public static bool TryResolve(IHeaderDictionary headers, out string agentId)
    {
        agentId = string.Empty;
        if (!headers.TryGetValue(HeaderName, out var values) || values.Count != 1)
            return false;

        var candidate = values[0]?.Trim();
        if (string.IsNullOrEmpty(candidate) || candidate.Length > MaxLength)
            return false;

        if (!AllowedPattern().IsMatch(candidate))
            return false;

        agentId = candidate;
        return true;
    }
}
