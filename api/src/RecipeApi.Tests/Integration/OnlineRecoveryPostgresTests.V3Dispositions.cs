using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class OnlineRecoveryPostgresTests
{
    [PostgresFact]
    public async Task ExactSnapshot_V3ColumnsEditedOpsAndTwoPassHistory_RoundTripsCleanly()
    {
        var recipeId = Guid.NewGuid();
        var deletedId = Guid.NewGuid();
        var attemptTaskId = Guid.NewGuid();
        var sourceOpId = Guid.NewGuid();
        StructuredRecipeContent? editedContent = null;

        using (var seedScope = app.Services.CreateScope())
        {
            var sp = seedScope.ServiceProvider;
            var db = sp.GetRequiredService<RecipeDbContext>();
            var vocabularyStore = TestPublicationStore.Vocabulary(sp);
            var vocabulary = await vocabularyStore.CaptureAuthorityAsync(null, CancellationToken.None);
            var clock = sp.GetRequiredService<IClock>();

            var v3Json = """
                {
                  "@context": "https://schema.org/",
                  "@type": "Recipe",
                  "inLanguage": "fr",
                  "name": "Potage v3",
                  "recipeYield": "4 portions",
                  "prepTime": "PT10M",
                  "cookTime": "PT25M",
                  "totalTime": "PT35M",
                  "recipeIngredient": ["500 ml de bouillon"],
                  "supply": [
                    {
                      "@type": "HowToSupply",
                      "identifier": "supply-01-bouillon",
                      "name": "Bouillon",
                      "description": null,
                      "requiredQuantity": {
                        "@type": "QuantitativeValue",
                        "value": 500,
                        "unitText": "ml",
                        "additionalProperty": [
                          { "@type": "PropertyValue", "name": "numerator", "value": 500 },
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
                      "name": "Préparation",
                      "itemListElement": [
                        {
                          "@type": "HowToStep",
                          "identifier": "step-01-01",
                          "position": 1,
                          "text": "Faire mijoter 500 ml de bouillon.",
                          "itemListElement": [
                            {
                              "@type": "HowToDirection",
                              "identifier": "dir-01-01-01",
                              "position": 1,
                              "text": "Faire mijoter 500 ml de bouillon.",
                              "tool": [],
                              "supply": [
                                {
                                  "@type": "HowToSupply",
                                  "identifier": "bind-01-01-01",
                                  "name": "Bouillon",
                                  "requiredQuantity": {
                                    "@type": "QuantitativeValue",
                                    "value": 500,
                                    "unitText": "ml",
                                    "additionalProperty": [
                                      { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-01-bouillon" },
                                      { "@type": "PropertyValue", "name": "bindingRole", "value": "inline_quantity" },
                                      { "@type": "PropertyValue", "name": "quote", "value": "500 ml de bouillon" },
                                      { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                                      { "@type": "PropertyValue", "name": "numerator", "value": 500 },
                                      { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                                      { "@type": "PropertyValue", "name": "proseUnit", "value": "ml" },
                                      { "@type": "PropertyValue", "name": "proseTemplate", "value": "{qty} de bouillon" }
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

            var (initialContent, evidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                recipeId,
                v3Json,
                sourceUrl: null,
                vocabulary,
                RecipeDeterministicIdentity.DeriveId(recipeId, "init"),
                "source",
                explicitServings: 4,
                overrideIngredientTexts: null);

            var recipe = new Recipe
            {
                Id = recipeId,
                Name = "Potage v3",
                Servings = 4,
                InLanguage = "fr",
                PrepTime = "PT10M",
                CookTime = "PT25M",
                TotalTime = "PT35M",
                ContentSchemaVersion = 3,
                IsReady = true,
                RawMetadata = v3Json,
                StructuredContent = JsonSerializer.Serialize(initialContent, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                FoodMappingEvidence = evidence
            };
            db.Recipes.Add(recipe);
            db.Recipes.Add(new Recipe
            {
                Id = deletedId,
                Name = "Deleted v3",
                InLanguage = "en",
                ContentSchemaVersion = 3,
                DeletedAt = clock.UtcNow,
                RawMetadata = v3Json
            });

            var instance = new WorkflowInstance
            {
                Id = Guid.NewGuid(),
                WorkflowId = "recipe-import",
                Parameters = JsonSerializer.Serialize(new { recipeId }),
                Status = WorkflowStatus.Completed,
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow
            };
            var task = new WorkflowTask
            {
                TaskId = attemptTaskId,
                InstanceId = instance.Id,
                TaskName = "extract-recipe",
                ProcessorName = "ExtractRecipe",
                Payload = JsonSerializer.Serialize(new { recipeId }),
                Status = RecipeApi.Models.TaskStatus.Pending,
                DependsOn = [],
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow
            };
            db.WorkflowInstances.Add(instance);
            db.WorkflowTasks.Add(task);
            await db.SaveChangesAsync();

            var attempt = WorkflowProcessorHistory.Begin(db, task, instance, clock.UtcNow);
            await db.SaveChangesAsync();

            var receipt = JsonSerializer.Serialize(new
            {
                message = $"Published recipe candidate for {recipeId}",
                contentSchemaVersion = 3,
                twoPass = new
                {
                    pass1LatencyMs = 120L,
                    pass2LatencyMs = 85L,
                    pass1InputTokens = 400,
                    pass1OutputTokens = 150,
                    pass2InputTokens = 320,
                    pass2OutputTokens = 90,
                    completenessRetries = 0,
                    acceptedBindings = 1,
                    rejectedReasons = Array.Empty<string>()
                }
            });
            task.Status = RecipeApi.Models.TaskStatus.Completed;
            task.Result = receipt;
            await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "succeeded", processorReturned: true, receipt, clock.UtcNow.AddSeconds(1), CancellationToken.None);
            await db.SaveChangesAsync();

            var store = new StructuredRecipeContentStore(
                db,
                clock,
                sp.GetRequiredService<SupperProjectionInvalidation>(),
                vocabularyStore,
                sp.GetRequiredService<IValidationService>());
            var edited = await store.EditAsync(
                recipeId,
                initialContent.SourceRevision,
                sourceOpId,
                new UpdateRecipeDto
                {
                    ExpectedContentRevision = initialContent.ContentRevision,
                    Name = "Potage v3 modifié",
                    IngredientLines = JsonSerializer.SerializeToElement(initialContent.IngredientLines.Select(i => new
                    {
                        id = i.Id,
                        description = "de bouillon",
                        amount = QuantityMath.Parse("600"),
                        amountText = "600",
                        unit = new RecipeUnitDto("ml", null),
                        scaling = i.Scaling,
                        package = i.Package,
                        shopping = i.Shopping
                    }))
                });
            editedContent = edited.Content;
        }

        using var client = app.CreateAuthenticatedClient();
        var captureResponse = await client.PostAsync("/api/management/recovery/snapshots", null);
        Assert.Equal(HttpStatusCode.OK, captureResponse.StatusCode);
        using var captureDoc = JsonDocument.Parse(await captureResponse.Content.ReadAsStringAsync());
        var snapshotId = captureDoc.RootElement.GetProperty("snapshotId").GetString()!;

        var preflightResponse = await client.GetAsync($"/api/management/recovery/restore/{snapshotId}/preflight");
        Assert.Equal(HttpStatusCode.OK, preflightResponse.StatusCode);

        using (var mutateScope = app.Services.CreateScope())
        {
            var db = mutateScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            await db.StructuredRecipeOperations.ExecuteDeleteAsync();
            var target = await db.Recipes.SingleAsync(r => r.Id == recipeId);
            target.InLanguage = "es";
            target.PrepTime = "PT99M";
            await db.SaveChangesAsync();
        }

        var restoreResponse = await client.PostAsync($"/api/management/recovery/restore/{snapshotId}", null);
        Assert.Equal(HttpStatusCode.OK, restoreResponse.StatusCode);

        using (var verifyScope = app.Services.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var restored = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(3, restored.ContentSchemaVersion);
            Assert.Equal("fr", restored.InLanguage);
            Assert.Equal("PT10M", restored.PrepTime);
            Assert.Equal("PT25M", restored.CookTime);
            Assert.Equal("PT35M", restored.TotalTime);
            Assert.Equal(1, await db.StructuredRecipeOperations.CountAsync(o => o.OperationId == sourceOpId));
            Assert.Equal(JsonSerializer.Serialize(editedContent), JsonSerializer.Serialize(StructuredRecipeContentStore.Read(restored)));

            var restoredAttempt = await db.WorkflowProcessorAttempts.AsNoTracking().SingleAsync(a => a.TaskId == attemptTaskId);
            WorkflowProcessorHistory.Validate(restoredAttempt);
        }

        var snapshotFolder = Guid.Parse(snapshotId).ToString("N");
        var manifestPath = Path.Combine(backup, snapshotFolder, "manifest.json");
        var manifestText = await File.ReadAllTextAsync(manifestPath);
        Assert.DoesNotContain("canonical_", manifestText, StringComparison.Ordinal);

        var liveRecipeJsonPath = Path.Combine(app.Services.GetRequiredService<RecipesRootResolver>().Root, recipeId.ToString("D"), "recipe.json");
        var stagedRecipeJson = await File.ReadAllTextAsync(liveRecipeJsonPath);
        SchemaOrgRecipeDocumentReader.ParseStrict(stagedRecipeJson);
        using var stagedDoc = JsonDocument.Parse(stagedRecipeJson);
        Assert.Equal("fr", stagedDoc.RootElement.GetProperty("inLanguage").GetString());
        Assert.Equal("PT10M", stagedDoc.RootElement.GetProperty("prepTime").GetString());
        Assert.Equal("PT25M", stagedDoc.RootElement.GetProperty("cookTime").GetString());
    }

    [PostgresFact]
    public async Task DemoBaseline_CaptureAndRestore_PreservesV3DispositionsAndStripsRetiredFields()
    {
        var recipeId = Guid.NewGuid();

        using (var seedScope = app.Services.CreateScope())
        {
            var sp = seedScope.ServiceProvider;
            var db = sp.GetRequiredService<RecipeDbContext>();
            var snapshotService = sp.GetRequiredService<RecoverySnapshotService>();
            var searchBuilder = sp.GetRequiredService<IRecipeSearchDocumentBuilder>();
            var vocabulary = await TestPublicationStore.Vocabulary(sp).CaptureAuthorityAsync(null, CancellationToken.None);

            var v3Json = """
                {
                  "@context": "https://schema.org/",
                  "@type": "Recipe",
                  "inLanguage": "en",
                  "name": "Demo Chili",
                  "prepTime": "PT15M",
                  "cookTime": "PT45M",
                  "totalTime": "PT60M",
                  "recipeIngredient": ["1 lb beef"],
                  "supply": [
                    { "@type": "HowToSupply", "identifier": "supply-01-beef", "name": "Beef" }
                  ],
                  "tool": [],
                  "recipeInstructions": [
                    {
                      "@type": "HowToSection",
                      "identifier": "section-01",
                      "position": 1,
                      "name": "Cook",
                      "itemListElement": [
                        {
                          "@type": "HowToStep",
                          "identifier": "step-01-01",
                          "position": 1,
                          "text": "Simmer beef.",
                          "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Simmer beef." }]
                        }
                      ]
                    }
                  ]
                }
                """;
            var (content, evidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                recipeId,
                v3Json,
                null,
                vocabulary,
                RecipeDeterministicIdentity.DeriveId(recipeId, "demo-init"),
                "source",
                explicitServings: 4,
                overrideIngredientTexts: null);

            var recipe = new Recipe
            {
                Id = recipeId,
                Name = "Demo Chili",
                Servings = 4,
                InLanguage = "en",
                PrepTime = "PT15M",
                CookTime = "PT45M",
                TotalTime = "PT60M",
                ContentSchemaVersion = 3,
                IsReady = true,
                CookedSuppressed = true,
                LastCookedDate = DateTimeOffset.UtcNow,
                RawMetadata = v3Json,
                StructuredContent = JsonSerializer.Serialize(content, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                FoodMappingEvidence = evidence
            };
            db.Recipes.Add(recipe);

            var searchContent = searchBuilder.Build(recipe);
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, searchContent);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipeId,
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                IndexStatus = "ready",
                DocumentText = searchContent.DocumentText,
                SearchMetadata = searchContent.SearchMetadata,
                SourceFingerprint = fingerprint,
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                EmbeddingVersion = "v1",
                EmbeddingFingerprint = fingerprint,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.2f, 0.4f, 0.6f),
                LastIndexedAt = DateTimeOffset.UtcNow
            });

            var member = await db.FamilyMembers.FirstAsync();
            db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipeId,
                FamilyMemberId = member.Id,
                Vote = VoteType.Like,
                VotedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();

            var captured = await snapshotService.CaptureDemoAsync(CancellationToken.None);
            var inspect = await snapshotService.InspectDemoAsync(CancellationToken.None);
            Assert.True(inspect.Ready);

            var demoDir = Path.Combine(sp.GetRequiredService<DataRootResolver>().Root, "demo", captured.SnapshotId!.Value.ToString("N"));
            var dispositionsText = await File.ReadAllTextAsync(Path.Combine(demoDir, "dispositions.json"));
            Assert.DoesNotContain("canonical_", dispositionsText, StringComparison.Ordinal);

            db.Recipes.Remove(recipe);
            await db.SaveChangesAsync();

            await snapshotService.RestoreDemoAsync(null, CancellationToken.None);
            db.ChangeTracker.Clear();

            var restored = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(3, restored.ContentSchemaVersion);
            Assert.Equal("en", restored.InLanguage);
            Assert.Equal("PT15M", restored.PrepTime);
            Assert.Equal("PT45M", restored.CookTime);
            Assert.Null(restored.LastCookedDate);
            Assert.False(restored.CookedSuppressed);
            Assert.Empty(await db.RecipeVotes.ToListAsync());

            var restoredSearch = await db.RecipeSearchDocuments.AsNoTracking().SingleAsync(s => s.RecipeId == recipeId);
            Assert.Equal("ready", restoredSearch.EmbeddingStatus);
        }
    }
}
