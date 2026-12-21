using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed partial class ZeroAiUrlRecipeExtractor(
    IClock clock,
    RecipeDbContext db,
    IRecipeStore recipeStore,
    IValidationService validation,
    FoodVocabularyStore vocabulary,
    IRecipeSearchDocumentBuilder searchBuilder,
    IHttpClientFactory httpClientFactory,
    ILogger<ZeroAiUrlRecipeExtractor> logger)
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [GeneratedRegex(@"<script[^>]*type\s*=\s*[""']application/ld\+json[""'][^>]*>(.*?)</script>", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex JsonLdScriptRegex();

    [GeneratedRegex(@"<title[^>]*>(.*?)</title>", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex TitleRegex();

    [GeneratedRegex(@"(\d+)")]
    private static partial Regex IntegerRegex();

    public async Task<Guid> CaptureUrlAsync(
        CaptureUrlDto dto,
        Guid familyMemberId,
        CancellationToken ct = default)
    {
        if (!await db.FamilyMembers.AnyAsync(m => m.Id == familyMemberId, ct))
            throw new KeyNotFoundException($"Family member with ID {familyMemberId} not found. Your session may be stale.");

        if (!Uri.TryCreate(dto.Url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            throw new ArgumentException("A valid HTTP or HTTPS URL is required.");

        if (dto.Rating.HasValue)
            validation.ValidateRating(dto.Rating.Value);

        var recipeId = Guid.NewGuid();
        var now = clock.UtcNow;
        var notes = string.IsNullOrWhiteSpace(dto.Notes) ? null : dto.Notes.Trim();

        string? html = null;
        try
        {
            using var client = httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(15);
            using var response = await client.GetAsync(uri, ct);
            if (response.IsSuccessStatusCode)
                html = await response.Content.ReadAsStringAsync(ct);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Zero-AI URL fetch failed for {Url}; falling back to saved link.", dto.Url);
        }

        var extracted = html is not null ? TryExtractJsonLdRecipe(html) : null;
        var fallbackTitle = extracted?.Name
            ?? (html is not null ? ExtractHtmlTitle(html) : null)
            ?? uri.Host;

        var name = string.IsNullOrWhiteSpace(fallbackTitle) ? uri.Host : fallbackTitle.Trim();
        var description = extracted?.Description;
        var totalTime = extracted?.TotalTime;
        var cuisineType = extracted?.CuisineType;
        var servings = extracted?.Servings;
        var isVegetarian = extracted?.IsVegetarian;
        var rawIngredients = extracted?.Ingredients ?? [];
        var rawSteps = extracted?.Steps ?? [];

        var heroSource = "none";
        if (!string.IsNullOrWhiteSpace(extracted?.ImageUrl) &&
            Uri.TryCreate(uri, extracted.ImageUrl, out var imageUri))
        {
            try
            {
                using var client = httpClientFactory.CreateClient();
                client.Timeout = TimeSpan.FromSeconds(10);
                using var imgResp = await client.GetAsync(imageUri, ct);
                if (imgResp.IsSuccessStatusCode)
                {
                    var rawBytes = await imgResp.Content.ReadAsByteArrayAsync(ct);
                    if (rawBytes.Length is > 0 and <= 20 * 1024 * 1024)
                    {
                        var normalized = ImageService.NormalizeHeroBytes(rawBytes);
                        using var heroStream = new MemoryStream(normalized);
                        await recipeStore.SaveHeroImageAsync(recipeId, heroStream, ct);
                        heroSource = "user";
                    }
                }
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Zero-AI hero download failed for {ImageUrl}", imageUri);
            }
        }

        var lines = rawIngredients.Select((text, index) =>
            StructuredRecipeContentStore.ParseTolerantIngredientLine(
                text,
                sourceRef: "url-jsonld",
                origin: "source",
                protectedFields: [],
                supplyNameHint: null,
                newId: () => RecipeDeterministicIdentity.DeriveId(recipeId, $"url-ing-{index}")))
            .ToArray();

        var sections = rawSteps.Count > 0
            ? new[]
            {
                new RecipeInstructionSectionDto(
                    RecipeDeterministicIdentity.DeriveId(recipeId, "url-sec-0"),
                    "Instructions",
                    rawSteps.Select((text, index) =>
                    {
                        var stepId = RecipeDeterministicIdentity.DeriveId(recipeId, $"url-step-{index}");
                        var textRevision = RecipeDeterministicIdentity.DeriveStepTextRevision(recipeId, $"url-step-{index}", text);
                        return new RecipeInstructionStepDto(stepId, text, textRevision, []);
                    }).ToArray())
            }
            : Array.Empty<RecipeInstructionSectionDto>();

        var sourceRevision = extracted is not null ? "url-jsonld-v1" : "url-link-v1";
        var contentRevision = RecipeDeterministicIdentity.DeriveSeedRevision(
            recipeId,
            StructuredRecipeFormatting.Hash(new { name, servings, lines, sections }));
        var content = new StructuredRecipeContent(3, contentRevision, sourceRevision, servings, lines, sections);
        string? evidence = null;

        var authority = await vocabulary.CaptureAuthorityAsync(null, ct);
        if (authority.ActiveRef is not null)
        {
            var prepared = FoodMappingQualification.Prepare(
                new StructuredRecipeExport(recipeId, content, null),
                authority,
                RecipeDeterministicIdentity.DeriveId(recipeId, "url-zero-ai"));
            content = prepared.Export.Content;
            evidence = prepared.Evidence;
        }

        var rawMetadata = SchemaOrgRecipeDocumentWriter.Write(
            content,
            existingRawMetadata: null,
            name: name,
            description: description,
            sourceName: null,
            syncTotalTime: !string.IsNullOrWhiteSpace(totalTime),
            totalTime: totalTime,
            recipeId: recipeId,
            inLanguage: null,
            prepTime: null,
            cookTime: null,
            isBasedOn: dto.Url,
            recipeCuisine: cuisineType,
            isVegetarian: isVegetarian,
            defaultUnnamedSingleSection: true);

        var rating = (RecipeRating)(dto.Rating ?? 0);
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = name,
            Description = description,
            TotalTime = totalTime,
            CuisineType = cuisineType,
            IsVegetarian = isVegetarian,
            Rating = rating,
            Notes = notes,
            SourceUrl = dto.Url,
            Servings = servings,
            AddedBy = familyMemberId,
            FinishedDishIndex = -1,
            HeroSource = heroSource,
            ImageCount = 0,
            IsSynthesized = false,
            IsReady = true,
            IsDiscoverable = false,
            ContentSchemaVersion = content.ContentSchemaVersion,
            StructuredContent = JsonSerializer.Serialize(content, WebJson),
            FoodMappingEvidence = evidence,
            RawMetadata = rawMetadata,
            CreatedAt = now,
            UpdatedAt = now
        };

        var info = new RecipeInfo
        {
            Id = recipeId,
            Name = name,
            Description = description,
            TotalTime = totalTime,
            CuisineType = cuisineType,
            IsVegetarian = isVegetarian,
            Rating = rating,
            Notes = notes,
            SourceUrl = dto.Url,
            AddedBy = familyMemberId,
            FinishedDishImageIndex = -1,
            HeroSource = heroSource,
            ImageCount = 0,
            IsSynthesized = false,
            IsReady = true,
            IsDiscoverable = false,
            CreatedAt = now
        };

        await recipeStore.WriteRecipeJsonAsync(recipeId, rawMetadata, ct);
        await recipeStore.WriteInfoAsync(info, ct);

        var searchContent = searchBuilder.Build(recipe);
        var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, searchContent);
        db.Recipes.Add(recipe);
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipeId,
            DocumentText = searchContent.DocumentText,
            SearchMetadata = searchContent.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "pending",
            EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
            SourceFingerprint = sourceFingerprint,
            LastIndexedAt = now,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Captured URL recipe {RecipeId} with zero AI calls.", recipeId);
        return recipeId;
    }

    private static string? ExtractHtmlTitle(string html)
    {
        var match = TitleRegex().Match(html);
        if (!match.Success) return null;
        var decoded = WebUtility.HtmlDecode(match.Groups[1].Value).Trim();
        return string.IsNullOrWhiteSpace(decoded) ? null : decoded;
    }

    private sealed record ExtractedJsonLdRecipe(
        string? Name,
        string? Description,
        string? TotalTime,
        string? CuisineType,
        int? Servings,
        bool? IsVegetarian,
        string? ImageUrl,
        List<string> Ingredients,
        List<string> Steps);

    private static ExtractedJsonLdRecipe? TryExtractJsonLdRecipe(string html)
    {
        foreach (Match match in JsonLdScriptRegex().Matches(html))
        {
            var rawJson = match.Groups[1].Value.Trim();
            if (string.IsNullOrWhiteSpace(rawJson)) continue;
            try
            {
                using var doc = JsonDocument.Parse(rawJson);
                var recipeElement = FindRecipeElement(doc.RootElement);
                if (recipeElement is { } el)
                    return ParseRecipeElement(el);
            }
            catch
            {
            }
        }
        return null;
    }

    private static JsonElement? FindRecipeElement(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                var found = FindRecipeElement(item);
                if (found is not null) return found;
            }
            return null;
        }
        if (element.ValueKind != JsonValueKind.Object) return null;

        if (element.TryGetProperty("@type", out var typeProp) && IsRecipeType(typeProp))
            return element;

        if (element.TryGetProperty("@graph", out var graphProp))
        {
            var found = FindRecipeElement(graphProp);
            if (found is not null) return found;
        }

        return null;
    }

    private static bool IsRecipeType(JsonElement typeProp)
    {
        if (typeProp.ValueKind == JsonValueKind.String)
            return string.Equals(typeProp.GetString(), "Recipe", StringComparison.OrdinalIgnoreCase);
        if (typeProp.ValueKind == JsonValueKind.Array)
            return typeProp.EnumerateArray().Any(x => x.ValueKind == JsonValueKind.String && string.Equals(x.GetString(), "Recipe", StringComparison.OrdinalIgnoreCase));
        return false;
    }

    private static ExtractedJsonLdRecipe ParseRecipeElement(JsonElement el)
    {
        var name = GetString(el, "name");
        var description = GetString(el, "description");
        var totalTime = GetString(el, "totalTime");
        var cuisine = GetString(el, "recipeCuisine");
        var servings = ParseServings(el);
        var isVegetarian = ParseIsVegetarian(el);
        var imageUrl = ParseImageUrl(el);
        var ingredients = ParseIngredients(el);
        var steps = ParseSteps(el);
        return new ExtractedJsonLdRecipe(name, description, totalTime, cuisine, servings, isVegetarian, imageUrl, ingredients, steps);
    }

    private static string? GetString(JsonElement el, string prop)
    {
        if (!el.TryGetProperty(prop, out var val)) return null;
        if (val.ValueKind == JsonValueKind.String)
        {
            var s = WebUtility.HtmlDecode(val.GetString() ?? "").Trim();
            return string.IsNullOrWhiteSpace(s) ? null : s;
        }
        if (val.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in val.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String)
                {
                    var s = WebUtility.HtmlDecode(item.GetString() ?? "").Trim();
                    if (!string.IsNullOrWhiteSpace(s)) return s;
                }
            }
        }
        return null;
    }

    private static int? ParseServings(JsonElement el)
    {
        if (!el.TryGetProperty("recipeYield", out var yieldProp)) return null;
        if (yieldProp.ValueKind == JsonValueKind.Number && yieldProp.TryGetInt32(out var num) && num > 0)
            return num;
        var text = yieldProp.ValueKind == JsonValueKind.String
            ? yieldProp.GetString()
            : yieldProp.ValueKind == JsonValueKind.Array
                ? yieldProp.EnumerateArray().FirstOrDefault(x => x.ValueKind == JsonValueKind.String).GetString()
                : null;
        if (string.IsNullOrWhiteSpace(text)) return null;
        var match = IntegerRegex().Match(text);
        return match.Success && int.TryParse(match.Groups[1].Value, out var parsed) && parsed > 0 ? parsed : null;
    }

    private static bool? ParseIsVegetarian(JsonElement el)
    {
        if (!el.TryGetProperty("suitableForDiet", out var dietProp)) return null;
        if (dietProp.ValueKind == JsonValueKind.String)
            return (dietProp.GetString() ?? "").Contains("VegetarianDiet", StringComparison.OrdinalIgnoreCase) ? true : null;
        if (dietProp.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in dietProp.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String &&
                    (item.GetString() ?? "").Contains("VegetarianDiet", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
        }
        return null;
    }

    private static string? ParseImageUrl(JsonElement el)
    {
        if (!el.TryGetProperty("image", out var imgProp)) return null;
        return ExtractImageFromElement(imgProp);
    }

    private static string? ExtractImageFromElement(JsonElement el)
    {
        if (el.ValueKind == JsonValueKind.String)
            return el.GetString();
        if (el.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in el.EnumerateArray())
            {
                var found = ExtractImageFromElement(item);
                if (!string.IsNullOrWhiteSpace(found)) return found;
            }
        }
        if (el.ValueKind == JsonValueKind.Object)
        {
            if (el.TryGetProperty("url", out var urlProp) && urlProp.ValueKind == JsonValueKind.String)
                return urlProp.GetString();
            if (el.TryGetProperty("contentUrl", out var contentUrlProp) && contentUrlProp.ValueKind == JsonValueKind.String)
                return contentUrlProp.GetString();
        }
        return null;
    }

    private static List<string> ParseIngredients(JsonElement el)
    {
        var list = new List<string>();
        if (!el.TryGetProperty("recipeIngredient", out var prop) || prop.ValueKind != JsonValueKind.Array)
            return list;
        foreach (var item in prop.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String)
            {
                var text = WebUtility.HtmlDecode(item.GetString() ?? "").Trim();
                if (!string.IsNullOrWhiteSpace(text)) list.Add(text);
            }
        }
        return list;
    }

    private static List<string> ParseSteps(JsonElement el)
    {
        var list = new List<string>();
        if (!el.TryGetProperty("recipeInstructions", out var prop)) return list;
        CollectSteps(prop, list);
        return list;
    }

    private static void CollectSteps(JsonElement el, List<string> steps)
    {
        if (el.ValueKind == JsonValueKind.String)
        {
            var text = WebUtility.HtmlDecode(el.GetString() ?? "").Trim();
            if (!string.IsNullOrWhiteSpace(text)) steps.Add(text);
            return;
        }
        if (el.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in el.EnumerateArray())
                CollectSteps(item, steps);
            return;
        }
        if (el.ValueKind == JsonValueKind.Object)
        {
            if (el.TryGetProperty("itemListElement", out var nested))
            {
                CollectSteps(nested, steps);
                return;
            }
            if (el.TryGetProperty("text", out var textProp) && textProp.ValueKind == JsonValueKind.String)
            {
                var text = WebUtility.HtmlDecode(textProp.GetString() ?? "").Trim();
                if (!string.IsNullOrWhiteSpace(text)) steps.Add(text);
            }
        }
    }
}
