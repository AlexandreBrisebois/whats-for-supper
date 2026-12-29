using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Recipes;
using Xunit;

namespace RecipeApi.Tests.Services.Recipes;

public sealed class SchemaOrgRecipeV3MapperTests
{
    private const string CompliantV3Json = """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "fr",
          "name": "Macaroni au fromage",
          "description": null,
          "publisher": {
            "@type": "Organization",
            "name": "Cuisinez | Télé-Québec"
          },
          "isBasedOn": "https://cuisinez.telequebec.tv/recettes/2295/macaroni-au-fromage",
          "recipeYield": "4 portions",
          "prepTime": "PT15M",
          "cookTime": "PT20M",
          "totalTime": "PT35M",
          "recipeCuisine": "Américaine",
          "recipeCategory": "Plat principal",
          "suitableForDiet": ["https://schema.org/VegetarianDiet"],
          "recipeIngredient": [
            "300 g (10 oz) de macaroni (ou autres pâtes courtes)",
            "375 ml (1 1/2 tasse) de lait",
            "10 g Épices Ail et origan fringants (sel, paprika, ail)",
            "450 g saucisses italiennes douces ou fortes, la chair seulement"
          ],
          "supply": [
            {
              "@type": "HowToSupply",
              "identifier": "supply-01-macaroni",
              "name": "Macaroni",
              "description": "ou autres pâtes courtes",
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 300,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 300 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-02-lait",
              "name": "Lait",
              "description": null,
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 375,
                "unitText": "ml",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 375 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-03-epices-ail-et-origan-fringants",
              "name": "Épices Ail et origan fringants",
              "description": "sel, paprika, ail",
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
              "identifier": "supply-04-saucisses-italiennes",
              "name": "Saucisses italiennes",
              "description": "douces ou fortes, la chair seulement",
              "requiredQuantity": {
                "@type": "QuantitativeValue",
                "value": 450,
                "unitText": "g",
                "additionalProperty": [
                  { "@type": "PropertyValue", "name": "numerator", "value": 450 },
                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                  { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                ]
              }
            }
          ],
          "tool": [
            {
              "@type": "HowToTool",
              "identifier": "tool-01-casserole-moyenne",
              "name": "Casserole moyenne",
              "description": null
            }
          ],
          "recipeInstructions": [
            {
              "@type": "HowToSection",
              "identifier": "section-01",
              "position": 1,
              "name": "Étapes principales",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-01-01",
                  "position": 1,
                  "text": "Cuire 2 ou 3 minutes avant d'ajouter 125 ml (1/2 tasse) de lait.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "dir-01-01-01",
                      "position": 1,
                      "text": "Cuire 2 ou 3 minutes avant d'ajouter 125 ml (1/2 tasse) de lait.",
                      "performTime": "PT3M",
                      "tool": [
                        {
                          "@type": "HowToTool",
                          "identifier": "tool-01-casserole-moyenne",
                          "name": "Casserole moyenne"
                        }
                      ],
                      "supply": [
                        {
                          "@type": "HowToSupply",
                          "identifier": "bind-01-01-01",
                          "name": "Lait",
                          "requiredQuantity": {
                            "@type": "QuantitativeValue",
                            "value": 125,
                            "unitText": "ml",
                            "additionalProperty": [
                              { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-lait" },
                              { "@type": "PropertyValue", "name": "bindingRole", "value": "equivalence" },
                              { "@type": "PropertyValue", "name": "quote", "value": "125 ml (1/2 tasse) de lait" },
                              { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                              { "@type": "PropertyValue", "name": "numerator", "value": 125 },
                              { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                              { "@type": "PropertyValue", "name": "proseUnit", "value": "ml" },
                              { "@type": "PropertyValue", "name": "proseTemplate", "value": "{qty} de lait" },
                              { "@type": "PropertyValue", "name": "secondaryNumerator", "value": 1 },
                              { "@type": "PropertyValue", "name": "secondaryDenominator", "value": 2 },
                              { "@type": "PropertyValue", "name": "secondaryUnit", "value": "tasse" },
                              { "@type": "PropertyValue", "name": "equivalenceFormat", "value": "paren" }
                            ]
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ],
          "comment": [
            {
              "@type": "Comment",
              "name": "Variante",
              "text": "Ajouter de la chapelure grillée."
            }
          ],
          "nutrition": null
        }
        """;

