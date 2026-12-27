using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services;

public static class RecipeFocusClassifier
{
    public const string Beef = "beef";
    public const string Poultry = "poultry";
    public const string Pork = "pork";
    public const string Fish = "fish";
    public const string Pasta = "pasta";

    public static readonly string[] BuiltInFocuses = [Beef, Poultry, Pork, Fish, Pasta];

    private static readonly HashSet<string> BuiltInFocusSet = new(BuiltInFocuses, StringComparer.OrdinalIgnoreCase);

    private static readonly HashSet<string> NonVegetarianFocuses = new([Beef, Poultry, Pork, Fish], StringComparer.OrdinalIgnoreCase);

    private static readonly Regex CondimentOrStockRegex = new(
        @"\b(?:fish\s+sauce|sauce\s+de\s+poisson|sauce\s+poisson|nuoc[\s-]+mam|oyster\s+sauce|sauce\s+aux\s+huitres|sauce\s+huitre|worcestershire(?:\s+sauce)?|anchovy\s+paste|pate\s+d'anchois|chicken\s+(?:broth|stock)|bouillon\s+de\s+poulet|beef\s+(?:broth|stock)|bouillon\s+de\s+boeuf|pork\s+(?:broth|stock)|bouillon\s+de\s+porc|fish\s+(?:broth|stock)|fumet\s+de\s+poisson|bouillon\s+de\s+poisson|clam\s+juice|jus\s+de\s+palourde|shrimp\s+paste|pate\s+de\s+crevettes|bonito\s+flakes|dashi|dans\s+(?:un|des|les)\s+moules?|moules?\s+(?:a|en|pour))\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly (string Focus, Regex Pattern)[] FocusPatterns =
    [
        (Beef, BuildWordRegex(
            "beef", "boeuf", "steak", "brisket", "sirloin", "ribeye", "ground beef", "boeuf hache",
            "veal", "veau", "roast beef", "roti de boeuf", "entrecote", "bavette", "onglet",
            "bourguignon", "short ribs", "flank steak", "chuck roast", "beef chuck", "prime rib",
            "t-bone", "filet mignon", "meatball", "meatballs", "boulette de boeuf", "boulettes de boeuf")),
        (Poultry, BuildWordRegex(
            "chicken", "poulet", "turkey", "dinde", "dindon", "duck", "canard", "poultry", "volaille",
            "quail", "caille", "cornish hen", "pintade", "hen", "poule", "chapon", "capon")),
        (Pork, BuildWordRegex(
            "pork", "porc", "bacon", "ham", "jambon", "prosciutto", "pancetta", "guanciale",
            "sausage", "saucisse", "saucisses", "chorizo", "salami", "pepperoni",
            "pork ribs", "baby back ribs", "spare ribs", "spareribs", "bbq ribs",
            "cotes levees", "pork chop", "pork chops", "cotelette de porc", "cotelettes de porc",
            "filet de porc", "pork tenderloin", "pork loin", "longe de porc", "pork shoulder",
            "epaule de porc", "lardon", "lardons", "pulled pork", "porc effiloche", "carnitas",
            "kielbasa", "bratwurst", "andouille", "boudin", "charcuterie")),
        (Fish, BuildWordRegex(
            "fish", "poisson", "poissons", "salmon", "saumon", "cod", "morue", "cabillaud",
            "tuna", "thon", "trout", "truite", "halibut", "fletan", "haddock", "aiglefin",
            "tilapia", "mackerel", "maquereau", "sardine", "sardines", "herring", "hareng",
            "snapper", "vivaneau", "sea bass", "loup de mer", "bar de mer", "perch", "perche",
            "sole", "flounder", "filet de plie", "filets de plie", "plie grise", "plie canadienne",
            "mahi", "swordfish", "espadon", "catfish", "barbotte",
            "shrimp", "crevette", "crevettes", "prawn", "prawns", "scallop", "scallops",
            "petoncle", "petoncles", "coquille saint-jacques", "mussel", "mussels", "moules",
            "clam", "clams", "palourde", "palourdes", "lobster", "homard", "crab", "crabe",
            "squid", "calmar", "calamari", "octopus", "pieuvre", "poulpe", "seafood", "fruits de mer",
            "anchovy", "anchovies", "anchois", "bouillabaisse", "ceviche", "gravlax")),
        (Pasta, BuildWordRegex(
            "pasta", "pates", "spaghetti", "penne", "rigatoni", "fusilli", "linguine",
            "fettuccine", "tagliatelle", "macaroni", "lasagne", "lasagna", "ravioli",
            "tortellini", "gnocchi", "orzo", "farfalle", "pappardelle", "bucatini", "ziti",
            "orecchiette", "cannelloni", "manicotti", "vermicelli", "noodle", "noodles",
            "nouille", "nouilles", "ramen", "udon", "soba", "pad thai", "chow mein", "lo mein",
            "capellini", "angel hair", "cavatappi", "rotini", "conchiglie", "paccheri", "tagliolini"))
    ];

    public static bool IsBuiltInFocus(string? value) =>
        !string.IsNullOrWhiteSpace(value) && BuiltInFocusSet.Contains(value.Trim());

    public static string[] NormalizeFocuses(IEnumerable<string>? values, bool? isVegetarian = null)
    {
        if (values is null) return [];

        return values
            .Select(value => value?.Trim().ToLowerInvariant())
            .Where(value => value is not null && BuiltInFocusSet.Contains(value))
            .Cast<string>()
            .Where(value => isVegetarian != true || !NonVegetarianFocuses.Contains(value))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(value => value, StringComparer.Ordinal)
            .ToArray();
    }

    public static string[] Classify(Recipe recipe)
    {
        if (recipe.Focuses is not null)
        {
            return NormalizeFocuses(recipe.Focuses, recipe.IsVegetarian);
        }

        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(recipe.Name))
        {
            parts.Add(recipe.Name);
        }
        if (!string.IsNullOrWhiteSpace(recipe.Description))
        {
            parts.Add(recipe.Description);
        }
        parts.AddRange(RecipeMapper.GetUnscaledIngredientLines(recipe));

        var cleaned = CondimentOrStockRegex.Replace(FoldForMatching(string.Join("\n", parts)), " ");
        var matched = new List<string>();
        foreach (var (focus, pattern) in FocusPatterns)
        {
            if (recipe.IsVegetarian == true && NonVegetarianFocuses.Contains(focus))
            {
                continue;
            }
            if (pattern.IsMatch(cleaned))
            {
                matched.Add(focus);
            }
        }

        return NormalizeFocuses(matched, recipe.IsVegetarian);
    }

    private static string FoldForMatching(string input)
    {
        var expanded = input
            .Replace("œ", "oe", StringComparison.Ordinal)
            .Replace("Œ", "oe", StringComparison.Ordinal)
            .Replace("æ", "ae", StringComparison.Ordinal)
            .Replace("Æ", "ae", StringComparison.Ordinal)
            .Replace('’', '\'');
        var decomposed = expanded.Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(decomposed.Length);
        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
            {
                builder.Append(char.ToLowerInvariant(ch));
            }
        }
        return builder.ToString().Normalize(NormalizationForm.FormC);
    }

    private static Regex BuildWordRegex(params string[] terms)
    {
        var alternation = string.Join("|", terms
            .Select(term => FoldForMatching(term))
            .Select(Regex.Escape));
        return new Regex($@"\b(?:{alternation})\b", RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant);
    }
}
