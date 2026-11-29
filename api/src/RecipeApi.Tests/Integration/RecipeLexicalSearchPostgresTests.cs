using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Integration.Fixtures;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

/// <summary>Isolated PostgreSQL coverage for Task 3 database lexical retrieval.</summary>
public partial class RecipeLexicalSearchPostgresTests : IAsyncLifetime
{
    private const string ConnectionVariable = "WFS_TEST_POSTGRES_CONNECTION";
    private readonly string _databaseName = $"wfs_lexical_{Guid.NewGuid():N}";
    private NpgsqlConnection _admin = null!;
    private NpgsqlConnectionStringBuilder _connection = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable(ConnectionVariable)) { Pooling = false };
        _admin = new NpgsqlConnection(_connection.ConnectionString);
        await _admin.OpenAsync();
        await new NpgsqlCommand($"CREATE DATABASE {_databaseName}", _admin).ExecuteNonQueryAsync();
        _connection.Database = _databaseName;
        _db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(_connection.ConnectionString).Options);

        await using var schemaConnection = new NpgsqlConnection(_connection.ConnectionString);
        await schemaConnection.OpenAsync();
        await new NpgsqlCommand(ReadDatabaseFile("schema.sql"), schemaConnection).ExecuteNonQueryAsync();
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
        if (_admin is not null)
        {
            if (_admin.State == System.Data.ConnectionState.Open)
                await new NpgsqlCommand($"DROP DATABASE IF EXISTS {_databaseName} WITH (FORCE)", _admin).ExecuteNonQueryAsync();
            await _admin.DisposeAsync();
        }
    }

    [PostgresTheory]
    [InlineData("lexical")]
    [InlineData("vector")]
    [InlineData("focus")]
    [InlineData("similar")]
    public async Task GotoMembership_AppliesBeforeLexicalAndSemanticCandidateLimits(string path)
    {
        var vector = UnitVector(0);
        var source = await SeedReadyDocumentAsync("Chicken soup", "[\"chicken\"]", embedding: vector);
        var configured = await SeedReadyDocumentAsync("Chicken soup with herbs", "[\"chicken\"]", embedding: vector);
        var pending = await SeedReadyDocumentAsync("Chicken pending", "[]", ready: false, embedding: vector);
        var deleted = await SeedReadyDocumentAsync("Chicken deleted", "[]", deleted: true, embedding: vector);
        var gotos = new GoToService(new SystemClock(), _db, NullLogger<GoToService>.Instance);
        await gotos.SaveGoToListAsync(new GoToListDto { Items = [new() { RecipeId = configured.Id }, new() { RecipeId = pending.Id }, new() { RecipeId = deleted.Id }, new() { RecipeId = Guid.NewGuid() }] });
        var filters = new RecipeSearchFiltersDto { GotoOnly = true };
        if (path == "focus" || path == "similar")
        {
            var response = await (path == "similar" ? CreateSimilarService(candidateLimit: 1) : CreateService(new FixedEmbeddingProvider(vector), candidateLimit: 1))
                .SearchAsync(new RecipeSearchRequestDto
                {
                    SimilarToRecipeId = path == "similar" ? source.Id : null,
                    Preferences = path == "focus" ? new RecipeSearchPreferencesDto { Concepts = ["chicken"] } : null,
                    Filters = filters
                });
            Assert.Equal(new[] { configured.Id }, ResultIds(response));
        }
        else
        {
            var ids = path == "lexical"
                ? (await new RecipeLexicalSearchRepository(_db, new SystemClock()).SearchAsync("chicken", filters, 1)).Select(candidate => candidate.RecipeId)
                : (await new RecipeSemanticSearchRepository(_db, new SystemClock()).SearchAsync(vector, filters, SearchOptions(1).Semantic, null)).Select(candidate => candidate.RecipeId);
            Assert.Equal(new[] { configured.Id }, ids);
        }
        await gotos.SaveGoToListAsync(new GoToListDto());
        Assert.Empty(await new RecipeLexicalSearchRepository(_db, new SystemClock()).SearchAsync("chicken", filters, 1));
        Assert.Empty(await new RecipeSemanticSearchRepository(_db, new SystemClock()).SearchAsync(vector, filters, SearchOptions(1).Semantic, null));
    }

    [PostgresFact]
    public async Task BrowseGoto_PersistedMembershipFiltersBeforePagingAndIntersectsDiscovery()
    {
        var member = await SeedReadyDocumentAsync("Configured unrated", "[]");
        member.CreatedAt = DateTimeOffset.UtcNow.AddDays(-5);
        var hidden = await SeedReadyDocumentAsync("Configured hidden", "[]");
        hidden.IsDiscoverable = false;
        var pending = await SeedReadyDocumentAsync("Pending", "[]", ready: false);
        var deleted = await SeedReadyDocumentAsync("Deleted", "[]", deleted: true);
        for (var i = 0; i < 24; i++) await SeedReadyDocumentAsync($"Ordinary {i}", "[]");
        await _db.SaveChangesAsync();
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        { ["Tests:PostgresConnectionString"] = _connection.ConnectionString });
        using var client = factory.CreateClient();
        using var saved = await client.PutAsync("/api/goto", System.Net.Http.Json.JsonContent.Create(new GoToListDto { Items =
        [ new() { RecipeId = member.Id }, new() { RecipeId = hidden.Id }, new() { RecipeId = pending.Id },
          new() { RecipeId = deleted.Id }, new() { RecipeId = Guid.NewGuid() } ] }));
        saved.EnsureSuccessStatusCode();
        foreach (var discovery in new[] { false, true })
        {
            using var response = await client.GetAsync($"/api/recipes?gotoOnly=true&discoverableOnly={discovery}&limit=1");
            response.EnsureSuccessStatusCode();
            using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal(discovery ? 1 : 2, json.RootElement.GetProperty("pagination").GetProperty("total").GetInt32());
            var id = json.RootElement.GetProperty("recipes")[0].GetProperty("id").GetGuid();
            Assert.Contains(id, new[] { member.Id, hidden.Id });
        }
    }

    [PostgresFact]
    public async Task ClockSearch_LexicalAndSemanticUseSuppliedNewRecipeCutoff()
    {
        var clock = new DeploymentCalendarIntegrationTests.CalendarClock
        { UtcNow = new DateTimeOffset(2001, 2, 5, 12, 0, 0, TimeSpan.Zero) };
        var rows = new List<Recipe>();
        foreach (var offset in new[] { -1, 0, 1 })
        {
            var row = await SeedReadyDocumentAsync($"Chicken clock {offset}", "[\"chicken\"]", embedding: Enumerable.Repeat(1f, 1536).ToArray());
            row.CreatedAt = clock.UtcNow.AddDays(-30).AddSeconds(offset);
            rows.Add(row);
        }
        await _db.SaveChangesAsync();
        var filters = new RecipeSearchFiltersDto { NewRecipes = true };
        var lexical = await new RecipeLexicalSearchRepository(_db, clock).SearchAsync("chicken", filters, 50, null);
        var semantic = await new RecipeSemanticSearchRepository(_db, clock).SearchAsync(Enumerable.Repeat(1f, 1536).ToArray(), filters,
            new RecipeSemanticSearchOptions { EmbeddingModel = "task4", EmbeddingVersion = "v1" }, null);
        var expected = rows.Skip(1).Select(x => x.Id).Order();
        Assert.Equal(expected, lexical.Select(x => x.RecipeId).Order());
        Assert.Equal(expected, semantic.Select(x => x.RecipeId).Order());
    }

    [PostgresFact]
    public async Task SearchAsync_ReturnsBoundedCanonicalMatches_WithEligibilityAndHardFilters()
    {
        var chicken = await SeedReadyDocumentAsync("Poulet rôti au citron", "[\"poulet\",\"citron\"]");
        var reorderedPhrase = await SeedReadyDocumentAsync("Lemon chicken skillet", "[\"chicken\",\"lemon\"]");
        await SeedReadyDocumentAsync("Hidden chicken", "[\"chicken\"]", deleted: true);
        await SeedReadyDocumentAsync("Not ready chicken", "[\"chicken\"]", ready: false);
        for (var index = 0; index < 60; index++)
            await SeedReadyDocumentAsync($"Chicken candidate {index}", "[\"chicken\"]");

        var repository = new RecipeLexicalSearchRepository(_db, new RecipeApi.Services.SystemClock());
        var accented = await repository.SearchAsync("rôti", new RecipeSearchFiltersDto(), 50);
        var bounded = await repository.SearchAsync("chicken", new RecipeSearchFiltersDto(), 5);
        var partial = await repository.SearchAsync("chic", new RecipeSearchFiltersDto(), 50);
        var shortQuery = await repository.SearchAsync("ch", new RecipeSearchFiltersDto(), 50);
        var phrase = await repository.SearchAsync("chicken lemon", new RecipeSearchFiltersDto(), 50);

        Assert.Contains(accented, candidate => candidate.RecipeId == chicken.Id);
        Assert.Equal(5, bounded.Count);
        Assert.All(bounded, candidate => Assert.True(candidate.Score > 0));
        Assert.NotEmpty(partial);
        Assert.NotEmpty(shortQuery);
        Assert.Contains(phrase, candidate => candidate.RecipeId == reorderedPhrase.Id);
    }

    [PostgresFact]
    public async Task SearchAsync_UsesTrigramIndex_AtRepresentativeScale()
    {
        await using var connection = new NpgsqlConnection(_connection.ConnectionString);
        await connection.OpenAsync();
        await new NpgsqlCommand("""
            INSERT INTO recipes (id, rating, is_discoverable, is_vegetarian, is_ready, name)
            SELECT gen_random_uuid(), 0, TRUE, FALSE, TRUE, 'Candidate ' || series
            FROM generate_series(1, 100000) AS series;
            INSERT INTO recipe_search_documents (recipe_id, document_text, embedding_model, index_status)
            SELECT id,
                   CASE WHEN name = 'Candidate 5000' THEN 'Chicken lemon skillet dinner' ELSE 'Unrelated dinner candidate ' || name END,
                   'test',
                   'ready'
            FROM recipes;
            ANALYZE recipes;
            ANALYZE recipe_search_documents;
            """, connection).ExecuteNonQueryAsync();

        await using var command = new NpgsqlCommand("""
            EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
            SELECT d.recipe_id, word_similarity(@query, d.document_text) AS score
            FROM recipe_search_documents d
            INNER JOIN recipes r ON r.id = d.recipe_id
            WHERE r.deleted_at IS NULL
              AND r.is_ready = TRUE
              AND d.index_status = 'ready'
              AND d.document_text <> ''
              AND d.document_text ILIKE @pattern
            ORDER BY word_similarity(@query, d.document_text) DESC
            LIMIT 50;
            """, connection);
        command.Parameters.AddWithValue("query", "chicken lemon skillet");
        command.Parameters.AddWithValue("pattern", "%chicken lemon skillet%");
        var lines = new List<string>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) lines.Add(reader.GetString(0));
        var plan = string.Join(Environment.NewLine, lines);

        Assert.Contains("idx_recipe_search_documents_document_trgm", plan, StringComparison.Ordinal);
    }

    [PostgresFact]
    public async Task SearchAsync_ReturnsDatabaseLexicalResults_WhenEmbeddingProviderFails()
    {
        var recipe = await SeedReadyDocumentAsync("Chicken soup", "[\"chicken\"]");
        var grocery = new GroceryRecomputeService(_db, new AisleMapper(), NullLogger<GroceryRecomputeService>.Instance, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager()), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.Create(_db));
        var schedule = new ScheduleService(_db, NullLogger<ScheduleService>.Instance, new Mock<IScheduleEventPublisher>().Object, grocery, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager()), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.Create(_db), new SupperProjectionInvalidation(_db,new SystemClock(),new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())));
        var service = new RecipeSearchService(new SystemClock(), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())), _db, schedule, new FailingEmbeddingProvider(), lexicalRepository: new RecipeLexicalSearchRepository(_db, new RecipeApi.Services.SystemClock()), semanticRepository: new RecipeSemanticSearchRepository(_db, new RecipeApi.Services.SystemClock()), rolloutOptions: SearchOptions());

        var response = await service.SearchAsync(new RecipeSearchRequestDto { Query = "chicken" });

        Assert.Equal("fallback-lexical", response.ResultPath);
        Assert.Contains(response.Results.Append(response.TopPick).Where(result => result is not null), result => result!.Id == recipe.Id);
    }

    [PostgresFact]
    public async Task SearchAsync_UsesOnlyCurrentCompatibleVectors_AndBoundsSemanticRetrieval()
    {
        var relevantFrench = await SeedReadyDocumentAsync("Boeuf braisé", "[\"boeuf\"]", embedding: UnitVector(0), embeddingModel: "task4", embeddingVersion: "v1");
        var relevantEnglish = await SeedReadyDocumentAsync("Beef stew", "[\"beef\"]", embedding: UnitVector(0), embeddingModel: "task4", embeddingVersion: "v1");
        await SeedReadyDocumentAsync("Stale beef", "[\"beef\"]", embedding: UnitVector(0), embeddingModel: "task4", embeddingVersion: "v1", embeddingFingerprint: "stale");
        await SeedReadyDocumentAsync("Wrong model beef", "[\"beef\"]", embedding: UnitVector(0), embeddingModel: "other", embeddingVersion: "v1");
        await SeedReadyDocumentAsync("Pending beef", "[\"beef\"]", embedding: UnitVector(0), embeddingModel: "task4", embeddingVersion: "v1", embeddingStatus: "pending");

        var semantic = new RecipeSemanticSearchRepository(_db, new RecipeApi.Services.SystemClock());
        var semanticCandidates = await semantic.SearchAsync(UnitVector(0), new RecipeSearchFiltersDto(), SearchOptions(2).Semantic, null);
        var service = CreateService(new FixedEmbeddingProvider(UnitVector(0)), candidateLimit: 2);
        var response = await service.SearchAsync(new RecipeSearchRequestDto { Query = "beef", Limit = 10 });
        var ids = response.Results.Append(response.TopPick).Where(result => result is not null).Select(result => result!.Id).ToArray();

        Assert.Equal("hybrid", response.ResultPath);
        Assert.Equal(2, semanticCandidates.Count);
        Assert.All(semanticCandidates, candidate => Assert.Contains(candidate.RecipeId, new[] { relevantFrench.Id, relevantEnglish.Id }));
        Assert.Contains(relevantFrench.Id, ids);
        Assert.Contains(relevantEnglish.Id, ids);
    }

    [PostgresFact]
    public async Task SearchAsync_SemanticTimeoutOrProviderFailure_ReturnsLexicalResults_AndCallerCancellationPropagates()
    {
        var recipe = await SeedReadyDocumentAsync("Chicken soup", "[\"chicken\"]");
        var timeout = CreateService(new DelayedEmbeddingProvider());
        var started = System.Diagnostics.Stopwatch.StartNew();
        var fallback = await timeout.SearchAsync(new RecipeSearchRequestDto { Query = "chicken" });
        started.Stop();

        Assert.Equal("fallback-lexical", fallback.ResultPath);
        Assert.Contains(fallback.Results.Append(fallback.TopPick).Where(result => result is not null), result => result!.Id == recipe.Id);
        Assert.InRange(started.ElapsedMilliseconds, 250, 5500);

        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => timeout.SearchAsync(new RecipeSearchRequestDto { Query = "chicken" }, cancelled.Token));
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermQuery_RecallsSingularPluralIngredients()
    {
        var target = await SeedReadyDocumentAsync("Skillet Hash", "[\"1 large egg\", \"2 diced tomato\"]");
        var repository = new RecipeLexicalSearchRepository(_db, new SystemClock());

        var results = await repository.SearchAsync("eggs, tomatoes", new RecipeSearchFiltersDto(), 50);

        Assert.Contains(results, candidate => candidate.RecipeId == target.Id);
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermQuery_RecallsAccentFoldedFrenchIngredientsWithoutConnectorNoise()
    {
        var target = await SeedReadyDocumentAsync("Tarte verte", "[\"200g épinards frais\", \"fromage feta\"]");
        var connectorOnly = await SeedReadyDocumentAsync("Soupe et pain", "[\"carotte\", \"pain\"]");
        var repository = new RecipeLexicalSearchRepository(_db, new SystemClock());

        var results = await repository.SearchAsync("epinards et fromage", new RecipeSearchFiltersDto(), 50);

        Assert.Contains(results, candidate => candidate.RecipeId == target.Id);
        Assert.DoesNotContain(results, candidate => candidate.RecipeId == connectorOnly.Id);
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermQuery_PrioritizesMultiTermMatchesOverSingleTermOverflow()
    {
        for (var index = 0; index < 55; index++)
            await SeedReadyDocumentAsync($"Spinach {index:D2}", "[\"spinach\"]");

        var threeOfThree = await SeedReadyDocumentAsync(
            "Weeknight Bake",
            "[\"1 bunch fresh spinach\", \"200g crumbled feta cheese\", \"4 large pasture raised eggs\"]");
        var repository = new RecipeLexicalSearchRepository(_db, new SystemClock());

        var results = await repository.SearchAsync("spinach, feta, eggs", new RecipeSearchFiltersDto(), 50);

        Assert.Equal(50, results.Count);
        Assert.Equal(threeOfThree.Id, results[0].RecipeId);
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermTypedQuery_RanksHigherIngredientOverlapFirst_AndRetainsPartialMatches_InLexicalAndHybridPaths()
    {
        var oneMatch = await SeedReadyDocumentAsync("Spinach", "[\"spinach\", \"broth\"]", embedding: UnitVector(0));
        var twoMatch = await SeedReadyDocumentAsync("Spinach Feta", "[\"spinach\", \"feta\", \"cucumber\"]", embedding: UnitVector(0));
        var threeMatch = await SeedReadyDocumentAsync(
            "Weeknight Frittata",
            "[\"1 bunch fresh spinach\", \"200g crumbled feta cheese\", \"4 large pasture raised eggs\"]",
            embedding: UnitVector(0));

        foreach (var semanticEnabled in new[] { false, true })
        {
            var service = CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: semanticEnabled);
            var response = await service.SearchAsync(new RecipeSearchRequestDto { Query = "spinach, feta, eggs", Limit = 10 });

            Assert.Equal(semanticEnabled ? "hybrid" : "lexical-only", response.ResultPath);
            Assert.Equal([threeMatch.Id, twoMatch.Id, oneMatch.Id], OrderedResultIds(response));
        }
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermTypedQuery_PreservesStrongRecipeNameMatch()
    {
        var chickenSoup = await SeedReadyDocumentAsync(
            "Chicken Soup",
            "[\"chicken broth\", \"carrots\", \"noodles\"]",
            embedding: UnitVector(0));
        var incidental = await SeedReadyDocumentAsync(
            "Weeknight Bake",
            "[\"chicken breast\", \"cream of mushroom soup\"]",
            embedding: UnitVector(0));

        foreach (var semanticEnabled in new[] { false, true })
        {
            var service = CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: semanticEnabled);
            var response = await service.SearchAsync(new RecipeSearchRequestDto { Query = "chicken soup", Limit = 10 });

            Assert.NotNull(response.TopPick);
            Assert.Equal(chickenSoup.Id, response.TopPick!.Id);
            Assert.Equal([chickenSoup.Id, incidental.Id], OrderedResultIds(response));
        }
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermTypedQuery_NormalizesFrenchAndInflections_WithZeroExtraEmbeddingCalls()
    {
        var tarteVerte = await SeedReadyDocumentAsync("Tarte verte", "[\"200g épinards frais\", \"150g fromage feta\"]", embedding: UnitVector(0));
        var gratin = await SeedReadyDocumentAsync("Fromage Gratin", "[\"fromage feta\"]", embedding: UnitVector(0));
        var skillet = await SeedReadyDocumentAsync("Breakfast Skillet", "[\"1 large egg\", \"2 diced tomato\"]", embedding: UnitVector(0));
        var toast = await SeedReadyDocumentAsync("Eggs Toast", "[\"1 large egg\"]", embedding: UnitVector(0));

        var lexicalProvider = new CountingEmbeddingProvider(UnitVector(0));
        var lexicalService = CreateService(lexicalProvider, semanticEnabled: false);
        var frenchLexical = await lexicalService.SearchAsync(new RecipeSearchRequestDto { Query = "epinards et fromage", Limit = 10 });
        var englishLexical = await lexicalService.SearchAsync(new RecipeSearchRequestDto { Query = "eggs, tomatoes", Limit = 10 });

        Assert.Equal(0, lexicalProvider.CallCount);
        Assert.Equal([tarteVerte.Id, gratin.Id], OrderedResultIds(frenchLexical));
        Assert.Equal([skillet.Id, toast.Id], OrderedResultIds(englishLexical));

        var hybridProvider = new CountingEmbeddingProvider(UnitVector(0));
        var hybridService = CreateService(hybridProvider, semanticEnabled: true);
        var frenchHybrid = await hybridService.SearchAsync(new RecipeSearchRequestDto { Query = "epinards et fromage", Limit = 10 });
        Assert.Equal(1, hybridProvider.CallCount);
        var englishHybrid = await hybridService.SearchAsync(new RecipeSearchRequestDto { Query = "eggs, tomatoes", Limit = 10 });
        Assert.Equal(2, hybridProvider.CallCount);

        Assert.Equal(tarteVerte.Id, frenchHybrid.TopPick!.Id);
        Assert.True(Array.IndexOf(OrderedResultIds(frenchHybrid), tarteVerte.Id) < Array.IndexOf(OrderedResultIds(frenchHybrid), gratin.Id));
        Assert.Equal(skillet.Id, englishHybrid.TopPick!.Id);
        Assert.True(Array.IndexOf(OrderedResultIds(englishHybrid), skillet.Id) < Array.IndexOf(OrderedResultIds(englishHybrid), toast.Id));
    }

    [PostgresFact]
    public async Task SearchAsync_SingleTermConceptFilterDiscoveryAndSimilar_RemainUnchanged()
    {
        var olderMulti = await SeedReadyDocumentAsync(
            "Weeknight Frittata",
            "[\"spinach\", \"feta\", \"eggs\"]",
            embedding: UnitVector(0));
        olderMulti.IsVegetarian = true;
        olderMulti.CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-10);

        var newerSingle = await SeedReadyDocumentAsync(
            "Spinach Broth",
            "[\"spinach\", \"broth\"]",
            embedding: UnitVector(0));
        newerSingle.IsVegetarian = true;
        newerSingle.CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-1);
        await _db.SaveChangesAsync();

        var service = CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: true);

        var singleTerm = await CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Query = "spinach", Limit = 10 });
        Assert.Equal(newerSingle.Id, singleTerm.TopPick!.Id);

        var conceptOnly = await service.SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new RecipeSearchPreferencesDto { Concepts = ["spinach", "feta", "eggs"] },
            Limit = 10
        });
        Assert.Equal("semantic-only", conceptOnly.ResultPath);
        Assert.Equal(newerSingle.Id, conceptOnly.TopPick!.Id);

        var filterOnly = await service.SearchAsync(new RecipeSearchRequestDto
        {
            Filters = new RecipeSearchFiltersDto { VegetarianOnly = true },
            Limit = 10
        });
        Assert.Equal("browse", filterOnly.ResultPath);
        Assert.Equal(newerSingle.Id, filterOnly.TopPick!.Id);

        var discovery = await service.SearchAsync(new RecipeSearchRequestDto { Limit = 10 });
        Assert.Equal("discovery", discovery.SearchMode);
        Assert.Equal(newerSingle.Id, OrderedResultIds(discovery)[0]);

        var source = await SeedReadyDocumentAsync("Simple Greens", "[\"spinach\", \"broth\"]", embedding: UnitVector(0));
        var similar = await CreateSimilarService().SearchAsync(new RecipeSearchRequestDto
        {
            SimilarToRecipeId = source.Id,
            Limit = 10
        });
        Assert.Equal("similar", similar.SearchMode);
        Assert.Equal(newerSingle.Id, similar.TopPick!.Id);
    }

    [PostgresFact]
    public async Task SearchAsync_MultiTermTypedQuery_NonPersonalizationAndContinuationStability()
    {
        var threeMatch = await SeedReadyDocumentAsync(
            "Weeknight Frittata",
            "[\"1 bunch fresh spinach\", \"200g crumbled feta cheese\", \"4 large pasture raised eggs\"]",
            embedding: UnitVector(0));
        threeMatch.Rating = RecipeRating.Dislike;
        var twoMatch = await SeedReadyDocumentAsync("Spinach Feta", "[\"spinach\", \"feta\", \"cucumber\"]", embedding: UnitVector(0));
        twoMatch.Rating = RecipeRating.Love;
        var oneMatch = await SeedReadyDocumentAsync("Spinach", "[\"spinach\", \"banana\"]", embedding: UnitVector(0));
        oneMatch.Rating = RecipeRating.Love;
        await _db.SaveChangesAsync();

        var service = CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: true);
        var page1 = await service.SearchAsync(new RecipeSearchRequestDto { Query = "spinach, feta, eggs", Limit = 1 });

        Assert.Equal(threeMatch.Id, page1.TopPick!.Id);
        Assert.Equal([twoMatch.Id], page1.Results.Select(result => result.Id).ToArray());
        Assert.NotNull(page1.NextCursor);

        var page2 = await service.SearchAsync(new RecipeSearchRequestDto
        {
            Query = "spinach, feta, eggs",
            Limit = 1,
            ContinuationToken = page1.NextCursor
        });

        Assert.Null(page2.TopPick);
        Assert.Equal([oneMatch.Id], page2.Results.Select(result => result.Id).ToArray());
        Assert.Null(page2.NextCursor);
    }

    private RecipeSearchService CreateService(IEmbeddingProvider provider, int candidateLimit = 50, bool semanticEnabled = true)
    {
        var grocery = new GroceryRecomputeService(_db, new AisleMapper(), NullLogger<GroceryRecomputeService>.Instance, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager()), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.Create(_db));
        var schedule = new ScheduleService(_db, NullLogger<ScheduleService>.Instance, new Mock<IScheduleEventPublisher>().Object, grocery, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager()), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.Create(_db), new SupperProjectionInvalidation(_db,new SystemClock(),new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())));
        return new RecipeSearchService(new SystemClock(), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, new SystemClock(), new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationManager())), _db, schedule, provider, lexicalRepository: new RecipeLexicalSearchRepository(_db, new RecipeApi.Services.SystemClock()), semanticRepository: new RecipeSemanticSearchRepository(_db, new RecipeApi.Services.SystemClock()), rolloutOptions: SearchOptions(candidateLimit, semanticEnabled), continuationStore: new RecipeSearchContinuationStore(new SystemClock()));
    }

    private static RecipeSearchRolloutOptions SearchOptions(int candidateLimit = 50, bool semanticEnabled = true) => new()
    {
        Semantic = new RecipeSemanticSearchOptions { Enabled = semanticEnabled, CandidateLimit = candidateLimit, EmbeddingModel = "task4", EmbeddingVersion = "v1" }
    };

    private static Guid[] OrderedResultIds(RecipeSearchResponseDto response) =>
        (response.TopPick is null ? Array.Empty<RecipeSearchResultDto>() : [response.TopPick])
        .Concat(response.Results)
        .Select(result => result.Id)
        .ToArray();

    private async Task<Recipe> SeedReadyDocumentAsync(string name, string ingredients, bool ready = true, bool deleted = false, float[]? embedding = null, string embeddingModel = "task4", string? embeddingVersion = "v1", string? embeddingFingerprint = null, string embeddingStatus = "ready")
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = name,
            Ingredients = ingredients,
            IsReady = ready,
            IsDiscoverable = true,
            DeletedAt = deleted ? DateTimeOffset.UtcNow : null,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        _db.Recipes.Add(recipe);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = embeddingStatus,
            Embedding = embedding,
            EmbeddingModel = embeddingModel,
            EmbeddingVersion = embeddingVersion,
            SourceFingerprint = "current",
            EmbeddingFingerprint = embeddingFingerprint ?? "current",
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
            LastIndexedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();
        return recipe;
    }

    private static string ReadDatabaseFile(string filename)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !Directory.Exists(Path.Combine(root.FullName, "api", "database"))) root = root.Parent;
        return File.ReadAllText(Path.Combine(root?.FullName ?? throw new DirectoryNotFoundException("Repository root not found."), "api", "database", filename));
    }

    private sealed class FailingEmbeddingProvider : IEmbeddingProvider
    {
        public Task<float[]> GenerateAsync(string text, CancellationToken ct = default) => throw new InvalidOperationException("provider unavailable");
    }

    private sealed class FixedEmbeddingProvider(float[] embedding) : IEmbeddingProvider
    {
        public Task<float[]> GenerateAsync(string text, CancellationToken ct = default) => Task.FromResult(embedding);
    }

    private sealed class CountingEmbeddingProvider(float[] embedding) : IEmbeddingProvider
    {
        public int CallCount { get; private set; }
        public Task<float[]> GenerateAsync(string text, CancellationToken ct = default)
        {
            CallCount++;
            return Task.FromResult(embedding);
        }
    }

    private sealed class DelayedEmbeddingProvider : IEmbeddingProvider
    {
        public async Task<float[]> GenerateAsync(string text, CancellationToken ct = default)
        {
            await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            return [];
        }
    }

    private static float[] UnitVector(int dimension)
    {
        var vector = new float[1536];
        vector[dimension] = 1;
        return vector;
    }

    private sealed class PostgresFactAttribute : FactAttribute
    {
        public PostgresFactAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(ConnectionVariable)))
                Skip = $"Set {ConnectionVariable} to run isolated PostgreSQL lexical verification.";
        }
    }
}