    [Fact]
    public void DeriveId_MatchesRfc9562UuidV5VectorAndIsDeterministic()
    {
        var dnsNamespace = Guid.Parse("6ba7b810-9dad-11d1-80b4-00c04fd430c8");
        var actual = RecipeDeterministicIdentity.DeriveId(dnsNamespace, "www.example.com");
        Assert.Equal(Guid.Parse("2ed6657d-e927-568b-95e1-2665a8aea6a2"), actual);

        var recipeId = Guid.Parse("11111111-2222-4333-8444-555555555555");
        Assert.Equal(
            RecipeDeterministicIdentity.DeriveId(recipeId, "supply-01-macaroni"),
            RecipeDeterministicIdentity.DeriveId(recipeId, "supply-01-macaroni"));
        Assert.NotEqual(
            RecipeDeterministicIdentity.DeriveId(recipeId, "supply-01-macaroni"),
            RecipeDeterministicIdentity.DeriveId(recipeId, "supply-02-lait"));
    }

    [Fact]
    public void ParseStrict_AndWriteRoundTrip_PreservesStrictBoundary1AndCleanSupplyNames()
    {
        var recipeId = Guid.Parse("22222222-3333-4444-8555-666666666666");
        var parsed = SchemaOrgRecipeDocumentReader.ParseStrict(CompliantV3Json);
        Assert.Equal("fr", parsed.InLanguage);
        Assert.Equal("Cuisinez | Télé-Québec", parsed.Publisher?.Name);
        Assert.Equal("PT15M", parsed.PrepTime);
        Assert.Equal("PT20M", parsed.CookTime);
        Assert.Equal("PT35M", parsed.TotalTime);
        Assert.Equal("Épices Ail et origan fringants", parsed.Supply[2].Name);
        Assert.Equal("sel, paprika, ail", parsed.Supply[2].Description);
        Assert.Single(parsed.Tool);
        Assert.Single(parsed.Comment!);

        var (content1, _) = SchemaOrgRecipeMapper.FromSchemaOrg(recipeId, CompliantV3Json);
        var (content2, _) = SchemaOrgRecipeMapper.FromSchemaOrg(recipeId, CompliantV3Json);
        Assert.Equal(3, content1.ContentSchemaVersion);
        Assert.Equal(content1.ContentRevision, content2.ContentRevision);
        Assert.Equal(
            content1.IngredientLines.Select(x => x.Id),
            content2.IngredientLines.Select(x => x.Id));
        Assert.Equal(
            RecipeDeterministicIdentity.DeriveId(recipeId, "supply-01-macaroni"),
            content1.IngredientLines[0].Id);

        var groceryLines = SupperIngredientProjection.Read(
            new Recipe
            {
                Id = recipeId,
                Servings = 4,
                StructuredContent = JsonSerializer.Serialize(content1, StructuredRecipeFormatting.Json)
            },
            target: 8);
        Assert.Equal("Épices Ail et origan fringants", groceryLines[2].Name);
        Assert.Equal("Saucisses italiennes", groceryLines[3].Name);

        var writtenJson = SchemaOrgRecipeDocumentWriter.Write(content1, CompliantV3Json, recipeId: recipeId);
        var reparsed = SchemaOrgRecipeDocumentReader.ParseStrict(writtenJson);
        Assert.Equal("fr", reparsed.InLanguage);
        Assert.Equal("Épices Ail et origan fringants", reparsed.Supply[2].Name);
        Assert.Single(reparsed.RecipeInstructions[0].ItemListElement[0].ItemListElement[0].Supply);
    }

