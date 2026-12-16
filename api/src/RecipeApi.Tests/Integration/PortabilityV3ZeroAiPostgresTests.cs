using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Management;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class PortabilityV3ZeroAiPostgresTests : IAsyncLifetime, IDisposable
{
    private readonly string _database = "wfs_portability_v3_" + Guid.NewGuid().ToString("N");
    private readonly string _backup = Path.Combine(Path.GetTempPath(), "wfs-portability-backup-" + Guid.NewGuid().ToString("N"));
    private NpgsqlConnection _admin = null!;
    private string _connection = null!;
    private TestWebApplicationFactory _factory = null!;
    private Mock<IChatClient> _strictChat = null!;
    private Mock<IEmbeddingProvider> _strictEmbedding = null!;

    public async Task InitializeAsync()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        _admin = new NpgsqlConnection(settings.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _database);

        settings.Database = _database;
        _connection = settings.ConnectionString;
        await using var sql = new NpgsqlConnection(_connection);
        await sql.OpenAsync();
        await PostgresScript.ApplySchemaAsync(sql);

        _strictChat = new Mock<IChatClient>(MockBehavior.Strict);
        _strictEmbedding = new Mock<IEmbeddingProvider>(MockBehavior.Strict);

        _factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            configureServices: services =>
            {
                services.RemoveAll<IChatClient>();
                services.AddSingleton(_strictChat.Object);
                services.RemoveAll<IEmbeddingProvider>();
                services.AddSingleton(_strictEmbedding.Object);
            },
            configurationOverrides: new()
            {
                ["Tests:PostgresConnectionString"] = _connection,
                ["Tests:LocalRecipeStore"] = "true",
                ["Recovery:BackupRoot"] = _backup,
                ["Recovery:WaitSeconds"] = "10"
            });
    }

    public async Task DisposeAsync()
    {
        if (_factory is not null)
        {
            await _factory.DisposeAsync();
        }
        if (_admin is not null)
        {
            await PostgresScript.DropDatabaseAsync(_admin, _database);
            await _admin.DisposeAsync();
        }
        if (Directory.Exists(_backup))
        {
            Directory.Delete(_backup, recursive: true);
        }
    }

    public void Dispose() => _admin?.Dispose();

    [PostgresFact]
    public async Task LibraryExportAndImport_SchemaVersion2_ZeroPiiAndZeroAiCalls()
    {
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;

        using (var seedScope = _factory.Services.CreateScope())
        {
            var sp = seedScope.ServiceProvider;
            var db = sp.GetRequiredService<RecipeDbContext>();
            var store = sp.GetRequiredService<IRecipeStore>();
            var searchBuilder = sp.GetRequiredService<IRecipeSearchDocumentBuilder>();

            var v3Json = BuildSampleV3Json();
            var vocabulary = await sp.GetRequiredService<FoodVocabularyStore>().CaptureAuthorityAsync(null, CancellationToken.None);
            var operationId = RecipeDeterministicIdentity.DeriveId(recipeId, "seed-op");
            var (content, evidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                recipeId,
                v3Json,
                "https://example.test/macaroni",
                vocabulary,
                operationId,
                "source",
                explicitServings: 4,
                overrideIngredientTexts: null);

            var recipe = new Recipe
            {
                Id = recipeId,
                Name = "Macaroni au fromage",
                Description = "Gratin crémeux",
                Notes = "TOP SECRET HOUSEHOLD NOTE",
                AddedBy = memberId,
                Rating = RecipeRating.Love,
                Servings = 4,
                PrepTime = "PT15M",
                CookTime = "PT20M",
                TotalTime = "PT35M",
                InLanguage = "fr",
                ContentSchemaVersion = 3,
                CuisineType = "Américaine",
                MealTypes = ["Supper"],
                SupperSuitable = true,
                IsVegetarian = true,
                IsReady = true,
                IsDiscoverable = false,
                RotationHumanOff = true,
                RotationSource = "Human",
                CookedSuppressed = true,
                LastCookedDate = DateTimeOffset.UtcNow,
                ImageCount = 1,
                FinishedDishIndex = 0,
                SourceUrl = "https://example.test/macaroni",
                RawMetadata = v3Json,
                StructuredContent = JsonSerializer.Serialize(content, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                FoodMappingEvidence = evidence
            };
            db.Recipes.Add(recipe);

            var deletedRecipe = new Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Deleted Recipe",
                IsReady = true,
                DeletedAt = DateTimeOffset.UtcNow,
                RawMetadata = v3Json
            };
            db.Recipes.Add(deletedRecipe);

            db.IngredientCategories.Add(new IngredientCategory
            {
                NormalizedKey = "lait",
                GrocerySection = "Dairy",
                Confidence = 0.99,
                Source = "manual",
                CreatedAt = DateTimeOffset.UtcNow
            });

            var scrubbedProjection = new Recipe
            {
                Id = recipe.Id,
                Name = recipe.Name,
                Description = recipe.Description,
                Notes = null,
                CuisineType = recipe.CuisineType,
                MealTypes = recipe.MealTypes,
                IsVegetarian = recipe.IsVegetarian,
                TotalTime = recipe.TotalTime,
                StructuredContent = recipe.StructuredContent,
                RawMetadata = recipe.RawMetadata
            };
            var searchContent = searchBuilder.Build(scrubbedProjection);
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(scrubbedProjection, searchContent);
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
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.12f, 0.34f, 0.56f),
                LastIndexedAt = DateTimeOffset.UtcNow
            });

            await db.SaveChangesAsync();

            var recipesRoot = sp.GetRequiredService<RecipesRootResolver>().Root;
            var recipeDir = Path.Combine(recipesRoot, recipeId.ToString("D"));
            var originalDir = Path.Combine(recipeDir, "original");
            Directory.CreateDirectory(originalDir);
            await File.WriteAllBytesAsync(Path.Combine(recipeDir, "hero.webp"), [1, 2, 3, 4]);
            await File.WriteAllBytesAsync(Path.Combine(originalDir, "0.jpg"), [5, 6, 7]);
            await File.WriteAllBytesAsync(Path.Combine(originalDir, "source.pdf"), Encoding.UTF8.GetBytes("%PDF-1.4"));
            await File.WriteAllTextAsync(Path.Combine(originalDir, "content.html"), "<html><body>Recipe</body></html>");
            await store.WriteInfoAsync(new RecipeInfo
            {
                Id = recipeId,
                Name = recipe.Name,
                Notes = recipe.Notes,
                AddedBy = memberId,
                Rating = recipe.Rating,
                Language = "fr"
            });
        }

        string exportDir;
        using (var exportScope = _factory.Services.CreateScope())
        {
            var sp = exportScope.ServiceProvider;
            var exportService = sp.GetRequiredService<RecipeLibraryExportService>();
            var result = await exportService.ExportAsync("v3-zero-ai-export", includeEmbeddings: true, includeNotes: false);
            Assert.Equal(1, result.RecipesExported);

            var dataRoot = sp.GetRequiredService<DataRootResolver>().Root;
            exportDir = RecipeLibraryExportService.ResolveExportDirectory(dataRoot, "v3-zero-ai-export");
            using var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(exportDir, "manifest.json")));
            Assert.Equal(2, manifest.RootElement.GetProperty("schemaVersion").GetInt32());

            var exportedRecipeDir = Path.Combine(exportDir, "recipes", recipeId.ToString("D"));
            var exportedRecipeJson = await File.ReadAllTextAsync(Path.Combine(exportedRecipeDir, "recipe.json"));
            var exportedInfoJson = await File.ReadAllTextAsync(Path.Combine(exportedRecipeDir, "recipe.info"));
            var exportedSearchJson = await File.ReadAllTextAsync(Path.Combine(exportedRecipeDir, "search.index.json"));

            Assert.DoesNotContain("TOP SECRET HOUSEHOLD NOTE", exportedRecipeJson, StringComparison.Ordinal);
            Assert.DoesNotContain("TOP SECRET HOUSEHOLD NOTE", exportedInfoJson, StringComparison.Ordinal);
            Assert.DoesNotContain("TOP SECRET HOUSEHOLD NOTE", exportedSearchJson, StringComparison.Ordinal);
            SchemaOrgRecipeDocumentReader.ParseStrict(exportedRecipeJson);

            var exportedInfo = JsonSerializer.Deserialize<RecipeInfo>(exportedInfoJson)!;
            Assert.Null(exportedInfo.AddedBy);
            Assert.Null(exportedInfo.Notes);
            Assert.Equal(RecipeRating.Unknown, exportedInfo.Rating);
            Assert.Null(exportedInfo.LastCookedDate);
            Assert.False(exportedInfo.RotationHumanOff);
            Assert.Equal("Unknown", exportedInfo.RotationSource);

            Assert.True(File.Exists(Path.Combine(exportedRecipeDir, "hero.webp")));
            Assert.True(File.Exists(Path.Combine(exportedRecipeDir, "original", "0.jpg")));
            Assert.True(File.Exists(Path.Combine(exportedRecipeDir, "original", "source.pdf")));
            Assert.True(File.Exists(Path.Combine(exportedRecipeDir, "original", "content.html")));
        }

        using (var cleanScope = _factory.Services.CreateScope())
        {
            var sp = cleanScope.ServiceProvider;
            var db = sp.GetRequiredService<RecipeDbContext>();
            await db.RecipeSearchDocuments.ExecuteDeleteAsync();
            await db.IngredientCategories.ExecuteDeleteAsync();
            await db.WorkflowTasks.ExecuteDeleteAsync();
            await db.WorkflowInstances.ExecuteDeleteAsync();
            await db.Recipes.ExecuteDeleteAsync();
            await db.FamilyMembers.ExecuteDeleteAsync();

            var recipesRoot = sp.GetRequiredService<RecipesRootResolver>().Root;
            if (Directory.Exists(recipesRoot))
            {
                Directory.Delete(recipesRoot, recursive: true);
                Directory.CreateDirectory(recipesRoot);
            }

            var importService = sp.GetRequiredService<RecipeLibraryImportService>();
            var importResult = await importService.ImportAsync("v3-zero-ai-export", attributedMemberId: null, recomputeEmbeddings: false, conflictPolicy: "skip");
            Assert.Equal(1, importResult.RecipesImported);
            Assert.Equal(1, importResult.EmbeddingsReused);
            Assert.Equal(0, importResult.EmbeddingsPending);
            Assert.False(importResult.SearchReconciliationQueued);
            Assert.Empty(await db.WorkflowInstances.ToListAsync());
            Assert.Empty(await db.FamilyMembers.ToListAsync());

            var imported = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(3, imported.ContentSchemaVersion);
            Assert.Equal("fr", imported.InLanguage);
            Assert.Equal("PT15M", imported.PrepTime);
            Assert.Equal("PT20M", imported.CookTime);
            Assert.Equal("PT35M", imported.TotalTime);
            Assert.Null(imported.AddedBy);
            Assert.Null(imported.Notes);
            Assert.Equal(RecipeRating.Unknown, imported.Rating);
            Assert.Null(imported.LastCookedDate);
            Assert.False(imported.RotationHumanOff);

            var searchDoc = await db.RecipeSearchDocuments.AsNoTracking().SingleAsync(s => s.RecipeId == recipeId);
            Assert.Equal("ready", searchDoc.IndexStatus);
            Assert.Equal("ready", searchDoc.EmbeddingStatus);
            Assert.NotNull(searchDoc.EmbeddingJson);

            var projection = sp.GetRequiredService<IngredientProjectionService>();
            var preview = await projection.ReadPreviewAsync(recipeId, 6, CancellationToken.None);
            Assert.NotNull(preview);
            Assert.NotNull(preview!.InstructionProjection);
            Assert.Contains(preview.InstructionProjection!.Sections.SelectMany(s => s.Steps).SelectMany(st => st.ProjectedSpans ?? []), spn => spn.Kind == "scaled");
        }

        _strictChat.VerifyNoOtherCalls();
        _strictEmbedding.VerifyNoOtherCalls();
    }

    [PostgresFact]
    public async Task WfsShareV2_TxtBundle_ExportsZeroPiiAndImportsZeroAi_WithCollisionReassignment()
    {
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;

        using (var seedScope = _factory.Services.CreateScope())
        {
            var sp = seedScope.ServiceProvider;
            var db = sp.GetRequiredService<RecipeDbContext>();
            var searchBuilder = sp.GetRequiredService<IRecipeSearchDocumentBuilder>();
            var v3Json = BuildSampleV3Json();
            var vocabulary = await sp.GetRequiredService<FoodVocabularyStore>().CaptureAuthorityAsync(null, CancellationToken.None);
            var (content, evidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                recipeId,
                v3Json,
                "https://example.test/macaroni",
                vocabulary,
                RecipeDeterministicIdentity.DeriveId(recipeId, "seed-share"),
                "source",
                explicitServings: 4,
                overrideIngredientTexts: null);

            var recipe = new Recipe
            {
                Id = recipeId,
                Name = "Macaroni au fromage",
                Description = "Gratin crémeux",
                Notes = "TOP SECRET HOUSEHOLD NOTE",
                AddedBy = memberId,
                Rating = RecipeRating.Love,
                Servings = 4,
                PrepTime = "PT15M",
                CookTime = "PT20M",
                TotalTime = "PT35M",
                InLanguage = "fr",
                ContentSchemaVersion = 3,
                CuisineType = "Américaine",
                MealTypes = ["Supper"],
                SupperSuitable = true,
                IsVegetarian = true,
                IsReady = true,
                IsDiscoverable = true,
                LastCookedDate = DateTimeOffset.UtcNow,
                ImageCount = 1,
                FinishedDishIndex = 0,
                SourceUrl = "https://example.test/macaroni",
                RawMetadata = v3Json,
                StructuredContent = JsonSerializer.Serialize(content, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                FoodMappingEvidence = evidence
            };
            db.Recipes.Add(recipe);
            db.IngredientCategories.Add(new IngredientCategory
            {
                NormalizedKey = "lait",
                GrocerySection = "Dairy",
                Confidence = 0.99,
                Source = "manual",
                CreatedAt = DateTimeOffset.UtcNow
            });

            var scrubbedProjection = new Recipe
            {
                Id = recipe.Id,
                Name = recipe.Name,
                Description = recipe.Description,
                Notes = null,
                CuisineType = recipe.CuisineType,
                MealTypes = recipe.MealTypes,
                IsVegetarian = recipe.IsVegetarian,
                TotalTime = recipe.TotalTime,
                StructuredContent = recipe.StructuredContent,
                RawMetadata = recipe.RawMetadata
            };
            var searchContent = searchBuilder.Build(scrubbedProjection);
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(scrubbedProjection, searchContent);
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
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.12f, 0.34f, 0.56f),
                LastIndexedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();

            var recipesRoot = sp.GetRequiredService<RecipesRootResolver>().Root;
            var originalDir = Path.Combine(recipesRoot, recipeId.ToString("D"), "original");
            Directory.CreateDirectory(originalDir);
            await File.WriteAllBytesAsync(Path.Combine(recipesRoot, recipeId.ToString("D"), "hero.webp"), [1, 2, 3, 4]);
            await File.WriteAllBytesAsync(Path.Combine(originalDir, "0.jpg"), [5, 6, 7]);
        }

        using var client = _factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", memberId.ToString());

        var shareResponse = await client.GetAsync($"/api/recipes/{recipeId}/share");
        Assert.Equal(HttpStatusCode.OK, shareResponse.StatusCode);
        var rawBundleJson = await shareResponse.Content.ReadAsStringAsync();
        Assert.DoesNotContain("TOP SECRET HOUSEHOLD NOTE", rawBundleJson, StringComparison.Ordinal);

        var bundle = JsonSerializer.Deserialize<RecipeShareBundleDto>(rawBundleJson, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.Equal("2.0", bundle.Version);
        Assert.NotNull(bundle.RecipeJson);
        SchemaOrgRecipeDocumentReader.ParseStrict(bundle.RecipeJson!);
        Assert.NotNull(bundle.SearchIndex);
        Assert.Equal("ready", bundle.SearchIndex!.EmbeddingStatus);
        Assert.NotNull(bundle.IngredientCategories);
        Assert.Single(bundle.IngredientCategories!);

        using (var cleanScope = _factory.Services.CreateScope())
        {
            var db = cleanScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            await db.RecipeSearchDocuments.ExecuteDeleteAsync();
            await db.IngredientCategories.ExecuteDeleteAsync();
            await db.WorkflowTasks.ExecuteDeleteAsync();
            await db.WorkflowInstances.ExecuteDeleteAsync();
            await db.Recipes.ExecuteDeleteAsync();
        }

        var importResponse = await client.PostAsJsonAsync("/api/recipes/import-bundle", bundle);
        Assert.Equal(HttpStatusCode.Created, importResponse.StatusCode);

        using (var verifyScope = _factory.Services.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Empty(await db.WorkflowInstances.ToListAsync());
            var imported = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(3, imported.ContentSchemaVersion);
            Assert.Equal("fr", imported.InLanguage);
            Assert.Equal("PT15M", imported.PrepTime);
            Assert.Equal("PT20M", imported.CookTime);
            var structured = StructuredRecipeContentStore.Read(imported);
            Assert.NotNull(structured);
            Assert.Equal(3, structured!.ContentSchemaVersion);
            Assert.NotEmpty(structured.InstructionSections.SelectMany(s => s.Steps).SelectMany(st => st.Bindings));

            var searchDoc = await db.RecipeSearchDocuments.AsNoTracking().SingleAsync(s => s.RecipeId == recipeId);
            Assert.Equal("ready", searchDoc.EmbeddingStatus);
            Assert.NotEmpty(await db.IngredientCategories.ToListAsync());
        }

        var previewResponse = await client.GetAsync($"/api/recipes/{recipeId}/ingredient-preview?targetServings=6");
        Assert.Equal(HttpStatusCode.OK, previewResponse.StatusCode);

        bundle.Recipe.Notes = "Importer private note";
        bundle.Recipe.Rating = 3;
        var collisionResponse = await client.PostAsJsonAsync("/api/recipes/import-bundle", bundle);
        Assert.Equal(HttpStatusCode.Created, collisionResponse.StatusCode);

        using (var collisionScope = _factory.Services.CreateScope())
        {
            var db = collisionScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var all = await db.Recipes.AsNoTracking().ToListAsync();
            Assert.Equal(2, all.Count);
            var duplicate = all.Single(r => r.Id != recipeId);
            Assert.Equal("Importer private note", duplicate.Notes);
            Assert.Equal(RecipeRating.Love, duplicate.Rating);
            Assert.DoesNotContain("Importer private note", duplicate.RawMetadata ?? string.Empty, StringComparison.Ordinal);
        }

        bundle.Version = "1.0";
        var badVersion = await client.PostAsJsonAsync("/api/recipes/import-bundle", bundle);
        Assert.Equal(HttpStatusCode.BadRequest, badVersion.StatusCode);

        _strictChat.VerifyNoOtherCalls();
        _strictEmbedding.VerifyNoOtherCalls();
    }

    private static string BuildSampleV3Json()
    {
        return """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "fr",
              "name": "Macaroni au fromage",
              "description": "Gratin crémeux",
              "publisher": { "@type": "Organization", "name": "Télé-Québec" },
              "isBasedOn": "https://example.test/macaroni",
              "recipeYield": "4 portions",
              "prepTime": "PT15M",
              "cookTime": "PT20M",
              "totalTime": "PT35M",
              "recipeCuisine": "Américaine",
              "recipeCategory": "Plat principal",
              "suitableForDiet": ["https://schema.org/VegetarianDiet"],
              "recipeIngredient": ["375 ml de lait"],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-01-lait",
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
                      "text": "Chauffer 375 ml de lait dans une casserole.",
                      "itemListElement": [
                        {
                          "@type": "HowToDirection",
                          "identifier": "dir-01-01-01",
                          "position": 1,
                          "text": "Chauffer 375 ml de lait dans une casserole.",
                          "tool": [],
                          "supply": [
                            {
                              "@type": "HowToSupply",
                              "identifier": "bind-01-01-01",
                              "name": "Lait",
                              "requiredQuantity": {
                                "@type": "QuantitativeValue",
                                "value": 375,
                                "unitText": "ml",
                                "additionalProperty": [
                                  { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-01-lait" },
                                  { "@type": "PropertyValue", "name": "bindingRole", "value": "inline_quantity" },
                                  { "@type": "PropertyValue", "name": "quote", "value": "375 ml de lait" },
                                  { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                                  { "@type": "PropertyValue", "name": "numerator", "value": 375 },
                                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                                  { "@type": "PropertyValue", "name": "proseUnit", "value": "ml" },
                                  { "@type": "PropertyValue", "name": "proseTemplate", "value": "{qty} de lait" }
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
    }
}
