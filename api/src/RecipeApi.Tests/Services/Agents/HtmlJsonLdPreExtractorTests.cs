using RecipeApi.Services.Agents;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public sealed class HtmlJsonLdPreExtractorTests
{
    [Fact]
    public void PrepareForPrompt_ExtractsJsonLdBeyond50kAndStripsNoiseBeforeCapping()
    {
        var noisePadding = "<style>.a{color:red}</style><svg><path d='M0 0'/></svg><script>var x=1;</script><!-- comment -->"
            + new string(' ', 140_000);
        const string recipeJsonLd = """
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Tarte aux pommes","recipeIngredient":["6 pommes"],"recipeInstructions":[{"@type":"HowToStep","text":"Cuire 45 minutes."}]}</script>
            """;
        var html = $"<html><head>{noisePadding}</head><body>{recipeJsonLd}<noscript>Enable JS</noscript><main><p>Bon appétit</p></main></body></html>";

        var prepared = HtmlJsonLdPreExtractor.PrepareForPrompt(html, maxChars: 50_000);

        Assert.Contains("Tarte aux pommes", prepared, StringComparison.Ordinal);
        Assert.Contains("EXTRACTED JSON-LD:", prepared, StringComparison.Ordinal);
        Assert.DoesNotContain(".a{color:red}", prepared, StringComparison.Ordinal);
        Assert.DoesNotContain("<svg>", prepared, StringComparison.Ordinal);
        Assert.DoesNotContain("var x=1;", prepared, StringComparison.Ordinal);
        Assert.DoesNotContain("Enable JS", prepared, StringComparison.Ordinal);
        Assert.True(prepared.Length <= 50_000);
    }
}
