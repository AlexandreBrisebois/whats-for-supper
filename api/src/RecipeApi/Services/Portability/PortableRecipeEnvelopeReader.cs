using System.Text;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Portability;

public static class PortableRecipeEnvelopeReader
{
    public static void ValidateShareBundle(RecipeShareBundleDto bundle)
    {
        if (bundle is null)
            throw new InvalidOperationException("Malformed recipe bundle payload.");

        if (!string.Equals(bundle.Version, RecipeShareBundleSerializer.RecipeShareBundleVersion, StringComparison.Ordinal))
            throw new InvalidOperationException($"Unsupported recipe bundle version '{bundle.Version}'.");

        if (bundle.Info is null)
            throw new InvalidOperationException("Malformed recipe bundle payload.");

        if (!string.Equals(bundle.Info.BundleSource, RecipeShareBundleSerializer.BundleSource, StringComparison.Ordinal))
            throw new InvalidOperationException("Unsupported recipe bundle source.");

        if (bundle.Recipe is null ||
            string.IsNullOrWhiteSpace(bundle.Recipe.Name) ||
            bundle.Recipe.Ingredients is null ||
            bundle.Recipe.Instructions is null)
        {
            throw new InvalidOperationException("Malformed recipe bundle payload.");
        }

        if (bundle.Recipe.Servings is <= 0)
            throw new InvalidOperationException("Shared recipe servings must be positive when supplied.");

        if (bundle.Originals?.Count > RecipeShareBundleSerializer.MaxOriginalImages)
            throw new InvalidOperationException("Recipe bundle cannot contain more than five original images.");

        if (bundle.Hero is not null)
            RecipeShareBundleSerializer.ValidateImagePayload(bundle.Hero);

        if (bundle.Originals is not null)
        {
            foreach (var original in bundle.Originals)
                RecipeShareBundleSerializer.ValidateImagePayload(original);
        }

        if (string.IsNullOrWhiteSpace(bundle.RecipeJson))
            throw new InvalidOperationException("wfs-share 2.0 bundle must include strict Schema.org recipeJson.");

        try
        {
            SchemaOrgRecipeDocumentReader.ParseStrict(bundle.RecipeJson);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            throw new InvalidOperationException($"Invalid Boundary 1 recipeJson: {ex.Message}", ex);
        }
    }

