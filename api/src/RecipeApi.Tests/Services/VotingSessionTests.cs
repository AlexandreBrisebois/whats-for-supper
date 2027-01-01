using Microsoft.EntityFrameworkCore;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class VotingSessionTests : IAsyncLifetime, IDisposable
{
    private TestWebApplicationFactory _app = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private ScheduleReadService _scheduleRead = null!;
    private ScheduleLifecycleService _scheduleLifecycle = null!;
    private ScheduleAssignmentService _assignment = null!;
    private ScheduleVotingService _voting = null!;
    private VotingSession _session = null!;
    private readonly DateOnly _monday = new(2026, 10, 19);
    private bool _disposed;

    public async Task InitializeAsync()
    {
        _app = await TestWebApplicationFactory.CreateAsync(new Integration.DeploymentCalendarIntegrationTests.CalendarClock());
        _scope = _app.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _scheduleRead = _scope.ServiceProvider.GetRequiredService<ScheduleReadService>();
        _scheduleLifecycle = _scope.ServiceProvider.GetRequiredService<ScheduleLifecycleService>();
        _assignment = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        _voting = _scope.ServiceProvider.GetRequiredService<ScheduleVotingService>();
        _session = _app.Services.GetRequiredService<VotingSession>();
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _scope?.Dispose();
        if (_app is not null) await _app.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _scope?.Dispose();
            _db?.Dispose();
            _session?.Dispose();
        }
    }

    private async Task<Recipe[]> SeedAsync(int otherPlans = 6, int candidates = 1)
    {
        for (var i = 0; i < otherPlans; i++)
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday.AddDays(i),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "eating_out"
            });
        var recipes = Enumerable.Range(0, candidates).Select(i => new Recipe
        { Id = Guid.NewGuid(), Name = $"Candidate {i}", LastCookedDate = DateTimeOffset.Parse("2026-10-01T00:00:00Z").AddDays(i) }).ToArray();
        _db.Recipes.AddRange(recipes);
        foreach (var recipe in recipes)
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _app.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        await _db.SaveChangesAsync();
        return recipes;
    }

    [Fact]
    public async Task EarlyVotesRemainUnownedAndReadDoesNotInitializeDurableState()
    {
        await SeedAsync();
        var result = await _session.ReadAsync();
        Assert.Equal("unowned", result.Phase);
        Assert.Null(result.RequiredSlots);
        Assert.Null(result.SmartDefaults);
        Assert.Null(result.RoundId);
        Assert.Empty(_db.VotingRoundStates);
        Assert.Empty(_db.WeeklyPlans);
        Assert.Single(_db.RecipeVotes);
    }

    private async Task AddMembersUpToAsync(int familySize)
    {
        for (var i = await _db.FamilyMembers.CountAsync(); i < familySize; i++)
            _db.FamilyMembers.Add(new FamilyMember { Id = Guid.NewGuid(), Name = $"Relative {i}" });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task UnownedSessionReportsTheRequiredLikeCount()
    {
        await AddMembersUpToAsync(4);
        var result = await _session.ReadAsync();
        Assert.Equal("unowned", result.Phase);
        Assert.Equal(3, result.ConsensusThreshold);
    }

    [Fact]
    public async Task OwnedSessionFollowsFamilySizeChanges()
    {
        await AddMembersUpToAsync(4);
        await SeedAsync();
        await _voting.OpenVotingAsync(1);
        var four = await _session.ReadAsync();
        Assert.Equal(3, four.ConsensusThreshold);
        await AddMembersUpToAsync(5);
        Assert.Equal(3, (await _session.ReadAsync()).ConsensusThreshold);
        await AddMembersUpToAsync(6);
        Assert.Equal(4, (await _session.ReadAsync()).ConsensusThreshold);
    }

    [Fact]
    public async Task WithdrawalIsLatchedButRestartRecalculatesInsufficientCoverage()
    {
        await SeedAsync();
        await _voting.OpenVotingAsync(1);
        var first = await _session.ReadAsync();
        Assert.Equal("converged", first.Phase);
        _db.RecipeVotes.RemoveRange(_db.RecipeVotes);
        await _db.SaveChangesAsync();
        var withdrawn = await _session.ReadAsync();
        Assert.Equal("converged", withdrawn.Phase);
        Assert.Equal(0, withdrawn.CoveredSlots);
        Assert.Empty(withdrawn.SmartDefaults!.PreSelectedRecipes);
        using var restarted = new VotingSession(_app.Services.GetRequiredService<IServiceScopeFactory>(), NullLogger<VotingSession>.Instance);
        var recovered = await restarted.ReadAsync();
        Assert.Equal("collecting", recovered.Phase);
        Assert.NotEqual(first.IncarnationId, recovered.IncarnationId);
        Assert.Equal(first.RoundId, recovered.RoundId);
    }

    [Fact]
    public async Task RestartWithCoverageAndRepeatedOpenRemainConverged()
    {
        await SeedAsync();
        await _voting.OpenVotingAsync(1);
        var first = await _session.ReadAsync();
        await _voting.OpenVotingAsync(1);
        var repeated = await _session.ReadAsync();
        Assert.Equal(first.RoundId, repeated.RoundId);
        Assert.True(repeated.Revision > first.Revision);
        using var restarted = new VotingSession(_app.Services.GetRequiredService<IServiceScopeFactory>(), NullLogger<VotingSession>.Instance);
        Assert.Equal("converged", (await restarted.ReadAsync()).Phase);
    }

    [Fact]
    public async Task ZeroCapacityConvergesWithoutAssignmentsAndNextRoundRevisionsRemainMonotonic()
    {
        await SeedAsync(7, 0);
        await _voting.OpenVotingAsync(1);
        var first = await _session.ReadAsync();
        Assert.Equal("converged", first.Phase);
        Assert.Equal(0, first.RequiredSlots);
        await _voting.LockScheduleAsync(1, votingRoundId: first.RoundId);
        var closed = await _session.ReadAsync();
        Assert.Equal("unowned", closed.Phase);
        Assert.NotEqual(first.RoundId, closed.RoundId);
        Assert.True(closed.Revision > first.Revision);
        await _assignment.RemoveRecipeAsync(_monday);
        await _voting.OpenVotingAsync(1);
        var reopened = await _session.ReadAsync();
        Assert.Equal("collecting", reopened.Phase);
        Assert.Equal(1, reopened.RequiredSlots);
        Assert.True(reopened.Revision > closed.Revision);
        Assert.Equal(first.IncarnationId, reopened.IncarnationId);
    }

    [Fact]
    public async Task FailedScopedReadCannotFabricateProgressOrAdvanceRevision()
    {
        var scopes = new FallibleScopes(_app.Services.GetRequiredService<IServiceScopeFactory>());
        using var session = new VotingSession(scopes, NullLogger<VotingSession>.Instance);
        var first = await session.ReadAsync();
        scopes.Fail = true;
        await Assert.ThrowsAsync<IOException>(() => session.ReadAsync());
        Assert.Null(await session.RefreshAfterMutationAsync());
        scopes.Fail = false;
        var recovered = await session.ReadAsync();
        Assert.Equal(first.Revision + 1, recovered.Revision);
        Assert.Equal("unowned", recovered.Phase);
        Assert.Null(recovered.CoveredSlots);
    }

    private sealed class FallibleScopes(IServiceScopeFactory inner) : IServiceScopeFactory
    {
        public bool Fail { get; set; }
        public IServiceScope CreateScope() => Fail ? throw new IOException("Unavailable test scope") : inner.CreateScope();
    }

    [Fact]
    public async Task CanceledReadDoesNotAdvanceProjectionRevision()
    {
        var first = await _session.ReadAsync();
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _session.ReadAsync(cancellation.Token));
        Assert.Equal(first.Revision + 1, (await _session.ReadAsync()).Revision);
    }

    [Fact]
    public async Task LateUnanimousVoteReordersSuggestionsAndKeepsConvergence()
    {
        var recipes = await SeedAsync(6, 2);
        var members = Enumerable.Range(0, 2).Select(i => new FamilyMember { Id = Guid.NewGuid(), Name = $"Other {i}" }).ToArray();
        _db.FamilyMembers.AddRange(members);
        foreach (var recipe in recipes)
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = members[0].Id, Vote = VoteType.Like });
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(1);
        var first = await _session.ReadAsync();
        Assert.Equal(recipes[1].Id, Assert.Single(first.SmartDefaults!.PreSelectedRecipes).RecipeId);
        await _scope.ServiceProvider.GetRequiredService<DiscoveryService>().SubmitVoteAsync(recipes[0].Id, members[1].Id, VoteType.Like);
        var late = await _session.ReadAsync();
        Assert.Equal("converged", late.Phase);
        Assert.Equal(2, late.CandidateCount);
        Assert.Equal(recipes[0].Id, Assert.Single(late.SmartDefaults!.PreSelectedRecipes).RecipeId);
        Assert.Equal(6, _db.CalendarEvents.Count());
        Assert.Empty(_db.WeeklyHouseholdInterests);
    }

    [Fact]
    public async Task TiedNeverCookedConsensusProjectsIdenticalPlacementAcrossReads()
    {
        for (var i = 0; i < 4; i++)
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday.AddDays(i),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "eating_out"
            });
        var recipes = Enumerable.Range(1, 5).Reverse().Select(i => new Recipe
        { Id = new Guid(i, 0, 0, new byte[8]), Name = $"Tied {i}", LastCookedDate = null }).ToArray();
        foreach (var recipe in recipes)
        {
            _db.Recipes.Add(recipe);
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _app.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
            await _db.SaveChangesAsync();
        }
        await _voting.OpenVotingAsync(1);

        var first = await _session.ReadAsync();
        var second = await _session.ReadAsync();

        var expected = recipes.Select(r => r.Id).OrderBy(id => id).Take(3).ToArray();
        Assert.Equal(expected, first.SmartDefaults!.PreSelectedRecipes.Select(x => x.RecipeId));
        Assert.Equal(first.SmartDefaults.PreSelectedRecipes.Select(x => (x.RecipeId, x.DayIndex)),
            second.SmartDefaults!.PreSelectedRecipes.Select(x => (x.RecipeId, x.DayIndex)));
    }

    [Fact]
    public async Task LateVoteCreatesAdditionalCandidateWithoutSavingOrClosing()
    {
        var recipes = await SeedAsync(6, 2);
        _db.RecipeVotes.Remove(_db.RecipeVotes.Single(v => v.RecipeId == recipes[1].Id));
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(1);
        var first = await _session.ReadAsync();
        Assert.Equal("converged", first.Phase);
        Assert.Equal(1, first.CandidateCount);
        await _scope.ServiceProvider.GetRequiredService<DiscoveryService>()
            .SubmitVoteAsync(recipes[1].Id, _app.DefaultFamilyMemberId, VoteType.Like);
        var late = await _session.ReadAsync();
        Assert.Equal("converged", late.Phase);
        Assert.Equal(2, late.CandidateCount);
        Assert.Single(late.SmartDefaults!.PreSelectedRecipes);
        Assert.Equal(6, _db.CalendarEvents.Count());
        Assert.Empty(_db.WeeklyHouseholdInterests);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, Assert.Single(_db.WeeklyPlans).Status);
    }

    [Fact]
    public async Task FailedVoteRequestCannotEstablishConfirmedCoverage()
    {
        var recipes = await SeedAsync();
        _db.RecipeVotes.RemoveRange(_db.RecipeVotes);
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(1);
        using var client = _app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", _app.DefaultFamilyMemberId.ToString());
        using var body = new StringContent("{\"vote\":\"invalid\"}", Encoding.UTF8, "application/json");
        using var response = await client.PostAsync($"/api/discovery/{recipes[0].Id}/vote", body);
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("collecting", (await _session.ReadAsync()).Phase);
        Assert.Empty(_db.RecipeVotes);
    }

    [Fact]
    public async Task UnrelatedWeekPublicationDoesNotNotifyTheOwnedSession()
    {
        await SeedAsync();
        await _voting.OpenVotingAsync(1);
        var manager = _app.Services.GetRequiredService<SseConnectionManager>();
        using var body = new MemoryStream();
        var context = new DefaultHttpContext();
        context.Response.Body = body;
        var connection = manager.AddConnection(context.Response);
        try
        {
            await _scope.ServiceProvider.GetRequiredService<IScheduleEventPublisher>()
                .PublishWeekUpdatedAsync(await _scheduleRead.GetScheduleAsync(0));
            Assert.DoesNotContain("voting_session_updated", Encoding.UTF8.GetString(body.ToArray()));
        }
        finally { manager.RemoveConnection(connection); }
    }

    [Theory]
    [InlineData("remove")]
    [InlineData("other")]
    [InlineData("close")]
    [InlineData("family")]
    [InlineData("delete-member")]
    [InlineData("recipe")]
    public async Task RelevantCommittedMutationPublishesRefreshedSession(string mutation)
    {
        await SeedAsync();
        await _voting.OpenVotingAsync(1);
        var before = await _session.ReadAsync();
        var manager = _app.Services.GetRequiredService<SseConnectionManager>();
        using var body = new MemoryStream();
        var context = new DefaultHttpContext();
        context.Response.Body = body;
        var connection = manager.AddConnection(context.Response);
        try
        {
            switch (mutation)
            {
                case "remove": await _assignment.RemoveRecipeAsync(_monday); break;
                case "other":
                    await _scheduleLifecycle.ValidateDayAsync(_monday.AddDays(6).ToString("yyyy-MM-dd"),
                    new ValidationDto(3, NonCooking: new NonCookingPlanDto("eating_out", null))); break;
                case "close": await _voting.LockScheduleAsync(1, votingRoundId: before.RoundId); break;
                case "delete-member": await _scope.ServiceProvider.GetRequiredService<FamilyService>().DeleteFamilyMember(_app.DefaultFamilyMemberId); break;
                case "family": await _scope.ServiceProvider.GetRequiredService<FamilyService>().CreateFamilyMember("New member"); break;
                case "recipe": await _scope.ServiceProvider.GetRequiredService<IScheduleEventPublisher>().PublishAllSuggestionsInvalidatedAsync(); break;
            }
            var frame = Encoding.UTF8.GetString(body.ToArray()).Split("\n\n", StringSplitOptions.RemoveEmptyEntries)
                .LastOrDefault(f => f.StartsWith("event: voting_session_updated\n", StringComparison.Ordinal));
            Assert.NotNull(frame);
            using var json = JsonDocument.Parse(frame.Split('\n').Single(l => l.StartsWith("data: ", StringComparison.Ordinal))[6..]);
            var projection = json.RootElement.GetProperty("session");
            Assert.True(projection.GetProperty("revision").GetInt64() > before.Revision);
            Assert.Equal(mutation == "close" ? "unowned" : "converged", projection.GetProperty("phase").GetString());
            Assert.Equal(mutation == "close" ? JsonValueKind.Null : JsonValueKind.Number, projection.GetProperty("requiredSlots").ValueKind);
        }
        finally { manager.RemoveConnection(connection); }
    }

    [Fact]
    public async Task CollectingSession_IncludesMembersWithUnvotedSupperRecipes_AndExcludesNonSupperAndExhaustedMembers()
    {
        var alexId = _app.DefaultFamilyMemberId;
        var maya = new FamilyMember { Id = Guid.NewGuid(), Name = "Maya" };
        var currentWeekMonday = new DateOnly(2026, 10, 12);

        var supperRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Supper Roast",
            MealTypes = ["Supper"],
            SupperSuitable = true,
            IsDiscoverable = true,
            IsReady = true,
        };
        var lunchOnlyRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Lunch Wrap",
            MealTypes = ["Lunch"],
            SupperSuitable = false,
            IsDiscoverable = true,
            IsReady = true,
        };
        var alreadyPlannedRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Planned Salad",
            MealTypes = ["Supper"],
            SupperSuitable = true,
            IsDiscoverable = true,
            IsReady = true,
        };

        _db.FamilyMembers.Add(maya);
        _db.Recipes.AddRange(supperRecipe, lunchOnlyRecipe, alreadyPlannedRecipe);
        _db.AddDiscoverable(
            new DiscoveryRecipe { Id = supperRecipe.Id, MealTypes = ["Supper"], SupperSuitable = true },
            new DiscoveryRecipe { Id = lunchOnlyRecipe.Id, MealTypes = ["Lunch"], SupperSuitable = false },
            new DiscoveryRecipe { Id = alreadyPlannedRecipe.Id, MealTypes = ["Supper"], SupperSuitable = true });
        var plannedEventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = plannedEventId,
            Date = currentWeekMonday,
            Status = CalendarEventStatus.Planned,
            Dishes = [new SupperDish { OccurrenceId = plannedEventId, RecipeId = alreadyPlannedRecipe.Id, Role = "main", Position = 0 }],
        });

        _db.RecipeVotes.Add(
            new RecipeVote { RecipeId = supperRecipe.Id, FamilyMemberId = alexId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        using var client = _app.CreateClient();
        using (var unownedResp = await client.GetAsync("/api/discovery/session"))
        {
            unownedResp.EnsureSuccessStatusCode();
            using var unownedDoc = JsonDocument.Parse(await unownedResp.Content.ReadAsStringAsync());
            var pending = unownedDoc.RootElement.GetProperty("data").GetProperty("pendingDiscoveryMemberIds");
            Assert.Empty(pending.EnumerateArray());
        }

        await _voting.OpenVotingAsync(1);

        using (var collectingResp = await client.GetAsync("/api/discovery/session"))
        {
            collectingResp.EnsureSuccessStatusCode();
            using var collectingDoc = JsonDocument.Parse(await collectingResp.Content.ReadAsStringAsync());
            var data = collectingDoc.RootElement.GetProperty("data");
            Assert.Equal("collecting", data.GetProperty("phase").GetString());
            var pendingIds = data.GetProperty("pendingDiscoveryMemberIds")
                .EnumerateArray()
                .Select(e => e.GetGuid())
                .ToList();
            Assert.Contains(maya.Id, pendingIds);
            Assert.DoesNotContain(alexId, pendingIds);
        }

        await _scope.ServiceProvider.GetRequiredService<DiscoveryService>()
            .SubmitVoteAsync(supperRecipe.Id, maya.Id, VoteType.Like);

        using (var exhaustedResp = await client.GetAsync("/api/discovery/session"))
        {
            exhaustedResp.EnsureSuccessStatusCode();
            using var exhaustedDoc = JsonDocument.Parse(await exhaustedResp.Content.ReadAsStringAsync());
            var pending = exhaustedDoc.RootElement.GetProperty("data").GetProperty("pendingDiscoveryMemberIds");
            Assert.Empty(pending.EnumerateArray());
        }
    }

    [Fact]
    public async Task CollectingSession_ExcludesNonSupperRecipes_WhenOnlyEligibleUnvotedRecipeIsBreakfast()
    {
        var breakfastRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Morning Pancakes",
            MealTypes = ["Breakfast"],
            SupperSuitable = null,
            IsDiscoverable = true,
            IsReady = true,
        };
        var explicitNonSupperRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Side Dip",
            MealTypes = ["Sides"],
            SupperSuitable = false,
            IsDiscoverable = true,
            IsReady = true,
        };
        _db.Recipes.AddRange(breakfastRecipe, explicitNonSupperRecipe);
        _db.AddDiscoverable(
            new DiscoveryRecipe
            {
                Id = breakfastRecipe.Id,
                MealTypes = ["Breakfast"],
                SupperSuitable = null,
            },
            new DiscoveryRecipe
            {
                Id = explicitNonSupperRecipe.Id,
                MealTypes = ["Sides"],
                SupperSuitable = false,
            });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(1);

        var snapshot = await _session.ReadAsync();
        Assert.Equal("collecting", snapshot.Phase);
        Assert.Empty(snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public async Task ConvergedSession_ReportsEmptyPendingDiscoveryMemberIds()
    {
        var recipes = await SeedAsync(6, 1);
        var otherMember = new FamilyMember { Id = Guid.NewGuid(), Name = "Other" };
        var unvotedRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Unvoted Dessert",
            MealTypes = ["Dessert"],
            SupperSuitable = false,
            IsDiscoverable = true,
            IsReady = true,
        };
        _db.FamilyMembers.Add(otherMember);
        _db.Recipes.Add(unvotedRecipe);
        _db.AddDiscoverable(new DiscoveryRecipe
        {
            Id = unvotedRecipe.Id,
            MealTypes = ["Dessert"],
            SupperSuitable = false,
        });
        _db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = recipes[0].Id,
            FamilyMemberId = otherMember.Id,
            Vote = VoteType.Like,
        });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(1);

        using var client = _app.CreateClient();
        using var resp = await client.GetAsync("/api/discovery/session");
        resp.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal("converged", data.GetProperty("phase").GetString());
        Assert.Empty(data.GetProperty("pendingDiscoveryMemberIds").EnumerateArray());
    }

    [Fact]
    public async Task ExpiredPastWeekVotingOpen_ProjectsAsUnowned()
    {
        await SeedAsync();
        await _voting.OpenVotingAsync(-1);

        var snapshot = await _session.ReadAsync();

        Assert.Equal("unowned", snapshot.Phase);
        Assert.Null(snapshot.WeekStartDate);
        Assert.Null(snapshot.RoundId);
        Assert.Null(snapshot.SmartDefaults);
        Assert.Empty(snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public async Task CollectingSession_ExcludesRecipesWithoutSupperMealType_WhenSupperSuitableIsNull()
    {
        var lunchOnlyRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Lunch Only",
            MealTypes = ["Lunch"],
            SupperSuitable = null,
            IsDiscoverable = true,
            IsReady = true,
        };
        _db.Recipes.Add(lunchOnlyRecipe);
        _db.AddDiscoverable(new DiscoveryRecipe
        {
            Id = lunchOnlyRecipe.Id,
            MealTypes = ["Lunch"],
            SupperSuitable = null,
        });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(1);

        var snapshot = await _session.ReadAsync();
        Assert.Equal("collecting", snapshot.Phase);
        Assert.Empty(snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public async Task CollectingSession_ExcludesRecipesSelectedInVotingOpenWeek_FromPendingDiscoveryMemberIds()
    {
        var unvotedSupper = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Unvoted Supper",
            MealTypes = ["Supper"],
            SupperSuitable = true,
            IsDiscoverable = true,
            IsReady = true,
        };
        _db.Recipes.Add(unvotedSupper);
        _db.AddDiscoverable(new DiscoveryRecipe
        {
            Id = unvotedSupper.Id,
            MealTypes = ["Supper"],
            SupperSuitable = true,
        });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(1);
        var initial = await _session.ReadAsync();
        Assert.Equal("collecting", initial.Phase);
        Assert.Single(initial.PendingDiscoveryMemberIds);

        var eventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = eventId,
            Date = initial.WeekStartDate!.Value,
            Status = CalendarEventStatus.Planned,
            Dishes = [new SupperDish { OccurrenceId = eventId, RecipeId = unvotedSupper.Id, Role = "main", Position = 0 }],
        });
        await _db.SaveChangesAsync();

        var snapshot = await _session.ReadAsync();
        Assert.Equal("collecting", snapshot.Phase);
        Assert.Empty(snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public async Task MidWeekVotingSession_ExcludesPastEmptyDaysFromRequiredSlotsAndConvergence()
    {
        var clock = (Integration.DeploymentCalendarIntegrationTests.CalendarClock)_app.Services.GetRequiredService<IClock>();
        clock.UtcNow = new(2026, 10, 14, 12, 0, 0, TimeSpan.Zero);
        var monday = new DateOnly(2026, 10, 12);
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = monday.AddDays(4),
            Status = CalendarEventStatus.Skipped,
            NonCookingKind = "eating_out"
        });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(0);

        var initial = await _session.ReadAsync();
        Assert.Equal("collecting", initial.Phase);
        Assert.Equal(4, initial.RequiredSlots);
        Assert.Equal(0, initial.CoveredSlots);
        Assert.Equal(new[] { 2, 3, 5, 6 }, initial.SmartDefaults!.OpenSlots.Select(x => x.DayIndex));
        Assert.Empty(initial.SmartDefaults.PreSelectedRecipes);

        var recipes = Enumerable.Range(0, 4).Select(i => new Recipe
        { Id = Guid.NewGuid(), Name = $"Consensus {i}", LastCookedDate = DateTimeOffset.Parse("2026-10-01T00:00:00Z").AddDays(i) }).ToArray();
        _db.Recipes.AddRange(recipes);
        foreach (var recipe in recipes)
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _app.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        await _db.SaveChangesAsync();

        var converged = await _session.ReadAsync();
        Assert.Equal("converged", converged.Phase);
        Assert.Equal(4, converged.RequiredSlots);
        Assert.Equal(4, converged.CoveredSlots);
        Assert.Equal(new[] { 2, 3, 5, 6 }, converged.SmartDefaults!.PreSelectedRecipes.Select(x => x.DayIndex));
        Assert.Empty(converged.SmartDefaults.OpenSlots);
        Assert.DoesNotContain(converged.SmartDefaults.PreSelectedRecipes, x => x.DayIndex < 2);
    }
}
