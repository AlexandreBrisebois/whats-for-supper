using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Portability;

namespace RecipeApi.Services.Recipes;

public static partial class RecipeShareBundleSerializer
{
    public const string RecipeShareBundleVersion = "2.0";
    public const string BundleSource = "wfs-share";
    public const int MaxOriginalImages = 5;

    [GeneratedRegex(@"^PT(?:(\d+)H)?(?:(\d+)M)?$", RegexOptions.IgnoreCase)]
    private static partial Regex IsoDurationRegex();

    [GeneratedRegex(@"(\d+)")]
    private static partial Regex PlainMinutesRegex();

    public static RecipeShareBundleDto BuildExportBundle(
        Recipe recipe,
        StructuredRecipeContent? content,
        SharedImageDto? hero,
        List<SharedImageDto> originals,
        DateTimeOffset exportedAtUtc) =>
        PortableRecipeEnvelopeBuilder.BuildShareBundle(
            recipe,
            content,
            hero,
            originals,
            searchDoc: null,
            categories: [],
            new RecipeSearchDocumentBuilder(),
            exportedAtUtc);

    public static RecipeShareBundleDto BuildExportBundle(
        Recipe recipe,
        StructuredRecipeContent? content,
        SharedImageDto? hero,
        List<SharedImageDto> originals,
        RecipeSearchDocument? searchDoc,
        IReadOnlyList<IngredientCategory> categories,
        DateTimeOffset exportedAtUtc) =>
        PortableRecipeEnvelopeBuilder.BuildShareBundle(
            recipe,
            content,
            hero,
            originals,
            searchDoc,
            categories,
            new RecipeSearchDocumentBuilder(),
            exportedAtUtc);

    public static int? ParseTotalTimeMinutes(string? totalTime)
    {
        if (string.IsNullOrWhiteSpace(totalTime))
            return null;

        var isoMatch = IsoDurationRegex().Match(totalTime);
        if (isoMatch.Success)
        {
            var hours = isoMatch.Groups[1].Success ? int.Parse(isoMatch.Groups[1].Value) : 0;
            var minutes = isoMatch.Groups[2].Success ? int.Parse(isoMatch.Groups[2].Value) : 0;
            return (hours * 60) + minutes;
        }

        var plainMatch = PlainMinutesRegex().Match(totalTime);
        if (plainMatch.Success && int.TryParse(plainMatch.Groups[1].Value, out var parsed))
            return parsed;

        return null;
    }

    public static string? FormatTotalTime(int? totalTimeMinutes)
        => totalTimeMinutes is > 0 ? $"PT{totalTimeMinutes}M" : null;

    public static void ValidateBundle(RecipeShareBundleDto bundle) =>
        PortableRecipeEnvelopeReader.ValidateShareBundle(bundle);

    public static void ValidateImagePayload(SharedImageDto image)
    {
        if (string.IsNullOrWhiteSpace(image.MimeType) || string.IsNullOrWhiteSpace(image.Base64))
            throw new InvalidOperationException("Malformed shared image payload.");

        try
        {
            _ = Convert.FromBase64String(image.Base64);
        }
        catch (FormatException ex)
        {
            throw new FormatException("Shared image payload must be valid base64.", ex);
        }
    }
}
