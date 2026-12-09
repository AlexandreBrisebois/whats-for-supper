using System.Text.Json;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

/// <summary>
/// Pure serialization, privacy scrubbing, validation, and mapping helpers for recipe share bundles.
/// </summary>
public static partial class RecipeShareBundleSerializer
{
    public const string RecipeShareBundleVersion = "1.0";
    public const string BundleSource = "wfs-share";
    public const int MaxOriginalImages = 5;

    [GeneratedRegex(@"^PT(?:(\d+)H)?(?:(\d+)M)?$", RegexOptions.IgnoreCase)]
    private static partial Regex IsoDurationRegex();

    [GeneratedRegex(@"(\d+)")]
    private static partial Regex PlainMinutesRegex();

    public static RecipeShareBundleDto BuildExportBundle(
        Recipe recipe,
        StructuredRecipeContent? content,
        SharedImageDto hero,
        List<SharedImageDto> originals,
        DateTimeOffset exportedAtUtc) =>
        new()
        {
            Version = RecipeShareBundleVersion,
            Recipe = new ImportedRecipeDto
            {
                Name = recipe.Name ?? string.Empty,
                Description = recipe.Description,
                Ingredients = content is null
                    ? RecipeMapper.DeserializeIngredients(recipe.Ingredients)
                    : content.IngredientLines.Select(StructuredRecipeContentStore.Render).ToList(),
                Instructions = content is null
                    ? MapInstructionsToHowToSections(recipe.RawMetadata)
                    : content.InstructionSections.Select(section => new HowToSectionDto
                    {
                        Name = section.Name,
                        ItemListElement = section.Steps.Select(step => new HowToStepDto { Text = step.Text }).ToList()
                    }).ToList(),
                TotalTimeMinutes = ParseTotalTimeMinutes(recipe.TotalTime),
                Servings = recipe.Servings,
                SourceUrl = recipe.SourceUrl,
                SourceName = ExtractSourceName(recipe.RawMetadata),
                CuisineType = recipe.CuisineType,
                MealTypes = recipe.MealTypes,
                IsSynthesized = recipe.IsSynthesized,
                Notes = null, // AC 2.3: Scrubbed for sharing
                Rating = null, // AC 2.3: Scrubbed for sharing
            },
            Info = new RecipeShareInfoDto
            {
                ExportedAtUtc = exportedAtUtc,
                BundleSource = BundleSource,
                AppVersion = null,
                RecipeId = recipe.Id,
            },
            Hero = hero,
            Originals = originals,
        };

    public static List<HowToSectionDto> MapInstructionsToHowToSections(string? rawMetadataJson)
    {
        if (string.IsNullOrWhiteSpace(rawMetadataJson))
            return [];

        try
        {
            using var doc = JsonDocument.Parse(rawMetadataJson);
            if (!doc.RootElement.TryGetProperty("recipeInstructions", out var instructions) ||
                instructions.ValueKind != JsonValueKind.Array)
            {
                return [];
            }

            var result = new List<HowToSectionDto>();
            var looseSteps = new List<HowToStepDto>();

            foreach (var element in instructions.EnumerateArray())
            {
                if (element.ValueKind == JsonValueKind.Object &&
                    element.TryGetProperty("@type", out var type) &&
                    type.GetString() == "HowToSection")
                {
                    FlushLooseSteps(result, looseSteps, result.Count == 0 ? "Instructions" : $"Section {result.Count + 1}");

                    try
                    {
                        var section = JsonSerializer.Deserialize<HowToSectionDto>(element.GetRawText());
                        if (section is not null)
                            result.Add(section);
                    }
                    catch
                    {
                        // skip malformed section
                    }

                    continue;
                }

                if (TryExtractStepText(element) is { } stepText)
                    looseSteps.Add(new HowToStepDto { Text = stepText });
            }

            FlushLooseSteps(result, looseSteps, result.Count == 0 ? "Instructions" : "Additional Steps");
            return result;
        }
        catch
        {
            return [];
        }
    }

    private static void FlushLooseSteps(
        List<HowToSectionDto> result,
        List<HowToStepDto> looseSteps,
        string sectionName)
    {
        if (looseSteps.Count == 0)
            return;

        result.Add(new HowToSectionDto
        {
            Name = sectionName,
            ItemListElement = [.. looseSteps]
        });
        looseSteps.Clear();
    }

    private static string? TryExtractStepText(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.String)
            return element.GetString() ?? string.Empty;

        if (element.ValueKind != JsonValueKind.Object)
            return null;

        if (element.TryGetProperty("@type", out var stepType) && stepType.GetString() == "HowToStep")
            return element.TryGetProperty("text", out var stepText) ? stepText.GetString() ?? string.Empty : null;

        if (element.TryGetProperty("text", out var text))
            return text.GetString() ?? string.Empty;

        if (element.TryGetProperty("name", out var name))
            return name.GetString() ?? string.Empty;

        return null;
    }

    public static string? ExtractSourceName(string? rawMetadataJson)
    {
        if (string.IsNullOrWhiteSpace(rawMetadataJson))
            return null;

        try
        {
            using var doc = JsonDocument.Parse(rawMetadataJson);
            if (doc.RootElement.TryGetProperty("sourceName", out var sourceName) &&
                sourceName.ValueKind == JsonValueKind.String)
            {
                return sourceName.GetString();
            }
        }
        catch
        {
            return null;
        }

        return null;
    }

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

    public static string BuildImportedRawMetadata(ImportedRecipeDto recipe)
        => JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["@context"] = "https://schema.org/",
            ["@type"] = "Recipe",
            ["name"] = recipe.Name,
            ["description"] = recipe.Description,
            ["recipeYield"] = recipe.Servings is > 0 ? $"{recipe.Servings} portions" : null,
            ["sourceName"] = recipe.SourceName,
            ["recipeIngredient"] = recipe.Ingredients,
            ["recipeInstructions"] = recipe.Instructions,
        }, JsonDefaults.CamelCase);

    public static void ValidateBundle(RecipeShareBundleDto bundle)
    {
        if (bundle is null)
            throw new InvalidOperationException("Malformed recipe bundle payload.");

        if (!string.Equals(bundle.Version, RecipeShareBundleVersion, StringComparison.Ordinal))
            throw new InvalidOperationException($"Unsupported recipe bundle version '{bundle.Version}'.");

        if (bundle.Info is null)
            throw new InvalidOperationException("Malformed recipe bundle payload.");

        if (!string.Equals(bundle.Info.BundleSource, BundleSource, StringComparison.Ordinal))
            throw new InvalidOperationException("Unsupported recipe bundle source.");

        if (bundle.Recipe is null ||
            string.IsNullOrWhiteSpace(bundle.Recipe.Name) ||
            bundle.Recipe.Ingredients is not { Count: > 0 } ||
            bundle.Recipe.Instructions is not { Count: > 0 })
        {
            throw new InvalidOperationException("Malformed recipe bundle payload.");
        }

        if (bundle.Recipe.Servings is <= 0)
            throw new InvalidOperationException("Shared recipe servings must be positive when supplied.");

        if (bundle.Originals?.Count > MaxOriginalImages)
            throw new InvalidOperationException("Recipe bundle cannot contain more than five original images.");

        if (bundle.Hero is not null)
            ValidateImagePayload(bundle.Hero);

        if (bundle.Originals is not null)
        {
            foreach (var original in bundle.Originals)
                ValidateImagePayload(original);
        }
    }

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
