using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

[Collection("ElevatedActionsPin")]
public sealed class SupperDishesLifecycleAndReadersTests : IAsyncLifetime
{
    private const string ValidPin = "slice5-purge-pin";

    // Wednesday 2026-10-14 12:00 UTC
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-14T12:00:00Z");
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Friday = new(2026, 10, 16);
    private static readonly DateOnly Saturday = new(2026, 10, 17);

    private string? _initialPin;
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    public async Task InitializeAsync()
    {
        _initialPin = Environment.GetEnvironmentVariable("ELEVATED_ACTIONS_PIN");
        Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", ValidPin);
        _factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new FixedClock(FixedUtc),
            new() { ["Calendar:TimeZone"] = "UTC" });
        _client = _factory.CreateAuthenticatedClient();
    }

    public async Task DisposeAsync()
    {
        Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", _initialPin);
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private static Recipe BuildRecipe(
        string name,
        string[]? mealTypes = null,
        string? cuisine = "Italian",
        int servings = 4,
        params (string name, string amount, string? unit)[] lines)
    {
        return new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            MealTypes = mealTypes ?? ["Supper"],
            CuisineType = cuisine,
            Servings = servings,
            IsReady = true,
            IsDiscoverable = true,
            SupperSuitable = true,
            Ingredients = JsonSerializer.Serialize(lines.Select(l =>
                string.IsNullOrWhiteSpace(l.unit) ? $"{l.amount} {l.name}" : $"{l.amount} {l.unit} {l.name}")),
            StructuredContent = lines.Length > 0
                ? SupperServingsPostgresTests.BuildCanonicalContent(lines.Select(l => (l.name, (string?)l.amount, l.unit)), servings)
                : null,
        };
    }

    private static CalendarEvent BuildMultiDishEvent(
        DateOnly date,
        CalendarEventStatus status,
        params (Recipe recipe, string role, short position)[] dishes)
    {
        var id = Guid.NewGuid();
        var evt = new CalendarEvent
        {
            Id = id,
            Date = date,
            MealSlot = 0,
            Status = status,
        };
        foreach (var (recipe, role, position) in dishes)
        {
            evt.Dishes.Add(new SupperDish
            {
                OccurrenceId = id,
                RecipeId = recipe.Id,
                Role = role,
                Position = position,
            });
        }
        return evt;
    }

    [Fact]
    public async Task SoftDelete_SidePlannedOnDeploymentLocalToday_LateEveningUtcTomorrow_Returns409Conflict()
    {
        // 2026-10-17T02:30:00Z is Friday 2026-10-16 22:30 in America/Toronto (EDT = UTC-4),
        // while UTC date is already Saturday 2026-10-17.
        var lateEveningUtc = DateTimeOffset.Parse("2026-10-17T02:30:00Z");
        await using var torontoFactory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new FixedClock(lateEveningUtc),
            new() { ["Calendar:TimeZone"] = "America/Toronto" });
        using var torontoClient = torontoFactory.CreateAuthenticatedClient();

        var lasagna = BuildRecipe("Lasagna", ["Supper"]);
        var caesar = BuildRecipe("Caesar Salad", ["Sides"]);

        using (var scope = torontoFactory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(lasagna, caesar);
            db.CalendarEvents.Add(BuildMultiDishEvent(
                Friday, // 2026-10-16 = deployment-local today, even though UTC is 2026-10-17
                CalendarEventStatus.Planned,
                (lasagna, "main", 0),
                (caesar, "side", 1)));
            await db.SaveChangesAsync();
        }

        var response = await torontoClient.DeleteAsync($"/api/recipes/{caesar.Id}");

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal("RECIPE_ASSIGNED_TO_PLANNER", doc.RootElement.GetProperty("errorCode").GetString());
        var assignedDays = doc.RootElement.GetProperty("assignedDays").EnumerateArray().Select(x => x.GetString()).ToList();
        Assert.Contains("2026-10-16", assignedDays);

        using (var scope = torontoFactory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var stored = await db.Recipes.IgnoreQueryFilters().SingleAsync(r => r.Id == caesar.Id);
            Assert.Null(stored.DeletedAt);
        }
    }

    [Fact]
    public async Task Purge_CaesarSaladSideOnSaturdayAndSoleDishOnMonday_KeepsSaturdayRecomputesGroceriesAndRemovesMonday()
    {
        var lasagna = BuildRecipe("Lasagna", ["Supper"], lines: ("pasta sheets", "500", "g"));
        var caesar = BuildRecipe("Caesar Salad", ["Sides"], lines: ("romaine lettuce", "2", "heads"));

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(lasagna, caesar);
            db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = Monday, CreatedAt = FixedUtc });
            db.CalendarEvents.Add(BuildMultiDishEvent(
                Saturday,
                CalendarEventStatus.Planned,
                (lasagna, "main", 0),
                (caesar, "side", 1)));
            db.CalendarEvents.Add(BuildMultiDishEvent(
                Monday,
                CalendarEventStatus.Planned,
                (caesar, "side", 0)));
            await db.SaveChangesAsync();

            var groceries = scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
            await groceries.RecomputeForWeekAsync(Monday, CancellationToken.None);

            var planBefore = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Monday);
            Assert.Contains("romaine lettuce", planBefore.GroceryItems, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("pasta sheets", planBefore.GroceryItems, StringComparison.OrdinalIgnoreCase);

            var trackedCaesar = await db.Recipes.SingleAsync(r => r.Id == caesar.Id);
            trackedCaesar.DeletedAt = FixedUtc.AddDays(-1);
            await db.SaveChangesAsync();
        }

        using var req = new HttpRequestMessage(HttpMethod.Delete, $"/api/recipes/{caesar.Id}/purge");
        req.Headers.Add("X-Elevated-Pin", ValidPin);
        var response = await _client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Null(await db.Recipes.IgnoreQueryFilters().SingleOrDefaultAsync(r => r.Id == caesar.Id));

            // Monday's supper (where Caesar Salad was sole dish) is removed
            Assert.Null(await db.CalendarEvents.SingleOrDefaultAsync(e => e.Date == Monday));

            // Saturday's supper is kept with only Lasagna as headline
            var sat = await db.CalendarEvents.Include(e => e.Dishes).SingleOrDefaultAsync(e => e.Date == Saturday);
            Assert.NotNull(sat);
            Assert.Single(sat.Dishes);
            Assert.Equal(lasagna.Id, sat.Dishes[0].RecipeId);
            Assert.Equal(0, sat.Dishes[0].Position);
            Assert.Equal(lasagna.Id, sat.HeadlineRecipeId());

            // Saturday's week groceries no longer contain Caesar Salad's ingredients, but still have Lasagna's
            var planAfter = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Monday);
            Assert.DoesNotContain("romaine lettuce", planAfter.GroceryItems, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("pasta sheets", planAfter.GroceryItems, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public async Task Purge_HeadlineDishWithRemainingDishes_PromotesRemainingMainToHeadline()
    {
        var lasagna = BuildRecipe("Lasagna", ["Supper"]);
        var caesar = BuildRecipe("Caesar Salad", ["Sides"]);
        var roast = BuildRecipe("Roast Chicken", ["Supper"]);
        lasagna.DeletedAt = FixedUtc.AddDays(-1);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(lasagna, caesar, roast);
            db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = Monday, CreatedAt = FixedUtc });
            db.CalendarEvents.Add(BuildMultiDishEvent(
                Saturday,
                CalendarEventStatus.Planned,
                (lasagna, "main", 0),
                (caesar, "side", 1),
                (roast, "main", 2)));
            await db.SaveChangesAsync();
        }

        using var req = new HttpRequestMessage(HttpMethod.Delete, $"/api/recipes/{lasagna.Id}/purge");
        req.Headers.Add("X-Elevated-Pin", ValidPin);
        var response = await _client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var sat = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Saturday);
            Assert.Equal(2, sat.Dishes.Count);
            var headline = sat.Dishes.Single(d => d.Position == 0);
            Assert.Equal(roast.Id, headline.RecipeId);
            Assert.Equal(roast.Id, sat.HeadlineRecipeId());
            Assert.Contains(sat.Dishes, d => d.RecipeId == caesar.Id && d.Position == 1);
        }
    }

    [Fact]
    public async Task CloseVoting_TreatsAnyPlannedDishAsSelected_WhilePreservingAllDishes()
    {
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Alex" };
        var lasagna = BuildRecipe("Lasagna", ["Supper"]);
        var caesar = BuildRecipe("Caesar Salad", ["Sides"]);
        var curry = BuildRecipe("Curry", ["Supper"]);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var schedule = scope.ServiceProvider.GetRequiredService<ScheduleService>();

        db.FamilyMembers.Add(member);
        db.Recipes.AddRange(lasagna, caesar, curry);
        db.CalendarEvents.Add(BuildMultiDishEvent(
            Saturday,
            CalendarEventStatus.Planned,
            (lasagna, "main", 0),
            (caesar, "side", 1)));
        await db.SaveChangesAsync();

        await scope.ServiceProvider.GetRequiredService<ScheduleVotingService>().OpenVotingAsync(0, referenceWeekStartDate: Monday);

        db.RecipeVotes.AddRange(
            new RecipeVote { RecipeId = lasagna.Id, FamilyMemberId = member.Id, Vote = VoteType.Like },
            new RecipeVote { RecipeId = caesar.Id, FamilyMemberId = member.Id, Vote = VoteType.Like },
            new RecipeVote { RecipeId = curry.Id, FamilyMemberId = member.Id, Vote = VoteType.Like });
        await db.SaveChangesAsync();

        await scope.ServiceProvider.GetRequiredService<ScheduleVotingService>().LockScheduleAsync(0, referenceWeekStartDate: Monday);

        var interests = await db.WeeklyHouseholdInterests
            .Where(x => x.WeekStartDate == Monday)
            .ToDictionaryAsync(x => x.RecipeId);

        Assert.True(interests[lasagna.Id].Selected);
        Assert.True(interests[caesar.Id].Selected);
        Assert.False(interests[curry.Id].Selected);

        var sat = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Saturday);
        Assert.Equal(CalendarEventStatus.Locked, sat.Status);
        Assert.Equal(1, sat.VoteCount);
        Assert.Equal(2, sat.Dishes.Count);
        Assert.Contains(sat.Dishes, d => d.RecipeId == lasagna.Id && d.Position == 0);
        Assert.Contains(sat.Dishes, d => d.RecipeId == caesar.Id && d.Position == 1);
    }

    [Fact]
    public async Task SmartDefaults_Discovery_VotingSession_And_FillTheGap_ExcludePlannedSide()
    {
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Alex" };
        var lasagna = BuildRecipe("Lasagna", ["Supper"]);
        var caesar = BuildRecipe("Caesar Salad", ["Supper"]); // supper-suitable so it would otherwise appear in voting/discovery
        var curry = BuildRecipe("Curry", ["Supper"]);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var discovery = scope.ServiceProvider.GetRequiredService<DiscoveryService>();
        var schedule = scope.ServiceProvider.GetRequiredService<ScheduleService>();

        var members = await db.FamilyMembers.ToListAsync();
        if (members.Count == 0)
        {
            db.FamilyMembers.Add(member);
            members.Add(member);
        }
        else
        {
            member = members[0];
        }
        db.Recipes.AddRange(lasagna, caesar, curry);
        db.CalendarEvents.Add(BuildMultiDishEvent(
            Saturday,
            CalendarEventStatus.Planned,
            (lasagna, "main", 0),
            (caesar, "side", 1)));
        db.DiscoveryRecipes.AddRange(
            new DiscoveryRecipe { Id = lasagna.Id, Name = lasagna.Name, MealTypes = lasagna.MealTypes, SupperSuitable = true, Ingredients = "[]" },
            new DiscoveryRecipe { Id = caesar.Id, Name = caesar.Name, MealTypes = caesar.MealTypes, SupperSuitable = true, Ingredients = "[]" },
            new DiscoveryRecipe { Id = curry.Id, Name = curry.Name, MealTypes = curry.MealTypes, SupperSuitable = true, Ingredients = "[]" });
        db.RecipeMatches.AddRange(
            new RecipeMatch { RecipeId = caesar.Id, LikeCount = 3 },
            new RecipeMatch { RecipeId = curry.Id, LikeCount = 2 });
        foreach (var m in members)
        {
            db.RecipeVotes.AddRange(
                new RecipeVote { RecipeId = caesar.Id, FamilyMemberId = m.Id, Vote = VoteType.Like },
                new RecipeVote { RecipeId = curry.Id, FamilyMemberId = m.Id, Vote = VoteType.Like });
        }
        await db.SaveChangesAsync();

        // 1. SmartDefaultsReader excludes Caesar Salad (planned as side), includes Curry
        var smartDefaults = await schedule.GetSmartDefaultsAsync(0, Monday);
        Assert.DoesNotContain(smartDefaults.PreSelectedRecipes, r => r.RecipeId == caesar.Id);
        Assert.Contains(smartDefaults.PreSelectedRecipes, r => r.RecipeId == curry.Id);

        // 2. FillTheGapAsync excludes Caesar Salad (planned as side), includes Curry
        var fillTheGap = await schedule.FillTheGapAsync(0, Monday);
        Assert.DoesNotContain(fillTheGap, r => r.Id == caesar.Id);
        Assert.Contains(fillTheGap, r => r.Id == curry.Id);

        // Remove votes so DiscoveryService and VotingSession evaluate unvoted eligible recipes
        db.RecipeVotes.RemoveRange(db.RecipeVotes);
        await db.SaveChangesAsync();

        // 3. DiscoveryService excludes Caesar Salad (planned as side), includes Curry
        var queue = await discovery.GetRecipesForDiscoveryAsync(member.Id);
        Assert.DoesNotContain(queue, r => r.Id == caesar.Id);
        Assert.Contains(queue, r => r.Id == curry.Id);

        // 4. VotingSession: once member votes on Curry (the only unplanned eligible recipe),
        // member is no longer pending even without voting on Caesar Salad (planned as side).
        await scope.ServiceProvider.GetRequiredService<ScheduleVotingService>().OpenVotingAsync(0, referenceWeekStartDate: Monday);
        db.RecipeVotes.Add(new RecipeVote { RecipeId = curry.Id, FamilyMemberId = member.Id, Vote = VoteType.Like });
        await db.SaveChangesAsync();

        var votingSession = _factory.Services.GetRequiredService<VotingSession>();
        var snapshot = await votingSession.ReadAsync(CancellationToken.None);
        Assert.DoesNotContain(member.Id, snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public async Task RecipeSearchService_And_FilterMaterializer_TreatNonHeadlineDishAsPlannedAndCooked()
    {
        var lasagna = BuildRecipe("Lasagna", ["Supper"], cuisine: "Italian");
        var caesar = BuildRecipe("Caesar Salad", ["Sides"], cuisine: "American");
        var curry = BuildRecipe("Curry", ["Supper"], cuisine: "Indian");

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var search = scope.ServiceProvider.GetRequiredService<RecipeSearchService>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();

        db.Recipes.AddRange(lasagna, caesar, curry);
        // Past cooked supper where Caesar Salad was a side
        db.CalendarEvents.Add(BuildMultiDishEvent(
            new DateOnly(2026, 8, 1),
            CalendarEventStatus.Cooked,
            (lasagna, "main", 0),
            (caesar, "side", 1)));
        // Future planned supper where Caesar Salad is a side
        db.CalendarEvents.Add(BuildMultiDishEvent(
            Saturday,
            CalendarEventStatus.Planned,
            (lasagna, "main", 0),
            (caesar, "side", 1)));
        await db.SaveChangesAsync();

        // 1. RecipeSearchFilterMaterializer records cooked evidence for Caesar Salad (side)
        await new RecipeSearchFilterMaterializer(db, clock).MaterializeAsync(CancellationToken.None);
        var caesarFact = await db.RecipeSearchAffinityFacts.AsNoTracking().SingleOrDefaultAsync(f => f.RecipeId == caesar.Id);
        Assert.NotNull(caesarFact);
        Assert.True(caesarFact.Affinity >= 1);
        Assert.Equal(new DateOnly(2026, 8, 1), caesarFact.LastCookedOn);

        // Give Caesar Salad higher affinity than Curry, both old enough for rediscovery,
        // and verify RecipeSearchService blocks Caesar Salad because it is planned as a side on Saturday.
        var trackedCaesarFact = await db.RecipeSearchAffinityFacts.SingleAsync(f => f.RecipeId == caesar.Id);
        trackedCaesarFact.Affinity = 10;
        var trackedCurryFact = await db.RecipeSearchAffinityFacts.SingleAsync(f => f.RecipeId == curry.Id);
        trackedCurryFact.Affinity = 5;
        trackedCurryFact.LastCookedOn = new DateOnly(2026, 8, 2);
        trackedCurryFact.GeneratedAt = FixedUtc;
        await db.SaveChangesAsync();

        var browse = await search.SearchAsync(new RecipeSearchRequestDto
        {
            Query = "",
            WeekOffset = 0,
            Limit = 10,
        }, CancellationToken.None);

        var orderedIds = (browse.TopPick is not null ? new[] { browse.TopPick.Id } : Array.Empty<Guid>())
            .Concat(browse.Results.Select(i => i.Id))
            .ToList();
        var curryIdx = orderedIds.IndexOf(curry.Id);
        var caesarIdx = orderedIds.IndexOf(caesar.Id);
        Assert.True(curryIdx >= 0 && caesarIdx >= 0);
        Assert.True(curryIdx < caesarIdx, $"Expected unplanned Curry (idx {curryIdx}) to rank ahead of planned-side Caesar Salad (idx {caesarIdx}).");
    }

    [Fact]
    public async Task SupperProjectionInvalidation_And_RecomputeForFood_FindWeeksWithNonHeadlineDish()
    {
        var onionFoodId = BoundedVocabularyInput.Onion;
        var lasagna = BuildRecipe("Lasagna", ["Supper"], lines: ("pasta sheets", "500", "g"));
        var caesar = BuildRecipe("Caesar Salad", ["Sides"], lines: ("onion", "100", "g"));
        var revision = "source-" + caesar.Id.ToString("N");
        var onionLine = new RecipeIngredientLineDto
        {
            Id = Guid.NewGuid(),
            Description = "onion",
            AmountText = "100",
            Amount = QuantityMath.Parse("100"),
            Unit = new("g", null),
            Scaling = "proportional",
            Package = null,
            Shopping = new("onion", null, null),
            Provenance = new("source", revision, []),
        };
        caesar.RawMetadata = JsonSerializer.Serialize(new
        {
            recipeIngredient = new[] { StructuredRecipeContentStore.Render(onionLine) },
            supply = new[] { new { name = "onion", requiredQuantity = new { value = 100.0, unitText = "g" } } }
        });

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var vocabulary = scope.ServiceProvider.GetRequiredService<FoodVocabularyStore>();
        await vocabulary.PublishReviewedAsync(
            BoundedVocabularyInput.Bytes(),
            null,
            Guid.NewGuid(),
            BoundedVocabularyInput.ReviewIdentity);
        var authority = await vocabulary.CaptureAuthorityAsync(null);
        var caesarContent = new StructuredRecipeContent(2, "content-" + caesar.Id.ToString("N"), revision, 4, [onionLine], []);
        var mapped = FoodMappingQualification.Prepare(new(caesar.Id, caesarContent, caesar.RawMetadata), authority, Guid.NewGuid());
        caesar.StructuredContent = JsonSerializer.Serialize(mapped.Export.Content, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        caesar.FoodMappingEvidence = mapped.Evidence;
        Assert.Equal(onionFoodId, mapped.Export.Content.IngredientLines[0].Shopping.FoodId);

        var invalidation = scope.ServiceProvider.GetRequiredService<SupperProjectionInvalidation>();
        var groceries = scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();

        db.Recipes.AddRange(lasagna, caesar);
        db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = Monday, CreatedAt = FixedUtc });
        db.CalendarEvents.Add(BuildMultiDishEvent(
            Saturday,
            CalendarEventStatus.Planned,
            (lasagna, "main", 0),
            (caesar, "side", 1)));
        await db.SaveChangesAsync();

        // 1. SupperProjectionInvalidation finds Saturday's week for non-headline Caesar Salad
        var affected = await invalidation.AffectedWeeksAsync(caesar.Id);
        Assert.Equal([Monday], affected);

        var enlisted = await invalidation.EnlistRecipeAsync(caesar.Id, CancellationToken.None);
        Assert.Equal([Monday], enlisted);

        // 2. GroceryRecomputeService.RecomputeForFoodAsync finds Saturday's week via Caesar Salad's onionFoodId
        var planBefore = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Monday);
        Assert.True(string.IsNullOrWhiteSpace(planBefore.GroceryItems) || planBefore.GroceryItems == "[]");

        await groceries.RecomputeForFoodAsync(onionFoodId, CancellationToken.None);

        var planAfter = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Monday);
        Assert.Contains("onion", planAfter.GroceryItems, StringComparison.OrdinalIgnoreCase);
    }
}
