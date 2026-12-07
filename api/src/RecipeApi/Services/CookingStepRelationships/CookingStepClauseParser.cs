using System.Text.RegularExpressions;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepRelationshipModels;

namespace RecipeApi.Services;

internal static class CookingStepClauseParser
{
    internal static Clause? Parse(string text, RecipeIngredientLineDto row)
    {
        if (string.IsNullOrWhiteSpace(row.Description) || text.IndexOfAny(['\r', '\n']) >= 0
            || !text.Contains(row.Description, StringComparison.OrdinalIgnoreCase)) return null;
        var fixedClause = ParseFixed(text, row);
        if (fixedClause is not null) return fixedClause;
        const string amount = @"(?<amount>[0-9¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞][0-9¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞/.,–\- \t]*)";
        var measurement = @"(?<measurement>" + amount + (row.Unit is null ? "" : @"[ \t]+" + Regex.Escape(row.Unit.Text)) + ")";
        var noun = Regex.Escape(row.Description);
        var halfPatterns = new[]
        {
            @"\A[ \t]*(?:Add|Use|Cook|Boil|Mix)[ \t]+(?<relative>half)[ \t]+(?:of[ \t]+)?the[ \t]+" + noun + @"[ \t]+\(" + measurement + @"\)\.?[ \t]*\z",
            @"\A[ \t]*(?:Ajouter|Ajoutez|Utiliser|Utilisez|Cuire|Faire cuire|Faites cuire|Mélanger|Mélangez)[ \t]+la[ \t]+(?<relative>moitié)[ \t]+(?:de la[ \t]+|du[ \t]+|des[ \t]+|de l['’])" + noun + @"[ \t]+\(" + measurement + @"\)\.?[ \t]*\z"
        };
        foreach (var pattern in halfPatterns)
        {
            var match = Regex.Match(text, pattern, Options, MatchTimeout);
            if (!match.Success) continue;
            var quantity = QuantityMath.Parse(match.Groups["amount"].Value.Trim());
            if (quantity is null || !QuantityMath.IsCanonical(quantity)) return null;
            var relative = match.Groups["relative"];
            var annotation = match.Groups["measurement"];
            return new(new(relative.Index, relative.Index + relative.Length, relative.Value), quantity, "fraction",
                new(annotation.Index, annotation.Index + annotation.Length, annotation.Value));
        }
        var patterns = new (string Role, string Pattern)[]
        {
            ("whole", @"\A[ \t]*(?:Add|Use|Cook|Boil|Mix)[ \t]+all[ \t]+" + measurement + @"[ \t]+(?:of[ \t]+)?" + noun + @"\.?[ \t]*\z"),
            ("whole", @"\A[ \t]*(?:Ajouter|Ajoutez|Utiliser|Utilisez|Cuire|Faire cuire|Faites cuire|Mélanger|Mélangez)[ \t]+(?:tous les|toutes les|la totalité des)[ \t]+" + measurement + @"[ \t]+(?:de[ \t]+|d['’])?" + noun + @"\.?[ \t]*\z"),
            ("absolute", @"\A[ \t]*(?:Add|Use|Cook|Boil|Mix)[ \t]+" + measurement + @"[ \t]+(?:of[ \t]+)?" + noun + @"\.?[ \t]*\z"),
            ("absolute", @"\A[ \t]*(?:Ajouter|Ajoutez|Utiliser|Utilisez|Cuire|Faire cuire|Faites cuire|Mélanger|Mélangez)[ \t]+" + measurement + @"[ \t]+(?:de[ \t]+|d['’])?" + noun + @"\.?[ \t]*\z")
        };
        foreach (var (role, pattern) in patterns)
        {
            var match = Regex.Match(text, pattern, Options, MatchTimeout);
            if (!match.Success) continue;
            var quantity = QuantityMath.Parse(match.Groups["amount"].Value.Trim());
            if (quantity is null || !QuantityMath.IsCanonical(quantity)) return null;
            var span = match.Groups["measurement"];
            return new(new(span.Index, span.Index + span.Length, span.Value), quantity, role);
        }
        return null;
    }