    public static void HydrateRecipeFromBoundary1Json(
        Recipe target,
        string rawJson,
        FoodVocabularyAuthority? authority,
        int? explicitServings,
        JsonSerializerOptions webJson,
        bool requireStrictBoundary1)
    {
        using var rawDoc = JsonDocument.Parse(rawJson);
        StructuredRecipeContentStore.RejectRetiredRecipeWrapper(rawDoc.RootElement);

        var operationId = RecipeDeterministicIdentity.DeriveId(
            target.Id,
            $"portable-op:{StructuredRecipeContentStore.NormalizeJson(rawJson)}");

        if (requireStrictBoundary1 || SchemaOrgRecipeDocumentReader.IsV3Document(rawDoc.RootElement))
        {
            var doc = SchemaOrgRecipeDocumentReader.ParseStrict(rawJson);
            target.Name ??= doc.Name;
            target.Description ??= doc.Description;
            target.SourceUrl ??= doc.IsBasedOn;
            target.InLanguage ??= doc.InLanguage;
            target.PrepTime ??= doc.PrepTime;
            target.CookTime ??= doc.CookTime;
            target.TotalTime ??= doc.TotalTime;
            target.CuisineType ??= doc.RecipeCuisine;
            if (target.IsVegetarian is null && doc.SuitableForDiet is { Count: > 0 })
            {
                target.IsVegetarian = doc.SuitableForDiet.Any(d =>
                    d.Contains("VegetarianDiet", StringComparison.OrdinalIgnoreCase));
            }

            var (initialContent, _) = SchemaOrgRecipeDocumentReader.ReadV3(
                target.Id,
                rawJson,
                target.SourceUrl ?? doc.IsBasedOn,
                authority: null,
                operationId,
                "source",
                explicitServings,
                overrideIngredientTexts: null);

            if (explicitServings is > 0 && initialContent.Servings != explicitServings)
                initialContent = initialContent with { Servings = explicitServings };

            var finalV3Json = SchemaOrgRecipeDocumentWriter.Write(
                initialContent,
                rawJson,
                target.Name,
                target.Description,
                sourceName: doc.Publisher?.Name,
                syncTotalTime: !string.IsNullOrWhiteSpace(target.TotalTime),
                totalTime: target.TotalTime,
                recipeId: target.Id,
                inLanguage: target.InLanguage,
                prepTime: target.PrepTime,
                cookTime: target.CookTime,
                isBasedOn: target.SourceUrl,
                recipeCuisine: target.CuisineType,
                isVegetarian: target.IsVegetarian);

            var (finalContent, finalEvidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                target.Id,
                finalV3Json,
                target.SourceUrl ?? doc.IsBasedOn,
                authority,
                operationId,
                "source",
                explicitServings,
                overrideIngredientTexts: null);

            target.ContentSchemaVersion = finalContent.ContentSchemaVersion;
            target.RawMetadata = finalV3Json;
            target.StructuredContent = JsonSerializer.Serialize(finalContent, webJson);
            target.FoodMappingEvidence = finalEvidence;
            target.Servings = finalContent.Servings;
            return;
        }

        target.RawMetadata = rawJson;
        target.Servings = RecipeServings.FromMetadata(target.RawMetadata);

        var (derived, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            target.Id, target.RawMetadata, target.SourceUrl, authority, operationId, "source");
        if (explicitServings is > 0 && derived.Servings is null)
            derived = derived with { Servings = explicitServings };
        target.ContentSchemaVersion = derived.ContentSchemaVersion;
        target.StructuredContent = JsonSerializer.Serialize(derived, webJson);
        target.FoodMappingEvidence = evidence;
        target.Servings = derived.Servings;
    }

    public static PortableSearchSidecarDto? ParseSearchSidecarJson(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            return null;

        var schemaVersion = root.TryGetProperty("schemaVersion", out var sv) && sv.ValueKind == JsonValueKind.Number
            ? sv.GetInt32()
            : 0;
        var documentText = root.TryGetProperty("documentText", out var dt) && dt.ValueKind == JsonValueKind.String
            ? dt.GetString() ?? string.Empty
            : string.Empty;
        var searchMetadata = root.TryGetProperty("searchMetadata", out var sm)
            ? (sm.ValueKind == JsonValueKind.String ? sm.GetString() ?? "{}" : sm.GetRawText())
            : "{}";
        var embeddingModel = root.TryGetProperty("embeddingModel", out var em) && em.ValueKind == JsonValueKind.String
            ? em.GetString()
            : null;
        var embeddingVersion = root.TryGetProperty("embeddingVersion", out var ev) && ev.ValueKind == JsonValueKind.String
            ? ev.GetString()
            : null;
        var embeddingStatus = root.TryGetProperty("embeddingStatus", out var es) && es.ValueKind == JsonValueKind.String
            ? es.GetString() ?? "pending"
            : "pending";
        var embeddingFingerprint = root.TryGetProperty("embeddingFingerprint", out var ef) && ef.ValueKind == JsonValueKind.String
            ? ef.GetString()
            : null;
        var sourceFingerprint = root.TryGetProperty("sourceFingerprint", out var sf) && sf.ValueKind == JsonValueKind.String
            ? sf.GetString() ?? string.Empty
            : string.Empty;
        float[]? embedding = null;
        if (root.TryGetProperty("embedding", out var embProp) && embProp.ValueKind == JsonValueKind.Array)
            embedding = JsonSerializer.Deserialize<float[]>(embProp.GetRawText());

        return new PortableSearchSidecarDto
        {
            SchemaVersion = schemaVersion,
            DocumentText = documentText,
            SearchMetadata = searchMetadata,
            EmbeddingModel = embeddingModel,
            EmbeddingVersion = embeddingVersion,
            EmbeddingStatus = embeddingStatus,
            EmbeddingFingerprint = embeddingFingerprint,
            SourceFingerprint = sourceFingerprint,
            Embedding = embedding
        };
    }

