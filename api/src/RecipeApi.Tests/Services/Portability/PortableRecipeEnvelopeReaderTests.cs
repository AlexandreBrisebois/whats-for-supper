using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Portability;
using Xunit;

namespace RecipeApi.Tests.Services.Portability;

public sealed class PortableRecipeEnvelopeReaderTests
{
    private const string ModelId = "gemini-embedding-2";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static Recipe CreateHydratedRecipe(
        string name = "Salmon and Brussels Sprouts",
        string? notes = null,
        bool? isVegetarian = null,
        string? description = "Roasted salmon with crispy sprouts.")
    {
        var recipeId = Guid.NewGuid();
        var rawJson = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Salmon and Brussels Sprouts",
              "description": "Roasted salmon with crispy sprouts.",
              "recipeCuisine": "Canadian",
              "suitableForDiet": ["https://schema.org/VegetarianDiet"],
              "recipeIngredient": [
                "1 ½ cup water",
                "2 salmon fillets"
              ],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-01-water",
                  "name": "water",
                  "requiredQuantity": {
                    "@type": "QuantitativeValue",
                    "value": 1.5,
                    "unitText": "cup",
                    "additionalProperty": [
                      { "@type": "PropertyValue", "name": "numerator", "value": 3 },
                      { "@type": "PropertyValue", "name": "denominator", "value": 2 },
                      { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                    ]
                  }
                },
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-02-salmon-fillets",
                  "name": "salmon fillets",
                  "requiredQuantity": {
                    "@type": "QuantitativeValue",
                    "value": 2,
                    "additionalProperty": [
                      { "@type": "PropertyValue", "name": "numerator", "value": 2 },
                      { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                      { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                    ]
                  }
                }
              ],
              "tool": [],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "identifier": "section-01",
                  "name": "Instructions",
                  "itemListElement": [
                    {
                      "@type": "HowToStep",
                      "identifier": "step-01-01",
                      "text": "Roast at 400F.",
                      "itemListElement": [
                        {
                          "@type": "HowToDirection",
                          "identifier": "dir-01-01",
                          "text": "Roast at 400F."
                        }
                      ]
                    }
                  ]
                }
              ]
            }
            """;

        var recipe = new Recipe
        {
            Id = recipeId,
            Name = name,
            Description = description,
            Notes = notes,
            IsVegetarian = isVegetarian,
            IsReady = true
        };

        PortableRecipeEnvelopeReader.HydrateRecipeFromBoundary1Json(
            recipe,
            rawJson,
            authority: null,
            explicitServings: null,
            WebJson,
            requireStrictBoundary1: true);

        return recipe;
    }

    private static PortableSearchSidecarDto CreateReadySidecar(
        string documentText,
        string sourceFingerprint = "export-fp-1",
        string? embeddingFingerprint = "export-fp-1") =>
        new()
        {
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
            DocumentText = documentText,
            SearchMetadata = "{}",
            EmbeddingModel = ModelId,
            EmbeddingVersion = "v1",
            EmbeddingStatus = "ready",
            EmbeddingFingerprint = embeddingFingerprint,
            SourceFingerprint = sourceFingerprint,
            Embedding = [0.1f, 0.2f, 0.3f]
        };

    [Fact]
    public void HydrateSearchDocument_ReusesReadySidecar_WhenRoundTripDriftsIngredientFormattingOrBackfilledMetadata()
    {
        var recipe = CreateHydratedRecipe(isVegetarian: null, description: null);
        var sidecarText = "Name: salmon and brussels sprouts.\nIngredients: 1 1/2 cup water, 2 salmon fillets.\nCuisine: canadian.";
        var sidecar = CreateReadySidecar(sidecarText);
        var builder = new RecipeSearchDocumentBuilder();

        var (doc, reused) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipe,
            existing: null,
            sidecar,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.True(reused);
        Assert.Equal("ready", doc.EmbeddingStatus);
        Assert.Equal(doc.SourceFingerprint, doc.EmbeddingFingerprint);
        Assert.NotNull(doc.EmbeddingJson);
        Assert.Contains("0.1", doc.EmbeddingJson, StringComparison.Ordinal);
    }

    [Fact]
    public void HydrateSearchDocument_ReusesReadySidecar_WhenUnicodeNormalizationDiffersAcrossRuntimes()
    {
        var recipe = CreateHydratedRecipe();
        var sidecarText = "Name: salmon and brussels sprouts.\nDescription: roasted salmon with crispy sprouts..\nIngredients: 1 ½ cup water, 2 salmon fillets.\nCuisine: canadian.\nVegetarian: true.";
        var sidecar = CreateReadySidecar(sidecarText);
        var builder = new RecipeSearchDocumentBuilder();

        var (doc, reused) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipe,
            existing: null,
            sidecar,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.True(reused);
        Assert.Equal("ready", doc.EmbeddingStatus);
        Assert.Equal(doc.SourceFingerprint, doc.EmbeddingFingerprint);
        Assert.NotNull(doc.EmbeddingJson);
    }

    [Fact]
    public void HydrateSearchDocument_RejectsSidecar_WhenSidecarIsStale()
    {
        var recipe = CreateHydratedRecipe();
        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var sidecar = CreateReadySidecar(
            content.DocumentText,
            sourceFingerprint: "current-export-fp",
            embeddingFingerprint: "older-export-fp");

        var (doc, reused) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipe,
            existing: null,
            sidecar,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.False(reused);
        Assert.Equal("pending", doc.EmbeddingStatus);
        Assert.Null(doc.EmbeddingFingerprint);
        Assert.Null(doc.EmbeddingJson);
    }

    [Fact]
    public void HydrateSearchDocument_RejectsSidecar_WhenRecipeNameDiffers()
    {
        var recipe = CreateHydratedRecipe(name: "Salmon and Brussels Sprouts");
        var builder = new RecipeSearchDocumentBuilder();
        var sidecar = CreateReadySidecar("Name: completely different dish.\nIngredients: 1 1/2 cup water.");

        var (doc, reused) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipe,
            existing: null,
            sidecar,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.False(reused);
        Assert.Equal("pending", doc.EmbeddingStatus);
        Assert.Null(doc.EmbeddingFingerprint);
        Assert.Null(doc.EmbeddingJson);
    }

    [Fact]
    public void HydrateSearchDocument_RejectsSidecar_WhenNotesPresenceDiffers()
    {
        var recipeWithoutNotes = CreateHydratedRecipe(notes: null);
        var builder = new RecipeSearchDocumentBuilder();
        var sidecarWithNotes = CreateReadySidecar("Name: salmon and brussels sprouts.\nNotes: secret family tweak.");

        var (doc1, reused1) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipeWithoutNotes,
            existing: null,
            sidecarWithNotes,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.False(reused1);
        Assert.Equal("pending", doc1.EmbeddingStatus);

        var recipeWithNotes = CreateHydratedRecipe(notes: "secret family tweak");
        var sidecarWithoutNotes = CreateReadySidecar("Name: salmon and brussels sprouts.");

        var (doc2, reused2) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipeWithNotes,
            existing: null,
            sidecarWithoutNotes,
            recomputeEmbeddings: false,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.False(reused2);
        Assert.Equal("pending", doc2.EmbeddingStatus);
    }

    [Fact]
    public void HydrateSearchDocument_RejectsSidecar_WhenRecomputeEmbeddingsIsTrue()
    {
        var recipe = CreateHydratedRecipe();
        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var exactFp = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        var sidecar = CreateReadySidecar(content.DocumentText, exactFp, exactFp);

        var (doc, reused) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            recipe,
            existing: null,
            sidecar,
            recomputeEmbeddings: true,
            ModelId,
            builder,
            DateTimeOffset.UtcNow);

        Assert.False(reused);
        Assert.Equal("pending", doc.EmbeddingStatus);
        Assert.Null(doc.EmbeddingFingerprint);
        Assert.Null(doc.EmbeddingJson);
    }
}
