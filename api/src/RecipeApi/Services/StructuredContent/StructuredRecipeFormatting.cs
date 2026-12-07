using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class StructuredRecipeFormatting
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal static readonly string[] ProtectedFacts = ["description", "amount", "amountText", "unit", "scaling", "package", "shopping"];

    internal static string InspectContentRevision(Recipe recipe) =>
        Read(recipe)?.ContentRevision ?? RecipeContentRevision.Legacy(recipe);

    internal static string InspectSourceRevision(Recipe recipe) =>
        Read(recipe)?.SourceRevision ?? "source." + Hash(new { recipe.SourceUrl, Source = NormalizeJson(recipe.RawMetadata) });

    internal static StructuredRecipeContent? Read(Recipe recipe) => recipe.StructuredContent is null ? null
        : JsonSerializer.Deserialize<StructuredRecipeContent>(recipe.StructuredContent, Json)
            ?? throw new InvalidDataException("Invalid saved canonical recipe content.");

    internal static string Render(RecipeIngredientLineDto row)
    {
        var text = string.Join(" ", new[] { row.AmountText ?? Format(row.Amount, row.Unit?.Text), row.Unit?.Text, row.Description }.Where(x => x is not null));
        // Step projection requests only a measured quantity with an empty
        // description. Its numeric source span must never acquire a capacity.
        return string.IsNullOrEmpty(row.Description) ? text : DeclaredPackagePresentation.Append(text, row.Package);
    }

    internal static string? Format(GroceryQuantity? value, string? unitText = null)
    {
        if (value is null) return null;
        var scalar = GroceryUnit.UsesDecimalDisplay(unitText)
            ? (Func<GroceryRational, string>)DecimalScalar
            : MixedScalar;
        return value.Kind == "scalar" ? scalar(value.Value!) : $"{scalar(value.Min!)}–{scalar(value.Max!)}";
    }

    internal static string? FormatRaw(GroceryQuantity? value) =>
        value is null ? null : value.Kind == "scalar" ? Scalar(value.Value!) : $"{Scalar(value.Min!)}–{Scalar(value.Max!)}";

    internal static string NewRevision() => Guid.NewGuid().ToString("N");

    internal static JsonDocument? Metadata(string? raw)
    {
        try { return string.IsNullOrWhiteSpace(raw) ? null : JsonDocument.Parse(raw); }
        catch (JsonException) { return null; }
    }

    internal static string? Text(JsonElement item, string key)
        => item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
            ? string.IsNullOrWhiteSpace(value.GetString()) ? null : value.GetString() : null;

    internal static string? NumericToken(JsonElement item, string key) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Number
            ? value.GetRawText() : null;

    internal static string NormalizeJson(string? value)
    {
        if (value is null) return "null";
        using var document = JsonDocument.Parse(value);
        object? Sort(JsonElement element) => element.ValueKind switch
        {
            JsonValueKind.Object => element.EnumerateObject().OrderBy(x => x.Name, StringComparer.Ordinal).ToDictionary(x => x.Name, x => Sort(x.Value)),
            JsonValueKind.Array => element.EnumerateArray().Select(Sort).ToArray(),
            _ => element.Clone()
        };
        return JsonSerializer.Serialize(Sort(document.RootElement));
    }

    internal static string Hash<T>(T value) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value, Json)));

    private static string Scalar(GroceryRational value) => value.D == "1" ? value.N : $"{value.N}/{value.D}";

    private static string DecimalScalar(GroceryRational value)
    {
        var n = BigInteger.Parse(value.N, CultureInfo.InvariantCulture);
        var d = BigInteger.Parse(value.D, CultureInfo.InvariantCulture);
        var scaled = (n * 100 + d / 2) / d;
        var whole = BigInteger.DivRem(scaled, 100, out var frac);
        if (frac.IsZero) return whole.ToString(CultureInfo.InvariantCulture);
        var fracInt = (int)frac;
        var fracText = fracInt % 10 == 0
            ? (fracInt / 10).ToString(CultureInfo.InvariantCulture)
            : fracInt.ToString("D2", CultureInfo.InvariantCulture);
        return $"{whole.ToString(CultureInfo.InvariantCulture)}.{fracText}";
    }

    private static string MixedScalar(GroceryRational value)
    {
        var n = BigInteger.Parse(value.N, CultureInfo.InvariantCulture);
        var d = BigInteger.Parse(value.D, CultureInfo.InvariantCulture);
        var gcd = BigInteger.GreatestCommonDivisor(n, d);
        n /= gcd;
        d /= gcd;
        var whole = BigInteger.DivRem(n, d, out var rem);
        if (rem.IsZero) return whole.ToString(CultureInfo.InvariantCulture);
        if (whole.IsZero) return $"{rem.ToString(CultureInfo.InvariantCulture)}/{d.ToString(CultureInfo.InvariantCulture)}";
        return $"{whole.ToString(CultureInfo.InvariantCulture)} {rem.ToString(CultureInfo.InvariantCulture)}/{d.ToString(CultureInfo.InvariantCulture)}";
    }
}