    // Fixed intent must be affirmative in the saved clause. A matching amount,
    // provider role or the ingredient's own scaling policy cannot supply it.
    internal static Clause? ParseFixed(string text, RecipeIngredientLineDto row)
    {
        if (row.Unit is null) return null;
        const string amount = @"(?<amount>[0-9¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞][0-9¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞/.,–\- \t]*)";
        var measurement = @"(?<measurement>" + amount + @"[ \t]+" + Regex.Escape(row.Unit.Text) + ")";
        var noun = Regex.Escape(row.Description);
        var pattern = @"\A[ \t]*(?:For[ \t]+any[ \t]+number[ \t]+of[ \t]+portions,[ \t]+use[ \t]+exactly[ \t]+" +
            measurement + @"[ \t]+(?:of[ \t]+)?" + noun +
            @"|Quel[ \t]+que[ \t]+soit[ \t]+le[ \t]+nombre[ \t]+de[ \t]+portions,[ \t]+utilisez[ \t]+exactement[ \t]+" +
            measurement + @"[ \t]+(?:de[ \t]+|d['’])" + noun + @")\.?[ \t]*\z";
        var match = Regex.Match(text, pattern, Options, MatchTimeout);
        if (!match.Success) return null;
        var quantity = QuantityMath.Parse(match.Groups["amount"].Value.Trim());
        if (quantity is not { Kind: "scalar", Value.N: not "0" } || !QuantityMath.IsCanonical(quantity)) return null;
        var span = match.Groups["measurement"];
        return new(new(span.Index, span.Index + span.Length, span.Value), quantity, "fixed");
    }

    internal static Span? ParseFinalRemainder(string text, RecipeIngredientLineDto row)
    {
        var noun = Regex.Escape(row.Description);
        var pattern = @"\A[ \t]*(?:Finally,[ \t]+(?:use|add)[ \t]+all[ \t]+the[ \t]+(?<remainder>remaining)[ \t]+" + noun +
            @"|Enfin,[ \t]+(?:utilisez|ajoutez)[ \t]+tout[ \t]+le[ \t]+(?<remainder>reste)[ \t]+(?:de[ \t]+|d['’])" + noun + @")\.?[ \t]*\z";
        var match = Regex.Match(text, pattern, Options, MatchTimeout);
        if (!match.Success) return null;
        var span = match.Groups["remainder"];
        return new(span.Index, span.Index + span.Length, span.Value);
    }

    internal static bool UsableRow(StructuredRecipeContent content, RecipeIngredientLineDto row) =>
        row.Id != Guid.Empty && content.IngredientLines.Count(other => other.Id == row.Id) == 1 &&
        row.Amount is not null && QuantityMath.IsCanonical(row.Amount) && row.Scaling == "proportional" && row.Package is null &&
        !string.IsNullOrWhiteSpace(row.Description) && row.Description.IndexOfAny(['\r', '\n', '.', ';', ':', '!', '?']) < 0 &&
        content.IngredientLines.Count(other => string.Equals(other.Description, row.Description, StringComparison.OrdinalIgnoreCase)) == 1;

    internal static bool UsableFixedRow(StructuredRecipeContent content, RecipeIngredientLineDto row) =>
        row.Id != Guid.Empty && content.IngredientLines.Count(other => other.Id == row.Id) == 1 &&
        row.Scaling is "proportional" or "fixed" && row.Package is null && FixedAmount(row, row.Amount) &&
        !string.IsNullOrWhiteSpace(row.Description) && row.Description.IndexOfAny(['\r', '\n', '.', ';', ':', '!', '?']) < 0 &&
        content.IngredientLines.Count(other => string.Equals(other.Description, row.Description, StringComparison.OrdinalIgnoreCase)) == 1;

    // Standalone fixed uses are not an exhaustive allocation. In particular,
    // total corrections do not redistribute or impose a new bound on the use.
    internal static bool FixedAmount(RecipeIngredientLineDto row, GroceryQuantity? amount) =>
        row.Amount is { Kind: "scalar", Value.N: not "0" } && QuantityMath.IsCanonical(row.Amount) &&
        amount is { Kind: "scalar", Value.N: not "0" } && QuantityMath.IsCanonical(amount) && row.Unit is not null &&
        GroceryUnit.Read(row.Unit.Text).Bucket is "g" or "ml" or "cup" or "tsp" or "tbsp";

