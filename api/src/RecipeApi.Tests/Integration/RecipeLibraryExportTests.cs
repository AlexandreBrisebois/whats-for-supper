using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeLibraryExportTests
{
    [Fact]
    public async Task ExportEndpoint_DefaultBody_Returns202AndEnqueuesRecipesExport()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        Dictionary<string, string>? capturedParams = null;
        factory.WorkflowOrchestratorMock
            .Setup(o => o.TriggerAsync("recipes-export", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
            .Callback<string, Dictionary<string, string>, DateTimeOffset?>((_, p, _) => capturedParams = p)
            .ReturnsAsync(new WorkflowInstance { Id = instanceId, WorkflowId = "recipes-export", Status = WorkflowStatus.Pending });

        using var client = factory.CreateClient();
        var response = await client.PostAsync("/api/management/recipes/export", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Recipe export task enqueued.", body.GetProperty("message").GetString());
        Assert.Equal(instanceId, body.GetProperty("taskId").GetGuid());
        var exportId = body.GetProperty("exportId").GetString();
        Assert.False(string.IsNullOrWhiteSpace(exportId));
        Assert.NotNull(capturedParams);
        Assert.Equal(exportId, capturedParams!["exportId"]);
        Assert.Equal("true", capturedParams["includeEmbeddings"]);
        Assert.Equal("false", capturedParams["includeNotes"]);
    }

    [Fact]
    public async Task ExportEndpoint_WithOptions_PassesIncludeEmbeddingsAndIncludeNotes()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var instanceId = Guid.NewGuid();
        Dictionary<string, string>? capturedParams = null;
        factory.WorkflowOrchestratorMock
            .Setup(o => o.TriggerAsync("recipes-export", It.IsAny<Dictionary<string, string>>(), It.IsAny<DateTimeOffset?>()))
            .Callback<string, Dictionary<string, string>, DateTimeOffset?>((_, p, _) => capturedParams = p)
            .ReturnsAsync(new WorkflowInstance { Id = instanceId, WorkflowId = "recipes-export", Status = WorkflowStatus.Pending });

        using var client = factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/management/recipes/export", new { includeEmbeddings = false, includeNotes = true });

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.NotNull(capturedParams);
        Assert.Equal("false", capturedParams!["includeEmbeddings"]);
        Assert.Equal("true", capturedParams["includeNotes"]);
    }

    [Fact]
    public async Task ExportEndpoint_MalformedJson_Returns400()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();
        using var content = new StringContent("{not-json", Encoding.UTF8, "application/json");

        var response = await client.PostAsync("/api/management/recipes/export", content);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ExportRecipesProcessor_WritesScrubbedExportWithEmbeddingsAndMedia_ExcludingDeletedAndUnready()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        var dataRoot = scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        var memberId = Guid.NewGuid();
        db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Alex", CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow });

        var readyId = Guid.NewGuid();
        var readyNoNotesId = Guid.NewGuid();
        var deletedId = Guid.NewGuid();
        var unreadyId = Guid.NewGuid();

        var readyRecipe = new Recipe
        {
            Id = readyId,
            Name = "Garlic Pasta",
            Description = "Quick weeknight pasta",
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Garlic Pasta","recipeIngredient":["200g pasta","2 cloves garlic"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Boil pasta.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Boil pasta."}]}]}]}""",
            AddedBy = memberId,
            Notes = "Kids loved extra parmesan",
            Rating = RecipeRating.Love,
            LastCookedDate = DateTimeOffset.UtcNow.AddDays(-2),
            CookedSuppressed = true,
            RotationHumanOff = true,
            RotationSource = "Human",
            IsDiscoverable = false,
            SupperSuitable = true,
            CuisineType = "Italian",
            MealTypes = ["Supper"],
            Focuses = ["pasta"],
            IsVegetarian = true,
            TotalTime = "PT20M",
            ImageCount = 1,
            FinishedDishIndex = 0,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var readyNoNotesRecipe = new Recipe
        {
            Id = readyNoNotesId,
            Name = "Tomato Soup",
            Description = "Warm soup",
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Tomato Soup","recipeIngredient":["4 tomatoes"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Simmer.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Simmer."}]}]}]}""",
            AddedBy = memberId,
            Notes = null,
            Rating = RecipeRating.Like,
            CuisineType = "French",
            MealTypes = ["Supper"],
            Focuses = [],
            IsVegetarian = true,
            ImageCount = 1,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var deletedRecipe = new Recipe
        {
            Id = deletedId,
            Name = "Deleted Stew",
            IsReady = true,
            DeletedAt = DateTimeOffset.UtcNow,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var unreadyRecipe = new Recipe
        {
            Id = unreadyId,
            Name = "Unfinished Pie",
            IsReady = false,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.AddRange(readyRecipe, readyNoNotesRecipe, deletedRecipe, unreadyRecipe);
        db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "garlic",
            GrocerySection = "Produce",
            Confidence = 0.95,
            Source = "llm",
            CreatedAt = DateTimeOffset.UtcNow
        });

        var builder = new RecipeSearchDocumentBuilder();
        foreach (var r in new[] { readyRecipe, readyNoNotesRecipe })
        {
            var docContent = builder.Build(r);
            var fp = SearchFingerprintService.ComputeSourceFingerprint(r, docContent);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = r.Id,
                DocumentText = docContent.DocumentText,
                SearchMetadata = docContent.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                EmbeddingFingerprint = fp,
                SourceFingerprint = fp,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f, 0.3f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = DateTimeOffset.UtcNow
            });
        }
        await db.SaveChangesAsync();

        using (var hero = new MemoryStream("fake-webp"u8.ToArray()))
            await store.SaveHeroImageAsync(readyId, hero);
        using (var orig = new MemoryStream("fake-jpg"u8.ToArray()))
            await store.SaveOriginalImageAsync(readyId, 0, "image/jpeg", orig);

        var processor = new RecipeApi.Services.Processors.ManagementProcessor(
            scope.ServiceProvider.GetRequiredService<ManagementService>(),
            db,
            "ExportRecipes");

        var exportId = "test-export-with-emb";
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "export_recipes",
            ProcessorName = "ExportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId, includeEmbeddings = "true", includeNotes = "false" })
        };

        await processor!.ExecuteAsync(task, CancellationToken.None);

        var exportDir = Path.Combine(dataRoot, "exports", exportId);
        Assert.True(Directory.Exists(exportDir));
        Assert.False(Directory.Exists(Path.Combine(dataRoot, "exports", $".pending-{exportId}")));
        Assert.True(File.Exists(Path.Combine(exportDir, "manifest.json")));
        Assert.True(File.Exists(Path.Combine(exportDir, "ingredient-categories.csv")));
        Assert.False(File.Exists(Path.Combine(exportDir, "family-members.json")));
        Assert.False(File.Exists(Path.Combine(exportDir, "weekly-plans.json")));

        Assert.True(Directory.Exists(Path.Combine(exportDir, "recipes", readyId.ToString())));
        Assert.True(Directory.Exists(Path.Combine(exportDir, "recipes", readyNoNotesId.ToString())));
        Assert.False(Directory.Exists(Path.Combine(exportDir, "recipes", deletedId.ToString())));
        Assert.False(Directory.Exists(Path.Combine(exportDir, "recipes", unreadyId.ToString())));

        Assert.True(File.Exists(Path.Combine(exportDir, "recipes", readyId.ToString(), "hero.webp")));

        var exportedInfo = JsonSerializer.Deserialize<RecipeInfo>(
            await File.ReadAllTextAsync(Path.Combine(exportDir, "recipes", readyId.ToString(), "recipe.info")),
            JsonDefaults.CamelCase)!;
        Assert.Null(exportedInfo.AddedBy);
        Assert.Equal(RecipeRating.Unknown, exportedInfo.Rating);
        Assert.Null(exportedInfo.Notes);
        Assert.Null(exportedInfo.LastCookedDate);
        Assert.False(exportedInfo.CookedSuppressed);
        Assert.False(exportedInfo.RotationHumanOff);
        Assert.Equal("Unknown", exportedInfo.RotationSource);
        Assert.True(exportedInfo.IsDiscoverable);
        Assert.Equal("Italian", exportedInfo.CuisineType);
        Assert.True(exportedInfo.IsVegetarian);
        Assert.NotNull(exportedInfo.Focuses);
        Assert.Equal(["pasta"], exportedInfo.Focuses!);

        var noNotesSidecar = JsonDocument.Parse(
            await File.ReadAllTextAsync(Path.Combine(exportDir, "recipes", readyNoNotesId.ToString(), "search.index.json")));
        Assert.Equal("ready", noNotesSidecar.RootElement.GetProperty("embeddingStatus").GetString());
        Assert.Empty(noNotesSidecar.RootElement.GetProperty("searchMetadata").GetProperty("focuses").EnumerateArray());

        var scrubbedNotesSidecar = JsonDocument.Parse(
            await File.ReadAllTextAsync(Path.Combine(exportDir, "recipes", readyId.ToString(), "search.index.json")));
        Assert.Equal("pending", scrubbedNotesSidecar.RootElement.GetProperty("embeddingStatus").GetString());
        Assert.Equal(["pasta"], scrubbedNotesSidecar.RootElement.GetProperty("searchMetadata").GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray());

        var dropExportId = "test-export-drop-emb";
        var dropTask = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "export_recipes",
            ProcessorName = "ExportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId = dropExportId, includeEmbeddings = "false", includeNotes = "true" })
        };
        await processor.ExecuteAsync(dropTask, CancellationToken.None);

        var dropDir = Path.Combine(dataRoot, "exports", dropExportId);
        Assert.False(File.Exists(Path.Combine(dropDir, "recipes", readyNoNotesId.ToString(), "search.index.json")));
        var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dropDir, "manifest.json")));
        Assert.False(manifest.RootElement.GetProperty("includeEmbeddings").GetBoolean());
        Assert.True(manifest.RootElement.GetProperty("includeNotes").GetBoolean());

        var keptNotesInfo = JsonSerializer.Deserialize<RecipeInfo>(
            await File.ReadAllTextAsync(Path.Combine(dropDir, "recipes", readyId.ToString(), "recipe.info")),
            JsonDefaults.CamelCase)!;
        Assert.Equal("Kids loved extra parmesan", keptNotesInfo.Notes);
        Assert.Null(keptNotesInfo.AddedBy);
    }
}