    [Theory]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","languageCode":"FR","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"fr","sourceName":"Ricardo","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"fr","suggestedPairing":"Wine","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"fr","notes":"Family private note","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"FR","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"fr","name":"X","recipeIngredient":["1 g salt"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-salt","name":"Salt","additionalProperty":[{"@type":"PropertyValue","name":"x","value":"y"}]}],"tool":[],"recipeInstructions":[]}""")]
    [InlineData("""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"fr","name":"X","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"name":"Prep","itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Mix.","supply":[],"itemListElement":[]}]}]}""")]
    public void ParseStrict_RejectsForbiddenOrMisplacedProperties(string invalidJson)
    {
        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeDocumentReader.ParseStrict(invalidJson));
    }

    [Fact]
    public void AssembleDocument_RejectsOverlappingSpansAndPassesV3Validation()
    {
        var recipeId = Guid.Parse("11111111-2222-3333-4444-555555555555");
        var pass1 = new SchemaOrgRecipe
        {
            Context = "https://schema.org/",
            Type = "Recipe",
            InLanguage = "en",
            Name = "Sauteed Greens",
            RecipeIngredient = ["2 tbsp olive oil"],
            Supply =
            [
                new HowToSupply
                {
                    Identifier = "supply-01-olive-oil",
                    Name = "Olive oil",
                    RequiredQuantity = new QuantitativeValue
                    {
                        Value = 2,
                        UnitText = "tbsp",
                        AdditionalProperty =
                        [
                            new SchemaOrgPropertyValue("PropertyValue", "numerator", JsonSerializer.SerializeToElement(2)),
                            new SchemaOrgPropertyValue("PropertyValue", "denominator", JsonSerializer.SerializeToElement(1)),
                            new SchemaOrgPropertyValue("PropertyValue", "scalingMode", JsonSerializer.SerializeToElement("proportional"))
                        ]
                    }
                }
            ],
            RecipeInstructions =
            [
                new HowToSection
                {
                    Identifier = "section-01",
                    Name = "Cook",
                    ItemListElement =
                    [
                        new HowToStep
                        {
                            Identifier = "step-01-01",
                            Text = "Heat 2 tbsp olive oil in a skillet."
                        }
                    ]
                }
            ]
        };

        var pass2 = new Pass2StepBindingResponse(
        [
            new Pass2StepBindings(
                "step-01-01",
                null,
                null,
                [
                    new Pass2BindingCandidate("supply-01-olive-oil", "inline_quantity", "2 tbsp olive oil", 1, 2, 1, "tbsp", null, null, null, null, null, null, null, null, null, null),
                    new Pass2BindingCandidate("supply-01-olive-oil", "mention", "olive oil", 1, null, null, null, null, null, null, null, null, null, null, null, null, null),
                    new Pass2BindingCandidate("supply-01-olive-oil", "mention", "2 tbsp olive oil", 1, null, null, null, null, null, null, null, null, null, null, null, null, null)
                ])
        ]);

        var assembled = SchemaOrgStepDirectionAssembler.AssembleDocument(pass1, pass2, recipeId);
        Assert.Equal(1, assembled.AcceptedBindings);
        Assert.Equal(["overlapping_span", "overlapping_span"], assembled.RejectedReasons);

        var json = JsonSerializer.Serialize(assembled.Document, StructuredRecipeFormatting.Json);
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(recipeId, json);
        Assert.Single(content.InstructionSections[0].Steps[0].Bindings);
    }

    [Fact]
    public void AssembleDocument_AllowsIdenticalSpanWithMatchingCollectiveGroup()
    {
        var recipeId = Guid.Parse("11111111-2222-3333-4444-666666666666");
        var pass1 = new SchemaOrgRecipe
        {
            Context = "https://schema.org/",
            Type = "Recipe",
            InLanguage = "en",
            Name = "Aromatic Base",
            RecipeIngredient = ["1 clove garlic", "1 tsp ginger"],
            Supply =
            [
                new HowToSupply { Identifier = "supply-01-garlic", Name = "Garlic" },
                new HowToSupply { Identifier = "supply-02-ginger", Name = "Ginger" }
            ],
            RecipeInstructions =
            [
                new HowToSection
                {
                    Identifier = "section-01",
                    Name = "Cook",
                    ItemListElement =
                    [
                        new HowToStep
                        {
                            Identifier = "step-01-01",
                            Text = "Stir in the aromatics until fragrant."
                        }
                    ]
                }
            ]
        };

        var pass2 = new Pass2StepBindingResponse(
        [
            new Pass2StepBindings(
                "step-01-01",
                null,
                null,
                [
                    new Pass2BindingCandidate("supply-01-garlic", "mention", "aromatics", 1, null, null, null, null, null, null, null, null, null, null, null, null, "aromatics"),
                    new Pass2BindingCandidate("supply-02-ginger", "mention", "aromatics", 1, null, null, null, null, null, null, null, null, null, null, null, null, "aromatics")
                ])
        ]);

        var assembled = SchemaOrgStepDirectionAssembler.AssembleDocument(pass1, pass2, recipeId);
        Assert.Equal(2, assembled.AcceptedBindings);
        Assert.Empty(assembled.RejectedReasons);

        var json = JsonSerializer.Serialize(assembled.Document, StructuredRecipeFormatting.Json);
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(recipeId, json);
        Assert.Equal(2, content.InstructionSections[0].Steps[0].Bindings.Count);
    }
}