    internal static bool HalfAmount(RecipeIngredientLineDto row, GroceryQuantity amount) =>
        row.Unit is not null && row.Amount is { Kind: "scalar", Value.N: not "0" } &&
        amount is { Kind: "scalar", Value.N: not "0" } &&
        QuantityMath.Multiply(row.Amount, HalfFraction) == amount;

    internal static bool PartialAmount(RecipeIngredientLineDto row, GroceryQuantity amount) =>
        row.Unit is not null && row.Amount is { Kind: "scalar" } && amount is { Kind: "scalar", Value.N: not "0" } &&
        QuantityMath.SubtractScalar(row.Amount, amount) is { Value.N: not "0" };

    internal static bool Unambiguous(StructuredRecipeContent content, RecipeInstructionStepDto[] steps, RecipeIngredientLineDto row, StructuredRecipeContent? previous)
    {
        if (!UsableRow(content, row) && !UsableFixedRow(content, row)) return false;
        if (!steps.Any(step => step.Text.Contains(row.Description, StringComparison.OrdinalIgnoreCase))) return false;
        var mention = new Regex(@"(?<![\p{L}\p{N}])" + Regex.Escape(row.Description) + @"(?![\p{L}\p{N}])", Options, MatchTimeout);
        var mentions = steps.Select(step => (Step: step, Count: mention.Matches(step.Text).Count))
            .Where(item => item.Count != 0).ToArray();
        var fixedUse = mentions.Length == 1 && mentions[0].Count == 1 && Parse(mentions[0].Step.Text, row)?.Role == "fixed";
        if (fixedUse ? !UsableFixedRow(content, row) || mentions[0].Step.Id == Guid.Empty ||
            steps.Count(step => step.Id == mentions[0].Step.Id) != 1 || string.IsNullOrEmpty(mentions[0].Step.TextRevision) ||
            string.IsNullOrEmpty(content.SourceRevision) || string.IsNullOrEmpty(content.ContentRevision) : !UsableRow(content, row)) return false;
        // Repetition is not ambiguity when every mentioning step independently
        // states one closed absolute use. It proves neither a whole use nor an
        // exhaustive allocation, even when the explicit amounts sum to the total.
        var independent = mentions.Length == 1 && mentions[0].Count == 1 ||
            mentions.Length > 1 && mentions.All(item => item.Count == 1 && Parse(item.Step.Text, row)?.Role == "absolute");
        return independent && steps.All(step => !PartialOrConditional.IsMatch(step.Text) ||
            Parse(step.Text, row)?.Role == "fraction" || IndependentPartial(content, row, step.Text, previous));
    }

    // A partial clause with no established subject can affect this row. A closed
    // clause explicitly naming another unique saved row does not. This does not
    // create or validate that other row's partial allocation.
    private static bool IndependentPartial(StructuredRecipeContent content, RecipeIngredientLineDto selected, string text, StructuredRecipeContent? previous) =>
        CookingStepPerItemDiscovery.IndependentPerItemStep(content, selected, text, previous) || content.IngredientLines.Where(row => row.Id != selected.Id && !string.IsNullOrWhiteSpace(row.Description) &&
            content.IngredientLines.Count(other => string.Equals(other.Description, row.Description, StringComparison.OrdinalIgnoreCase)) == 1)
        .Any(row => Parse(text, row)?.Role == "fraction" || ParseFinalRemainder(text, row) is not null || Regex.IsMatch(text,
            @"\A[ \t]*(?:(?:Add|Use|Reserve)[ \t]+(?:half[ \t]+(?:of[ \t]+)?(?:the[ \t]+)?|some[ \t]+(?:of[ \t]+the[ \t]+)?|the[ \t]+remaining[ \t]+)|(?:Ajouter|Ajoutez|Réserver|Réservez)[ \t]+la moitié[ \t]+(?:de la[ \t]+|du[ \t]+|des[ \t]+|de l['’]))" +
            Regex.Escape(row.Description) + @"\.?[ \t]*\z", Options, MatchTimeout));
}
