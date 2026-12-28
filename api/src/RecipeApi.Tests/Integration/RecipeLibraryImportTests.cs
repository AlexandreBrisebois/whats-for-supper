using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeLibraryImportTests
{
    [Fact]
    public async Task ImportEndpoint_ValidRequest_Returns202AndEnqueuesRecipesImport()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        Dictionary<string, string>? capturedParams = null;
        factory.WorkflowOrchestratorMock
            .Setup(o => o.TriggerAsync("recipes-import", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
            .Callback<string, Dictionary<string, string>, DateTimeOffset?>((_, p, _) => capturedParams = p)
            .ReturnsAsync(new WorkflowInstance { Id = instanceId, WorkflowId = "recipes-import", Status = WorkflowStatus.Pending });

        using var client = factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/management/recipes/import", new { exportId = "2026-12-05-cookbook" });

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Recipe import task enqueued.", body.GetProperty("message").GetString());
        Assert.Equal(instanceId, body.GetProperty("taskId").GetGuid());
        Assert.NotNull(capturedParams);
        Assert.Equal("2026-12-05-cookbook", capturedParams!["exportId"]);
        Assert.Equal("skip", capturedParams["conflictPolicy"]);
        Assert.Equal("false", capturedParams["recomputeEmbeddings"]);
    }

    [Theory]
    [InlineData("")]
    [InlineData("../escape")]
    [InlineData("sub/dir")]
    [InlineData("sub\\dir")]
    public async Task ImportEndpoint_InvalidExportId_Returns400(string badExportId)
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/management/recipes/import", new { exportId = badExportId });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ImportRecipesProcessor_RoundTripIntoCleanDb_HydratesRecipesWithoutGhostMembersAndHandlesEmbeddings()
    {
        await using var sourceFactory = await TestWebApplicationFactory.CreateAsync();
        string exportDir;
        Guid recipeId = Guid.NewGuid();
        var exportId = "roundtrip-export";

        using (var sourceScope = sourceFactory.Services.CreateScope())
        {
            var db = sourceScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var store = sourceScope.ServiceProvider.GetRequiredService<IRecipeStore>();
            var dataRoot = sourceScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
            var memberId = Guid.NewGuid();
            db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Alex", CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow });

            var recipe = new Recipe
            {
                Id = recipeId,
                Name = "Lentil Curry",
                Description = "Cozy red lentil curry",
                RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Lentil Curry","recipeIngredient":["1 cup red lentils","1 can coconut milk"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Simmer lentils.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Simmer lentils."}]}]}]}""",
                AddedBy = memberId,
                Notes = null,
                Rating = RecipeRating.Love,
                CuisineType = "Indian",
                MealTypes = ["Supper"],
                IsVegetarian = true,
                TotalTime = "PT35M",
                ImageCount = 1,
                FinishedDishIndex = 0,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            };
            db.Recipes.Add(recipe);
            db.IngredientCategories.Add(new IngredientCategory
            {
                NormalizedKey = "red lentils",
                GrocerySection = "Pantry",
                Confidence = 0.99,
                Source = "llm",
                CreatedAt = DateTimeOffset.UtcNow
            });

            var builder = new RecipeSearchDocumentBuilder();
            var content = builder.Build(recipe);
            var fp = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipeId,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                EmbeddingFingerprint = fp,
                SourceFingerprint = fp,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.25f, 0.5f, 0.75f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();

            using (var hero = new MemoryStream("fake-hero"u8.ToArray()))
                await store.SaveHeroImageAsync(recipeId, hero);

            var exportProcessor = new ManagementProcessor(
                sourceScope.ServiceProvider.GetRequiredService<ManagementService>(),
                db,
                "ExportRecipes");

            await exportProcessor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "export_recipes",
                ProcessorName = "ExportRecipes",
                Payload = JsonSerializer.Serialize(new { exportId, includeEmbeddings = "true", includeNotes = "false" })
            }, CancellationToken.None);

            exportDir = Path.Combine(dataRoot, "exports", exportId);
            Assert.True(Directory.Exists(exportDir));

            await using var destFactory = await TestWebApplicationFactory.CreateAsync();
            destFactory.WorkflowOrchestratorMock
                .Setup(o => o.TriggerAsync("search-reconciliation", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
                .ReturnsAsync(new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "search-reconciliation", Status = WorkflowStatus.Pending });

            using var destScope = destFactory.Services.CreateScope();
            var destDb = destScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var destDataRoot = destScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
            var destRecipesRoot = destScope.ServiceProvider.GetRequiredService<RecipesRootResolver>().Root;

            CopyDir(exportDir, Path.Combine(destDataRoot, "exports", exportId));

            var importProcessor = new ManagementProcessor(
                destScope.ServiceProvider.GetRequiredService<ManagementService>(),
                destDb,
                "ImportRecipes");

            var initialMembersCount = await destDb.FamilyMembers.CountAsync();

            await importProcessor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "import_recipes",
                ProcessorName = "ImportRecipes",
                Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "skip", recomputeEmbeddings = "false" })
            }, CancellationToken.None);

            Assert.Equal(initialMembersCount, await destDb.FamilyMembers.CountAsync());
            var imported = await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal("Lentil Curry", imported.Name);
            Assert.Null(imported.AddedBy);
            Assert.True(imported.IsReady);
            Assert.True(imported.IsVegetarian);
            Assert.Equal(RecipeRating.Unknown, imported.Rating);
            Assert.Equal("ai", imported.HeroSource);
            Assert.True(File.Exists(Path.Combine(destRecipesRoot, recipeId.ToString(), "hero.webp")));
            Assert.Equal(1, await destDb.IngredientCategories.CountAsync(c => c.NormalizedKey == "red lentils"));

            var searchDoc = await destDb.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == recipeId);
            Assert.Equal("ready", searchDoc.IndexStatus);
            Assert.Equal("ready", searchDoc.EmbeddingStatus);
            destFactory.WorkflowOrchestratorMock.Verify(
                o => o.TriggerAsync("search-reconciliation", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()),
                Times.Never);

            var tracked = await destDb.Recipes.SingleAsync(r => r.Id == recipeId);
            tracked.Notes = "New household note";
            await destDb.SaveChangesAsync();
            destDb.ChangeTracker.Clear();

            await importProcessor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "import_recipes",
                ProcessorName = "ImportRecipes",
                Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "skip", recomputeEmbeddings = "false" })
            }, CancellationToken.None);

            Assert.Equal("New household note", (await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId)).Notes);

            await importProcessor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "import_recipes",
                ProcessorName = "ImportRecipes",
                Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "overwrite", recomputeEmbeddings = "true" })
            }, CancellationToken.None);

            Assert.Null((await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId)).Notes);
            var pendingDoc = await destDb.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == recipeId);
            Assert.Equal("pending", pendingDoc.EmbeddingStatus);
            destFactory.WorkflowOrchestratorMock.Verify(
                o => o.TriggerAsync("search-reconciliation", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()),
                Times.Once);
        }
    }

    [Fact]
    public async Task ImportRecipesProcessor_MissingManifest_ThrowsWithoutMutatingDb()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var importProcessor = new ManagementProcessor(
            scope.ServiceProvider.GetRequiredService<ManagementService>(),
            db,
            "ImportRecipes");

        await Assert.ThrowsAsync<InvalidDataException>(() => importProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "import_recipes",
            ProcessorName = "ImportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId = "does-not-exist", conflictPolicy = "skip", recomputeEmbeddings = "false" })
        }, CancellationToken.None));

        Assert.Equal(0, await db.Recipes.CountAsync());
    }

    [Fact]
    public async Task ImportRecipesProcessor_PreservesUserHeroSourceAcrossImportAndOverwrite()
    {
        await using var sourceFactory = await TestWebApplicationFactory.CreateAsync();
        var recipeId = Guid.NewGuid();
        var exportId = "user-hero-export";

        using var sourceScope = sourceFactory.Services.CreateScope();
        var sourceDb = sourceScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var sourceStore = sourceScope.ServiceProvider.GetRequiredService<IRecipeStore>();
        var sourceDataRoot = sourceScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;

        sourceDb.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Homemade Bread",
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Homemade Bread","recipeIngredient":["500 g flour"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Bake.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Bake."}]}]}]}""",
            HeroSource = "user",
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await sourceDb.SaveChangesAsync();

        using (var hero = new MemoryStream("fake-user-hero"u8.ToArray()))
            await sourceStore.SaveHeroImageAsync(recipeId, hero);

        var exportProcessor = new ManagementProcessor(
            sourceScope.ServiceProvider.GetRequiredService<ManagementService>(),
            sourceDb,
            "ExportRecipes");
        await exportProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "export_recipes",
            ProcessorName = "ExportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, includeEmbeddings = "false", includeNotes = "false" })
        }, CancellationToken.None);

        var exportDir = Path.Combine(sourceDataRoot, "exports", exportId);

        await using var destFactory = await TestWebApplicationFactory.CreateAsync();
        using var destScope = destFactory.Services.CreateScope();
        var destDb = destScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var destDataRoot = destScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        CopyDir(exportDir, Path.Combine(destDataRoot, "exports", exportId));

        var importProcessor = new ManagementProcessor(
            destScope.ServiceProvider.GetRequiredService<ManagementService>(),
            destDb,
            "ImportRecipes");

        await importProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "import_recipes",
            ProcessorName = "ImportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "skip", recomputeEmbeddings = "false" })
        }, CancellationToken.None);

        Assert.Equal("user", (await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId)).HeroSource);

        var existing = await destDb.Recipes.SingleAsync(r => r.Id == recipeId);
        existing.HeroSource = "none";
        await destDb.SaveChangesAsync();
        destDb.ChangeTracker.Clear();

        await importProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "import_recipes",
            ProcessorName = "ImportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "overwrite", recomputeEmbeddings = "false" })
        }, CancellationToken.None);

        Assert.Equal("user", (await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId)).HeroSource);
    }

    [Fact]
    public async Task ImportRecipesProcessor_HydratesAiClassifiedFocusesAndRecomputesFallbackForLegacyExports()
    {
        await using var sourceFactory = await TestWebApplicationFactory.CreateAsync();
        var aiRecipeId = Guid.NewGuid();
        var legacyRecipeId = Guid.NewGuid();
        var exportId = "focus-portability-export";

        using var sourceScope = sourceFactory.Services.CreateScope();
        var sourceDb = sourceScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var sourceDataRoot = sourceScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;

        var aiRecipe = new Recipe
        {
            Id = aiRecipeId,
            Name = "Bouillabaisse",
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Bouillabaisse","recipeIngredient":["saffron","fennel"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Simmer.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Simmer."}]}]}]}""",
            Focuses = ["fish"],
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var legacyRecipe = new Recipe
        {
            Id = legacyRecipeId,
            Name = "Saumon au four",
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Saumon au four","recipeIngredient":["saumon","citron"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Bake.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Bake."}]}]}]}""",
            Focuses = null,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        sourceDb.Recipes.AddRange(aiRecipe, legacyRecipe);

        var builder = new RecipeSearchDocumentBuilder();
        foreach (var r in new[] { aiRecipe, legacyRecipe })
        {
            var content = builder.Build(r);
            var fp = SearchFingerprintService.ComputeSourceFingerprint(r, content);
            sourceDb.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = r.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                EmbeddingFingerprint = fp,
                SourceFingerprint = fp,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = DateTimeOffset.UtcNow
            });
        }
        await sourceDb.SaveChangesAsync();

        var exportProcessor = new ManagementProcessor(
            sourceScope.ServiceProvider.GetRequiredService<ManagementService>(),
            sourceDb,
            "ExportRecipes");
        await exportProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "export_recipes",
            ProcessorName = "ExportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, includeEmbeddings = "true", includeNotes = "false" })
        }, CancellationToken.None);

        var exportDir = Path.Combine(sourceDataRoot, "exports", exportId);
        var legacySidecarPath = Path.Combine(exportDir, "recipes", legacyRecipeId.ToString(), "search.index.json");
        if (File.Exists(legacySidecarPath))
        {
            File.Delete(legacySidecarPath);
        }

        await using var destFactory = await TestWebApplicationFactory.CreateAsync();
        using var destScope = destFactory.Services.CreateScope();
        var destDb = destScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var destDataRoot = destScope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        CopyDir(exportDir, Path.Combine(destDataRoot, "exports", exportId));

        var importProcessor = new ManagementProcessor(
            destScope.ServiceProvider.GetRequiredService<ManagementService>(),
            destDb,
            "ImportRecipes");

        await importProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "import_recipes",
            ProcessorName = "ImportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "skip", recomputeEmbeddings = "false" })
        }, CancellationToken.None);

        var importedAi = await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == aiRecipeId);
        Assert.NotNull(importedAi.Focuses);
        Assert.Equal(["fish"], importedAi.Focuses!);
        var aiDoc = await destDb.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == aiRecipeId);
        Assert.Equal("ready", aiDoc.EmbeddingStatus);
        using var aiMeta = JsonDocument.Parse(aiDoc.SearchMetadata);
        Assert.Equal(["fish"], aiMeta.RootElement.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray());

        var importedLegacy = await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == legacyRecipeId);
        Assert.Null(importedLegacy.Focuses);
        var legacyDoc = await destDb.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == legacyRecipeId);
        Assert.Equal("ready", legacyDoc.IndexStatus);
        using var legacyMeta = JsonDocument.Parse(legacyDoc.SearchMetadata);
        Assert.Equal(["fish"], legacyMeta.RootElement.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray());

        var trackedAi = await destDb.Recipes.SingleAsync(r => r.Id == aiRecipeId);
        trackedAi.Focuses = null;
        await destDb.SaveChangesAsync();
        destDb.ChangeTracker.Clear();

        await importProcessor.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "import_recipes",
            ProcessorName = "ImportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, conflictPolicy = "overwrite", recomputeEmbeddings = "false" })
        }, CancellationToken.None);

        var overwrittenAi = await destDb.Recipes.AsNoTracking().SingleAsync(r => r.Id == aiRecipeId);
        Assert.NotNull(overwrittenAi.Focuses);
        Assert.Equal(["fish"], overwrittenAi.Focuses!);
    }

    private static void CopyDir(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.GetFiles(source))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
        foreach (var dir in Directory.GetDirectories(source))
            CopyDir(dir, Path.Combine(destination, Path.GetFileName(dir)));
    }
}
