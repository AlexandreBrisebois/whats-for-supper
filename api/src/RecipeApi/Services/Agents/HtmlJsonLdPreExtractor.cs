using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Services.Agents;

public static partial class HtmlJsonLdPreExtractor
{
    [GeneratedRegex(@"<script\b[^>]*type\s*=\s*[""']application/ld\+json[""'][^>]*>(?<json>[\s\S]*?)</script>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex JsonLdScriptRegex();

    [GeneratedRegex(@"<!--[\s\S]*?-->", RegexOptions.CultureInvariant)]
    private static partial Regex HtmlCommentRegex();

    [GeneratedRegex(@"<(style|script|svg|noscript)\b[^>]*>[\s\S]*?</\1>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex NoiseBlockRegex();

    [GeneratedRegex(@"\s{2,}", RegexOptions.CultureInvariant)]
    private static partial Regex ExcessWhitespaceRegex();

    public static string PrepareForPrompt(string? rawHtml, int maxChars = 50_000)
    {
        if (string.IsNullOrWhiteSpace(rawHtml) || maxChars <= 0)
            return string.Empty;

        var ldBlocks = new List<string>();
        foreach (Match match in JsonLdScriptRegex().Matches(rawHtml))
        {
            var body = match.Groups["json"].Value.Trim();
            if (!string.IsNullOrEmpty(body))
                ldBlocks.Add(body);
        }

        ldBlocks.Sort((a, b) =>
        {
            var aRecipe = a.Contains("Recipe", StringComparison.OrdinalIgnoreCase) ? 0 : 1;
            var bRecipe = b.Contains("Recipe", StringComparison.OrdinalIgnoreCase) ? 0 : 1;
            return aRecipe.CompareTo(bRecipe);
        });

        var stripped = HtmlCommentRegex().Replace(rawHtml, " ");
        stripped = NoiseBlockRegex().Replace(stripped, " ");
        stripped = ExcessWhitespaceRegex().Replace(stripped, " ").Trim();

        if (ldBlocks.Count == 0)
            return stripped.Length > maxChars ? stripped[..maxChars] : stripped;

        var sb = new StringBuilder();
        sb.Append("EXTRACTED JSON-LD:\n");
        foreach (var block in ldBlocks)
        {
            if (sb.Length + block.Length + 2 > maxChars)
                break;
            sb.Append(block).Append("\n\n");
        }

        var remaining = maxChars - sb.Length - 18;
        if (remaining > 0 && stripped.Length > 0)
        {
            sb.Append("CLEANED HTML:\n");
            sb.Append(stripped.Length > remaining ? stripped[..remaining] : stripped);
        }

        var result = sb.ToString();
        return result.Length > maxChars ? result[..maxChars] : result;
    }
}
