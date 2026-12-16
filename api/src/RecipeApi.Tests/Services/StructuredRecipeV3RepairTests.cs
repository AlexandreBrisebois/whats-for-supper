using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Integration;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class StructuredRecipeV3RepairTests
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static T InvokeNonPublic<T>(Type type, string methodName, params object?[] args)
    {
        try
        {
            return (T)type.GetMethod(methodName, BindingFlags.NonPublic | BindingFlags.Static)!.Invoke(null, args)!;
        }
        catch (TargetInvocationException ex) when (ex.InnerException is not null)
        {
            ExceptionDispatchInfo.Capture(ex.InnerException).Throw();
            throw;
        }
    }

    private static FoodVocabularyAuthority CreateFixtureAuthority()
    {
        var bytes = File.ReadAllBytes(Path.Combine(DeploymentCalendarPostgresTests.RepositoryRoot(),
            "api/src/RecipeApi.Tests/Fixtures/food-vocabulary-three-anchor-v1.json"));
        var reference = new FoodVocabularyReference("fixture-three-anchor-v1", FoodVocabularyDefinitions.Sha256(bytes));
        return new FoodVocabularyAuthority(reference, [new(reference, 1, bytes)]);
    }

    private static string BuildInitialV3Json() => """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "en",
          "name": "Karaage Test Bowl",
          "recipeYield": "2 portions",
          "recipeIngredient": ["10 g Spice Blend", "2 Green Onion", "1 tbsp Seasoned Rice Vinegar", "320 g Chicken Breast Tenders"],
          "supply": [
            {
              "@type": "HowToSupply",
              "identifier": "supply-01-spice",
              "name": "Spice Blend",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 10,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 10 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-02-onion",
              "name": "Green Onion",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 2,
                "unitText": null,
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 2 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-03-vinegar",
              "name": "Seasoned Rice Vinegar",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 1,
                "unitText": "tbsp",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 1 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-04-chicken",
              "name": "Chicken Breast Tenders",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 320,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 320 },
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
              "position": 1,
              "name": "Instructions",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-01-01",
                  "position": 1,
                  "text": "Season chicken with Spice Blend.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-01-01-01",
                      "position": 1,
                      "text": "Season chicken with Spice Blend.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-01-01",
                          "name": "Chicken Breast Tenders",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-04-chicken" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "mention" },
                              { "@type": "PropertyValue", "name": "quote", "value": "chicken" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 }
                            ]
                          }
                        },
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-01-02",
                          "name": "Spice Blend",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-01-spice" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "omitted_amount" },
                              { "@type": "PropertyValue", "name": "quote", "value": "Spice Blend" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 1 }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                },
                {
                  "@type": "HowToStep",
                  "identifier": "step-01-02",
                  "position": 2,
                  "text": "Add half the green onions and 1/2 tbsp (1 tbsp) vinegar.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-01-02-01",
                      "position": 1,
                      "text": "Add half the green onions and 1/2 tbsp (1 tbsp) vinegar.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-02-01",
                          "name": "Green Onion",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-onion" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "fraction" },
                              { "@type": "PropertyValue", "name": "quote", "value": "half the green onions" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 2 }
                            ]
                          }
                        },
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-02-02",
                          "name": "Seasoned Rice Vinegar",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "value": 0.5,
                            "unitText": "tbsp",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-03-vinegar" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "dual_tier" },
                              { "@type": "PropertyValue", "name": "quote", "value": "1/2 tbsp (1 tbsp) vinegar" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "numerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "denominator", "value": 2 },
                              { "@type": "PropertyValue", "name": "proseUnit", "value": "tbsp" },
                              { "@type": "PropertyValue", "name": "tier4pNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "tier4pDenominator", "value": 1 },
                              { "@type": "PropertyValue", "name": "proseTemplate", "value": "{amount} {unit} vinegar" }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                },
                {
                  "@type": "HowToStep",
                  "identifier": "step-01-03",
                  "position": 3,
                  "text": "Top with remaining green onions.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-01-03-01",
                      "position": 1,
                      "text": "Top with remaining green onions.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-03-01",
                          "name": "Green Onion",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-onion" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "remainder" },
                              { "@type": "PropertyValue", "name": "quote", "value": "remaining green onions" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 2 }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
        """;

    private static string BuildMultiSectionRepairedV3Json() => """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "en",
          "name": "Karaage Test Bowl",
          "recipeYield": "2 portions",
          "recipeIngredient": ["10 g Spice Blend", "2 Green Onion", "1 tbsp Seasoned Rice Vinegar", "320 g Chicken Breast Tenders"],
          "supply": [
            {
              "@type": "HowToSupply",
              "identifier": "supply-01-spice",
              "name": "Spice Blend",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 10,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 10 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-02-onion",
              "name": "Green Onion",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 2,
                "unitText": null,
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 2 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-03-vinegar",
              "name": "Seasoned Rice Vinegar",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 1,
                "unitText": "tbsp",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 1 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-04-chicken",
              "name": "Chicken Breast Tenders",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 320,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 320 },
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
              "position": 1,
              "name": "1 | Prep chicken",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-01-01",
                  "position": 1,
                  "text": "• Season chicken with Spice Blend.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-01-01-01",
                      "position": 1,
                      "text": "• Season chicken with Spice Blend.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-01-01",
                          "name": "Chicken Breast Tenders",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-04-chicken" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "mention" },
                              { "@type": "PropertyValue", "name": "quote", "value": "chicken" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 }
                            ]
                          }
                        },
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-01-02",
                          "name": "Spice Blend",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-01-spice" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "omitted_amount" },
                              { "@type": "PropertyValue", "name": "quote", "value": "Spice Blend" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 1 }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            },
            {
              "@type": "HowToSection",
              "identifier": "section-02",
              "position": 2,
              "name": "2 | Make slaw",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-02-01",
                  "position": 1,
                  "text": "• Add half the green onions and 1/2 tbsp (1 tbsp) vinegar.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-02-01-01",
                      "position": 1,
                      "text": "• Add half the green onions and 1/2 tbsp (1 tbsp) vinegar.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-02-01-01",
                          "name": "Green Onion",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-onion" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "fraction" },
                              { "@type": "PropertyValue", "name": "quote", "value": "half the green onions" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 2 }
                            ]
                          }
                        },
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-02-01-02",
                          "name": "Seasoned Rice Vinegar",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "value": 0.5,
                            "unitText": "tbsp",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-03-vinegar" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "dual_tier" },
                              { "@type": "PropertyValue", "name": "quote", "value": "1/2 tbsp (1 tbsp) vinegar" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "numerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "denominator", "value": 2 },
                              { "@type": "PropertyValue", "name": "proseUnit", "value": "tbsp" },
                              { "@type": "PropertyValue", "name": "tier4pNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "tier4pDenominator", "value": 1 },
                              { "@type": "PropertyValue", "name": "proseTemplate", "value": "{amount} {unit} vinegar" }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            },
            {
              "@type": "HowToSection",
              "identifier": "section-03",
              "position": 3,
              "name": "3 | Finish and serve",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-03-01",
                  "position": 1,
                  "text": "• Top with remaining green onions.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-03-01-01",
                      "position": 1,
                      "text": "• Top with remaining green onions.",
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-03-01-01",
                          "name": "Green Onion",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-onion" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "remainder" },
                              { "@type": "PropertyValue", "name": "quote", "value": "remaining green onions" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "shareDenominator", "value": 2 }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
        """;

    [Fact]
    public void PrepareContentRepair_StepsOnlyOnV3Document_PreservesSectionsAndPass2Bindings()
    {
        var recipeId = Guid.NewGuid();
        var authority = CreateFixtureAuthority();
        var initialRaw = BuildInitialV3Json();
        var (initialContent, initialEvidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, sourceUrl: null, authority: authority, operationId: Guid.NewGuid(), origin: "source");

        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Karaage Test Bowl",
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(initialContent, WebJson),
            FoodMappingEvidence = initialEvidence,
            Servings = initialContent.Servings
        };
        var captured = InvokeNonPublic<RecipePublicationFields>(typeof(StructuredRecipeContentStore), "Observe", recipe);
        var repairedRaw = BuildMultiSectionRepairedV3Json();

        var prepared = InvokeNonPublic<StructuredRecipeExport>(
            typeof(StructuredRecipeContentStore),
            "PrepareContentRepair",
            captured,
            repairedRaw,
            new[] { "steps" },
            initialContent,
            "repair-steps-rev-1",
            null);

        var qualified = FoodMappingQualification.Prepare(
            prepared, authority, Guid.NewGuid(), initialContent, initialEvidence);
        var repaired = qualified.Export.Content;

        Assert.Equal(3, repaired.ContentSchemaVersion);
        Assert.Equal(["1 | Prep chicken", "2 | Make slaw", "3 | Finish and serve"],
            repaired.InstructionSections.Select(s => s.Name ?? string.Empty).ToArray());

        var correlation = CookingStepProjection.CorrelateIngredientSteps(repaired);
        Assert.All(repaired.IngredientLines, line => Assert.NotEmpty(correlation[line.Id]));

        var projection = CookingStepProjection.Read(repaired, 4);
        Assert.True(projection.ValidatedUses > 0);
        Assert.Equal(0, projection.UncertainUses);
        Assert.Contains(projection.Sections.SelectMany(s => s.Steps),
            st => st.Text.Contains("1 tbsp", StringComparison.Ordinal) && st.ProjectedSpans?.Any(sp => sp.Kind == "scaled") == true);

        var writtenJson = StructuredRecipeContentStore.ToSchemaOrgJson(repaired, repairedRaw, recipe.Name, recipe.Description);
        var parsedDoc = SchemaOrgRecipeDocumentReader.ParseStrict(writtenJson);
        Assert.Contains(parsedDoc.RecipeInstructions.SelectMany(s => s.ItemListElement).SelectMany(st => st.ItemListElement),
            dir => dir.Supply is { Count: > 0 });

        var (roundTripped, _) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, writtenJson, sourceUrl: null, authority: authority, operationId: Guid.NewGuid(), origin: "source");
        Assert.Equal(3, roundTripped.InstructionSections.Count);
        Assert.True(CookingStepProjection.Read(roundTripped, 4).ValidatedUses > 0);
    }

    [Fact]
    public void PrepareContentRepair_IngredientsAndStepsWithProtectedHumanLine_PreservesProtectedAndRemapsBindings()
    {
        var recipeId = Guid.NewGuid();
        var authority = CreateFixtureAuthority();
        var initialRaw = BuildInitialV3Json();
        var (initialContent, initialEvidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, sourceUrl: null, authority: authority, operationId: Guid.NewGuid(), origin: "source");

        var editedChicken = initialContent.IngredientLines[3] with
        {
            Description = "organic chicken tenders",
            Provenance = initialContent.IngredientLines[3].Provenance with
            {
                Origin = "human",
                ProtectedFields = ["description", "amount", "amountText", "unit"]
            }
        };
        var currentContent = initialContent with
        {
            ContentRevision = "human-edit-rev",
            IngredientLines = [initialContent.IngredientLines[0], initialContent.IngredientLines[1], initialContent.IngredientLines[2], editedChicken]
        };
        var qualifiedPrior = FoodMappingQualification.Prepare(
            new StructuredRecipeExport(recipeId, currentContent, initialRaw), authority, Guid.NewGuid(), initialContent, initialEvidence);
        currentContent = qualifiedPrior.Export.Content;

        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Karaage Test Bowl",
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(currentContent, WebJson),
            FoodMappingEvidence = qualifiedPrior.Evidence,
            Servings = currentContent.Servings
        };
        var captured = InvokeNonPublic<RecipePublicationFields>(typeof(StructuredRecipeContentStore), "Observe", recipe);

        var prepared = InvokeNonPublic<StructuredRecipeExport>(
            typeof(StructuredRecipeContentStore),
            "PrepareContentRepair",
            captured,
            BuildMultiSectionRepairedV3Json(),
            new[] { "ingredients", "steps" },
            currentContent,
            "repair-both-rev-1",
            null);

        var qualified = InvokeNonPublic<FoodMappingPreparation>(
            typeof(FoodMappingQualification),
            "PrepareCapturedPhotoRepair",
            prepared,
            authority,
            Guid.NewGuid(),
            currentContent,
            qualifiedPrior.Evidence,
            null);

        var repaired = qualified.Export.Content;
        Assert.Contains(repaired.IngredientLines, l => l.Id == editedChicken.Id && l.Description == "organic chicken tenders");
        Assert.Equal(3, repaired.InstructionSections.Count);
        var correlation = CookingStepProjection.CorrelateIngredientSteps(repaired);
        Assert.NotEmpty(correlation[editedChicken.Id]);
        Assert.True(CookingStepProjection.Read(repaired, 4).ValidatedUses > 0);
    }

    [Fact]
    public void PreparePhotoIngredientRepair_IngredientsOnly_PreservesV3StepBindingsIncludingRemainder()
    {
        var recipeId = Guid.NewGuid();
        var authority = CreateFixtureAuthority();
        var initialRaw = BuildInitialV3Json();
        var (initialContent, initialEvidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, sourceUrl: null, authority: authority, operationId: Guid.NewGuid(), origin: "source");

        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Karaage Test Bowl",
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(initialContent, WebJson),
            FoodMappingEvidence = initialEvidence,
            Servings = initialContent.Servings
        };
        var captured = InvokeNonPublic<RecipePublicationFields>(typeof(StructuredRecipeContentStore), "Observe", recipe);
        var updatedRaw = initialRaw.Replace("320 g Chicken Breast Tenders", "340 g Chicken Breast Tenders", StringComparison.Ordinal);

        var prepared = InvokeNonPublic<StructuredRecipeExport>(
            typeof(StructuredRecipeContentStore),
            "PreparePhotoIngredientRepair",
            captured,
            updatedRaw,
            "repair-ing-rev-1");

        var repaired = prepared.Content;
        Assert.Equal(3, repaired.ContentSchemaVersion);
        Assert.NotEqual(initialContent.SourceRevision, repaired.SourceRevision);

        var correlation = CookingStepProjection.CorrelateIngredientSteps(repaired);
        Assert.Equal([2, 3], correlation[repaired.IngredientLines[1].Id]);

        var projection = CookingStepProjection.Read(repaired, 4);
        Assert.Equal(5, projection.ValidatedUses);
        Assert.Equal(0, projection.UncertainUses);
    }

    [Fact]
    public void PrepareEditV2_EditingStep1_PreservesV3RemainderBindingOnUneditedStep3()
    {
        var recipeId = Guid.NewGuid();
        var initialRaw = BuildInitialV3Json();
        var (initialContent, _) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, sourceUrl: null, authority: null, operationId: Guid.NewGuid(), origin: "source");

        var step1 = initialContent.InstructionSections[0].Steps[0];
        var step2 = initialContent.InstructionSections[0].Steps[1];
        var step3 = initialContent.InstructionSections[0].Steps[2];
        var sectionsJson = JsonSerializer.SerializeToElement(new[]
        {
            new
            {
                id = initialContent.InstructionSections[0].Id,
                name = initialContent.InstructionSections[0].Name,
                steps = new[]
                {
                    new { id = step1.Id, text = "Pat chicken dry and season." },
                    new { id = step2.Id, text = step2.Text },
                    new { id = step3.Id, text = step3.Text }
                }
            }
        });

        var editInput = new UpdateRecipeDto
        {
            ExpectedContentRevision = initialContent.ContentRevision,
            InstructionSections = sectionsJson
        };

        var result = InvokeNonPublic<StructuredRecipeWriteResult>(
            typeof(StructuredRecipeEditPlanner),
            "PrepareEditV2",
            initialContent,
            editInput,
            (Func<Guid>)Guid.NewGuid,
            (Func<string>)(() => "edit-rev-1"));

        var updatedSteps = result.Content.InstructionSections[0].Steps;
        Assert.Empty(updatedSteps[0].Bindings);
        Assert.Equal(2, updatedSteps[1].Bindings.Count);
        Assert.Single(updatedSteps[2].Bindings);
    }
}
