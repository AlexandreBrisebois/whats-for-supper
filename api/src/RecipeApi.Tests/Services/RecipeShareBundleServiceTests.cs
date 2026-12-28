using RecipeApi.Tests.Infrastructure;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Recipes;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class RecipeShareBundleServiceTests
{
    private static readonly DateTimeOffset FixedNow = new(2026, 6, 15, 18, 30, 0, TimeSpan.Zero);
    private static readonly byte[] SamplePngBytes = [137, 80, 78, 71, 13, 10, 26, 10];
    private static readonly string SamplePngBase64 = Convert.ToBase64String(SamplePngBytes);

    private static RecipeDbContext CreateDb()
    {
        var options = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase($"ShareBundleTests_{Guid.NewGuid():N}")
            .Options;
        return new RecipeDbContext(options);
    }

    private static RecipeShareBundleService CreateService(
        RecipeDbContext db,
        InMemoryRecipeStore store,
        IWorkflowOrchestrator? orchestrator = null)
    {
        var clock = new FixedClock(FixedNow);
        var images = new ImageService(store, NullLogger<ImageService>.Instance);
        return new RecipeShareBundleService(
            clock,
            db,
            images,
            store,
            vocabulary: null,
            orchestrator: orchestrator,
            logger: NullLogger<RecipeShareBundleService>.Instance);
    }

    private static RecipeShareBundleDto CreateValidBundle(Guid? recipeId = null, string[]? mealTypes = null) => new()
    {
        Version = RecipeShareBundleSerializer.RecipeShareBundleVersion,
        Recipe = new ImportedRecipeDto
        {
            Name = "Garlic Butter Pasta",
            Description = "Quick weeknight pasta",
            Ingredients = ["200 g spaghetti", "2 tbsp butter"],
            Instructions =
            [
                new HowToSectionDto
                {
                    Name = "Cook",
                    ItemListElement = [new HowToStepDto { Text = "Boil pasta and toss with butter." }]
                }
            ],
            TotalTimeMinutes = 20,
            Servings = 2,
            SourceUrl = "https://example.test/garlic-pasta",
            SourceName = "Example Kitchen",
            CuisineType = "Italian",
            MealTypes = mealTypes ?? ["dinner"],
            IsSynthesized = false
        },
        RecipeJson = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Garlic Butter Pasta",
              "description": "Quick weeknight pasta",
              "publisher": { "@type": "Organization", "name": "Example Kitchen" },
              "isBasedOn": "https://example.test/garlic-pasta",
              "recipeYield": "2 portions",
              "totalTime": "PT20M",
              "recipeCuisine": "Italian",
              "recipeIngredient": ["200 g spaghetti", "2 tbsp butter"],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-spaghetti", "name": "spaghetti", "description": "200 g spaghetti" },
                { "@type": "HowToSupply", "identifier": "supply-02-butter", "name": "butter", "description": "2 tbsp butter" }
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
                      "text": "Boil pasta and toss with butter.",
                      "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Boil pasta and toss with butter." }]
                    }
                  ]
                }
              ]
            }
            """,
        Info = new RecipeShareInfoDto
        {
            ExportedAtUtc = FixedNow.AddHours(-1),
            BundleSource = RecipeShareBundleSerializer.BundleSource,
            RecipeId = recipeId ?? Guid.NewGuid()
        },
        Hero = new SharedImageDto { MimeType = "image/png", Base64 = SamplePngBase64 },
        Originals = [new SharedImageDto { MimeType = "image/png", Base64 = SamplePngBase64 }]
    };

    [Fact]
    public async Task ExportRecipeShareBundle_ScrubsPrivateFieldsAndSerializesCanonicalContent()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var recipeId = Guid.NewGuid();
        var rawMetadata = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Grandma Soup",
              "publisher": { "@type": "Organization", "name": "Family Cookbook" },
              "recipeIngredient": ["1 cup broth"],
              "supply": [{ "@type": "HowToSupply", "identifier": "supply-01-broth", "name": "broth" }],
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
                      "text": "Simmer gently.",
                      "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Simmer gently." }]
                    }
                  ]
                }
              ]
            }
            """;
        var (content, _) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId,
            rawMetadata,
            "https://example.test/soup",
            authority: null,
            operationId: Guid.NewGuid(),
            origin: "source");

        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Grandma Soup",
            Description = "Warm and comforting",
            SourceUrl = "https://example.test/soup",
            CuisineType = "French",
            MealTypes = ["dinner"],
            TotalTime = "PT1H15M",
            Servings = 4,
            ImageCount = 1,
            IsReady = true,
            Notes = "Private family note that must be scrubbed",
            Rating = RecipeRating.Love,
            RawMetadata = rawMetadata,
            StructuredContent = JsonSerializer.Serialize(content, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
            CreatedAt = FixedNow.AddDays(-1),
            UpdatedAt = FixedNow.AddDays(-1)
        });
        await db.SaveChangesAsync();

        await using (var heroStream = new MemoryStream(SamplePngBytes))
            await store.SaveHeroImageAsync(recipeId, heroStream);
        await using (var origStream = new MemoryStream(SamplePngBytes))
            await store.SaveOriginalImageAsync(recipeId, 0, "image/png", origStream);

        var service = CreateService(db, store);
        var bundle = await service.ExportRecipeShareBundle(recipeId);

        Assert.Equal("2.0", bundle.Version);
        Assert.NotNull(bundle.RecipeJson);
        SchemaOrgRecipeDocumentReader.ParseStrict(bundle.RecipeJson!);
        Assert.Equal("wfs-share", bundle.Info.BundleSource);
        Assert.Equal(recipeId, bundle.Info.RecipeId);
        Assert.Equal(FixedNow, bundle.Info.ExportedAtUtc);
        Assert.Null(bundle.Info.AppVersion);

        Assert.Null(bundle.Recipe.Notes);
        Assert.Null(bundle.Recipe.Rating);
        Assert.Equal("Grandma Soup", bundle.Recipe.Name);
        Assert.Equal("Family Cookbook", bundle.Recipe.SourceName);
        Assert.Equal(75, bundle.Recipe.TotalTimeMinutes);
        Assert.Equal(4, bundle.Recipe.Servings);
        Assert.Single(bundle.Recipe.Ingredients);
        Assert.Single(bundle.Recipe.Instructions);
        Assert.NotNull(bundle.Hero);
        Assert.Equal(SamplePngBase64, bundle.Hero!.Base64);
        Assert.Single(bundle.Originals);
    }

    [Fact]
    public async Task ExportRecipeShareBundle_ReturnsNullHeroWhenHeroImageMissing()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var recipeId = Guid.NewGuid();
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "No Hero",
            IsReady = true,
            CreatedAt = FixedNow,
            UpdatedAt = FixedNow
        });
        await db.SaveChangesAsync();

        var service = CreateService(db, store);
        var bundle = await service.ExportRecipeShareBundle(recipeId);
        Assert.Null(bundle.Hero);
    }

    [Fact]
    public async Task ExportRecipeShareBundle_ThrowsKeyNotFoundWhenRecipeMissing()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var service = CreateService(db, store);

        await Assert.ThrowsAsync<KeyNotFoundException>(() => service.ExportRecipeShareBundle(Guid.NewGuid()));
    }

    [Fact]
    public async Task ImportRecipeShareBundle_RejectsInvalidVersionSourceServingsAndImages()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var service = CreateService(db, store);
        var memberId = Guid.NewGuid();

        var badVersion = CreateValidBundle();
        badVersion.Version = "1.0";
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.ImportRecipeShareBundle(badVersion, memberId));

        var badSource = CreateValidBundle();
        badSource.Info.BundleSource = "other";
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.ImportRecipeShareBundle(badSource, memberId));

        var badServings = CreateValidBundle();
        badServings.Recipe.Servings = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.ImportRecipeShareBundle(badServings, memberId));

        var tooManyOriginals = CreateValidBundle();
        tooManyOriginals.Originals = Enumerable.Range(0, 6)
            .Select(_ => new SharedImageDto { MimeType = "image/png", Base64 = SamplePngBase64 })
            .ToList();
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.ImportRecipeShareBundle(tooManyOriginals, memberId));

        var badBase64 = CreateValidBundle();
        badBase64.Hero = new SharedImageDto { MimeType = "image/png", Base64 = "not-valid-base64!!!" };
        await Assert.ThrowsAsync<FormatException>(() => service.ImportRecipeShareBundle(badBase64, memberId));
    }

    [Fact]
    public async Task ImportRecipeShareBundle_AssignsNewIdWhenRecipeIdAlreadyExists()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var existingId = Guid.NewGuid();
        var memberId = Guid.NewGuid();
        db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Importer" });
        await db.SaveChangesAsync();
        db.Recipes.Add(new Recipe
        {
            Id = existingId,
            Name = "Garlic Butter Pasta",
            SourceUrl = "https://example.test/garlic-pasta",
            IsReady = true,
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "200 g spaghetti", "2 tbsp butter" } }),
            CreatedAt = FixedNow.AddDays(-2),
            UpdatedAt = FixedNow.AddDays(-2)
        });
        await db.SaveChangesAsync();

        var service = CreateService(db, store);
        var bundle = CreateValidBundle(recipeId: existingId);

        var imported = await service.ImportRecipeShareBundle(bundle, memberId);

        Assert.NotEqual(existingId, imported.Id);
        Assert.Equal(2, await db.Recipes.CountAsync());
        Assert.NotNull(await store.ReadRecipeJsonAsync(imported.Id));
        Assert.NotNull(await store.ReadInfoAsync(imported.Id));
    }

    [Fact]
    public async Task ImportRecipeShareBundle_ZeroAi_NeverTriggersCategorizationEvenWhenMealTypesEmpty()
    {
        await using var db = CreateDb();
        var store = new InMemoryRecipeStore();
        var orchestrator = new Mock<IWorkflowOrchestrator>(MockBehavior.Strict);

        var service = CreateService(db, store, orchestrator.Object);
        var memberId = Guid.NewGuid();
        db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Importer" });
        await db.SaveChangesAsync();

        var withMealTypes = CreateValidBundle(mealTypes: ["dinner"]);
        await service.ImportRecipeShareBundle(withMealTypes, memberId);

        var withoutMealTypes = CreateValidBundle(mealTypes: []);
        await service.ImportRecipeShareBundle(withoutMealTypes, memberId);
        orchestrator.VerifyNoOtherCalls();
    }

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
