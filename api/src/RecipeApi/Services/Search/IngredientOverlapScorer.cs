using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Services;

public sealed record IngredientOverlapScore(
    bool IsActive,
    int MatchedTerms,
    int TotalTerms,
    double OverlapRatio,
    bool IsStrongNameMatch,
    double Boost);

public static partial class IngredientOverlapScorer
{
    public const double OverlapWeight = 2.0;
    public const double StrongNameMatchBonus = 2.2;

    private static readonly HashSet<string> ConnectorWords = new(StringComparer.Ordinal)
    {
        "and", "or", "with", "without", "in", "on", "of", "the", "a", "an", "for",
        "et", "ou", "avec", "sans", "de", "du", "des", "la", "le", "les", "au", "aux", "en", "pour"
    };

    public static IReadOnlyList<string> ExtractQueryTerms(string? query)
    {
        if (string.IsNullOrWhiteSpace(query)) return [];

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var terms = new List<string>();
        foreach (Match match in TokenRegex().Matches(query))
        {
            var folded = FoldToken(match.Value);
            if (folded.Length == 0 || ConnectorWords.Contains(folded)) continue;
            if (seen.Add(folded)) terms.Add(folded);
        }

        return terms;
    }

    public static string NormalizeInflection(string foldedToken)
    {
        if (string.IsNullOrEmpty(foldedToken)) return foldedToken;

        if (foldedToken.Length > 4 && foldedToken.EndsWith("ies", StringComparison.Ordinal))
            return string.Concat(foldedToken.AsSpan(0, foldedToken.Length - 3), "y");

        if (foldedToken.Length > 4 && (
            foldedToken.EndsWith("oes", StringComparison.Ordinal) ||
            foldedToken.EndsWith("ches", StringComparison.Ordinal) ||
            foldedToken.EndsWith("shes", StringComparison.Ordinal) ||
            foldedToken.EndsWith("xes", StringComparison.Ordinal) ||
            foldedToken.EndsWith("sses", StringComparison.Ordinal) ||
            foldedToken.EndsWith("zes", StringComparison.Ordinal)))
            return foldedToken[..^2];

        if (foldedToken.Length > 3 && foldedToken.EndsWith('s') && !foldedToken.EndsWith("ss", StringComparison.Ordinal))
            return foldedToken[..^1];

        return foldedToken;
    }

    public static string BuildAccentInsensitiveRegex(string foldedToken)
    {
        var builder = new StringBuilder(foldedToken.Length * 4);
        foreach (var ch in foldedToken)
        {
            builder.Append(ch switch
            {
                'a' => "[aàâäáãå]",
                'c' => "[cç]",
                'e' => "[eéèêë]",
                'i' => "[iîïíì]",
                'n' => "[nñ]",
                'o' => "[oôöóòõ]",
                'u' => "[uùûüú]",
                'y' => "[yÿý]",
                _ => Regex.Escape(ch.ToString())
            });
        }

        return builder.ToString();
    }

    public static IngredientOverlapScore Score(string? query, string? recipeName, string? ingredientsJson) =>
        Score(query, recipeName, RecipeSearchDocumentBuilder.ReadIngredients(ingredientsJson));

    public static IngredientOverlapScore Score(string? query, string? recipeName, IEnumerable<string> ingredientLines)
    {
        var queryTerms = ExtractQueryTerms(query);
        if (queryTerms.Count < 2)
            return new IngredientOverlapScore(false, 0, queryTerms.Count, 0d, false, 0d);

        var ingredientTokens = new HashSet<string>(StringComparer.Ordinal);
        foreach (var line in ingredientLines)
            AddFoldedTokens(line, ingredientTokens);

        var matchedTerms = 0;
        foreach (var term in queryTerms)
        {
            if (ingredientTokens.Contains(term) || ingredientTokens.Contains(NormalizeInflection(term)))
                matchedTerms++;
        }

        var overlapRatio = matchedTerms / (double)queryTerms.Count;
        var isStrongNameMatch = IsStrongRecipeNameMatch(query!, queryTerms, recipeName);
        var boost = (overlapRatio * OverlapWeight) + (isStrongNameMatch ? StrongNameMatchBonus : 0d);

        return new IngredientOverlapScore(true, matchedTerms, queryTerms.Count, overlapRatio, isStrongNameMatch, boost);
    }

    private static bool IsStrongRecipeNameMatch(string query, IReadOnlyList<string> queryTerms, string? recipeName)
    {
        if (string.IsNullOrWhiteSpace(recipeName)) return false;

        var nameTokens = new List<string>();
        var nameTokenSet = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match match in TokenRegex().Matches(recipeName))
        {
            var folded = FoldToken(match.Value);
            if (folded.Length == 0) continue;
            nameTokens.Add(folded);
            nameTokenSet.Add(folded);
            nameTokenSet.Add(NormalizeInflection(folded));
        }

        if (nameTokens.Count == 0) return false;

        var foldedNamePhrase = string.Join(' ', nameTokens);
        var foldedQueryTokens = TokenRegex().Matches(query)
            .Select(match => FoldToken(match.Value))
            .Where(token => token.Length > 0);
        var foldedQueryPhrase = string.Join(' ', foldedQueryTokens);
        var meaningfulQueryPhrase = string.Join(' ', queryTerms);

        return (!string.IsNullOrEmpty(foldedQueryPhrase) && foldedNamePhrase.Contains(foldedQueryPhrase, StringComparison.Ordinal))
            || foldedNamePhrase.Contains(meaningfulQueryPhrase, StringComparison.Ordinal)
            || queryTerms.All(term => nameTokenSet.Contains(term) || nameTokenSet.Contains(NormalizeInflection(term)));
    }

    private static void AddFoldedTokens(string? text, HashSet<string> destination)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        foreach (Match match in TokenRegex().Matches(text))
        {
            var folded = FoldToken(match.Value);
            if (folded.Length == 0) continue;
            destination.Add(folded);
            destination.Add(NormalizeInflection(folded));
        }
    }

    private static string FoldToken(string value)
    {
        var decomposed = value.Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(decomposed.Length);
        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
                builder.Append(ch);
        }

        return builder.ToString().Normalize(NormalizationForm.FormKC).ToLowerInvariant();
    }

    [GeneratedRegex(@"[\p{L}\p{N}]+")]
    private static partial Regex TokenRegex();
}