    public static (RecipeSearchDocument Document, bool Reused) HydrateSearchDocument(
        Recipe recipe,
        RecipeSearchDocument? existing,
        PortableSearchSidecarDto? sidecar,
        bool recomputeEmbeddings,
        string configuredModel,
        IRecipeSearchDocumentBuilder builder,
        DateTimeOffset now)
    {
        var content = builder.Build(recipe);
        var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);

        var hasValidSidecar = !recomputeEmbeddings
            && sidecar is not null
            && sidecar.SchemaVersion == RecipeSearchDocumentBuilder.CurrentSchemaVersion
            && sidecar.EmbeddingModel == configuredModel
            && sidecar.EmbeddingStatus == "ready"
            && sidecar.Embedding is { Length: > 0 };

        var canReuse = hasValidSidecar
            && (sidecar!.EmbeddingFingerprint == sourceFingerprint
                || IsPortableSidecarCompatible(content, sidecar));

        var embeddingStatus = canReuse ? "ready" : "pending";
        var embeddingModel = (canReuse ? sidecar!.EmbeddingModel : null) ?? configuredModel;
        var embeddingVersion = canReuse ? sidecar!.EmbeddingVersion : null;
        var embeddingFingerprint = canReuse ? sourceFingerprint : null;
        var embeddingJson = canReuse ? JsonSerializer.Serialize(sidecar!.Embedding) : null;

        var doc = existing ?? new RecipeSearchDocument { RecipeId = recipe.Id };
        doc.DocumentText = content.DocumentText;
        doc.SearchMetadata = content.SearchMetadata;
        doc.IndexStatus = "ready";
        doc.EmbeddingStatus = embeddingStatus;
        doc.EmbeddingModel = embeddingModel;
        doc.EmbeddingVersion = embeddingVersion;
        doc.EmbeddingFingerprint = embeddingFingerprint;
        doc.EmbeddingJson = embeddingJson;
        doc.SourceFingerprint = sourceFingerprint;
        doc.LastIndexedAt = now;
        doc.SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion;

        return (doc, canReuse);
    }

    private static bool IsPortableSidecarCompatible(RecipeSearchContent content, PortableSearchSidecarDto sidecar)
    {
        if (string.IsNullOrWhiteSpace(sidecar.EmbeddingFingerprint)
            || !string.Equals(sidecar.EmbeddingFingerprint, sidecar.SourceFingerprint, StringComparison.Ordinal))
        {
            return false;
        }

        var expectedName = NormalizeForCompatibility(ExtractDocumentField(content.DocumentText, "Name: "));
        var sidecarName = NormalizeForCompatibility(ExtractDocumentField(sidecar.DocumentText, "Name: "));
        if (string.IsNullOrEmpty(expectedName) || !string.Equals(expectedName, sidecarName, StringComparison.Ordinal))
        {
            return false;
        }

        var expectedNotes = NormalizeForCompatibility(ExtractDocumentField(content.DocumentText, "Notes: "));
        var sidecarNotes = NormalizeForCompatibility(ExtractDocumentField(sidecar.DocumentText, "Notes: "));
        return string.Equals(expectedNotes, sidecarNotes, StringComparison.Ordinal);
    }

    private static string? ExtractDocumentField(string documentText, string prefix)
    {
        foreach (var line in documentText.Split('\n'))
        {
            if (line.StartsWith(prefix, StringComparison.Ordinal))
            {
                return line[prefix.Length..];
            }
        }
        return null;
    }

    private static string? NormalizeForCompatibility(string? value)
    {
        if (value is null) return null;
        var normalized = value.Normalize(NormalizationForm.FormKC).Trim().ToLowerInvariant();
        return string.Join(' ', normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    }
}
