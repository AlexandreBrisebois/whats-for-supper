using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Services;

/// <summary>No implicit culinary standard or generic count conversion.</summary>
internal readonly record struct GroceryUnit(string? Text, int Numerator, int Denominator)
{
    internal string Bucket => Text ?? "";

    private static string? Normalize(string? raw) =>
        raw is null ? null : Regex.Replace(raw.Normalize(NormalizationForm.FormC).Trim().ToLowerInvariant(), @"\s+", " ");

    internal static bool UsesDecimalDisplay(string? raw) => Normalize(raw) is
        "mg" or "milligram" or "milligrams" or "milligramme" or "milligrammes" or
        "g" or "gram" or "grams" or "gramme" or "grammes" or
        "kg" or "kilogram" or "kilograms" or "kilogramme" or "kilogrammes" or
        "ml" or "milliliter" or "milliliters" or "millilitre" or "millilitres" or
        "cl" or "centiliter" or "centiliters" or "centilitre" or "centilitres" or
        "dl" or "deciliter" or "deciliters" or "decilitre" or "decilitres" or
        "l" or "liter" or "liters" or "litre" or "litres";

    internal static GroceryUnit Read(string? raw) => Normalize(raw) switch
    {
        "g" or "gram" or "grams" or "gramme" or "grammes" => new("g", 1, 1),
        "kg" or "kilogram" or "kilograms" or "kilogramme" or "kilogrammes" => new("g", 1000, 1),
        "mg" or "milligram" or "milligrams" or "milligramme" or "milligrammes" => new("g", 1, 1000),
        "ml" or "milliliter" or "milliliters" or "millilitre" or "millilitres" => new("ml", 1, 1),
        "l" or "liter" or "liters" or "litre" or "litres" => new("ml", 1000, 1),
        "cl" => new("ml", 10, 1),
        "dl" => new("ml", 100, 1),
        "cup" or "cups" or "tasse" or "tasses" => new("cup", 1, 1),
        "tsp" or "tsp." or "tsps" or "teaspoon" or "teaspoons" or "c. à thé" or "c à thé" or "cuillère à thé" or "cuillères à thé" or "cuillerée à thé" or "cuillerées à thé" => new("tsp", 1, 1),
        "tbsp" or "tbsp." or "tbsps" or "tablespoon" or "tablespoons" or "c. à soupe" or "c à soupe" or "cuillère à soupe" or "cuillères à soupe" or "cuillerée à soupe" or "cuillerées à soupe" => new("tbsp", 1, 1),
        _ => new(raw, 1, 1),
    };
}
