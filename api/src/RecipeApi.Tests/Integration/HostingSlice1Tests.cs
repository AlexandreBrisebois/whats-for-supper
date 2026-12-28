using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpLogging;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Middleware;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class HostingSlice1Tests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        public List<string> Messages { get; } = [];
        public ILogger CreateLogger(string categoryName) => new ProviderLogger(Messages);
        public void Dispose() { }

        private sealed class ProviderLogger(List<string> messages) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            {
                lock (messages)
                {
                    messages.Add(formatter(state, exception));
                }
            }
        }
    }

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<string> Messages { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            lock (Messages)
            {
                Messages.Add(formatter(state, exception));
            }
        }
    }

    private static async Task<(Recipe R1, Recipe R2, Recipe R3)> SeedRecipesAsync(RecipeDbContext db)
    {
        var r1 = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Homemade Lasagna",
            Description = "Rich baked pasta",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("pasta", "1", null), ("tomato sauce", "2", null)], 4),
            TotalTime = "PT1H15M",
            Notes = "Secret family note",
            Rating = RecipeRating.Love,
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = ["Supper"],
            RawMetadata = """{"recipeInstructions":[{"@type":"HowToStep","text":"Bake at 375F"}]}""",
        };
        var r2 = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Herb Roast Chicken",
            Description = "Crispy skin chicken",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("chicken", "1", null), ("rosemary", "1", null)], 4),
            TotalTime = "PT50M",
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = ["Supper"],
        };
        var r3 = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Lemon Berry Tart",
            Description = "Citrus dessert",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("lemon", "2", null), ("berries", "1", null)], 4),
            TotalTime = "PT40M",
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = ["Dessert"],
        };
        db.Recipes.AddRange(r1, r2, r3);
        await db.SaveChangesAsync();
        return (r1, r2, r3);
    }

    private static async Task<JsonElement> ReadDataAsync(HttpResponseMessage response)
    {
        var raw = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement.TryGetProperty("data", out var data)
            ? data.Clone()
            : doc.RootElement.Clone();
    }

    [Fact]
    public async Task CreateHostingOccasion_ValidatesTitle_CreatesHostingSupper_AndShowsInBootstrap()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var client = factory.CreateAuthenticatedClient();

        var saturday = Today.AddDays(5);

        var overlongScalarTitle = new string('a', 81);
        var tooLongResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = overlongScalarTitle,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, tooLongResp.StatusCode);

        var eightyRunes = string.Concat(Enumerable.Repeat("🎂", 80));
        var eightyOneRunes = string.Concat(Enumerable.Repeat("🎂", 81));
        var tooLongEmojiResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = eightyOneRunes,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, tooLongEmojiResp.StatusCode);

        var pastResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(-1).ToString("yyyy-MM-dd"),
            title = "Past dinner",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, pastResp.StatusCode);

        var createResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "   ",
            guests = new[] { new { name = "Grandma" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var created = await ReadDataAsync(createResp);
        Assert.Equal("We're hosting", created.GetProperty("title").GetString());
        Assert.Equal("open", created.GetProperty("status").GetString());
        Assert.False(created.GetProperty("canShare").GetBoolean());
        Assert.Equal(2, created.GetProperty("headcount").GetInt32());

        var bootResp = await client.GetAsync("/api/bootstrap");
        Assert.Equal(HttpStatusCode.OK, bootResp.StatusCode);
        var boot = await ReadDataAsync(bootResp);
        var days = boot.GetProperty("currentWeek").GetProperty("days");
        var satDay = days.EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        var plan = satDay.GetProperty("plan");
        Assert.Equal("hosting", plan.GetProperty("kind").GetString());
        Assert.Equal(created.GetProperty("id").GetGuid(), plan.GetProperty("occasionId").GetGuid());
        Assert.Equal("We're hosting", plan.GetProperty("title").GetString());
        Assert.Equal("open", plan.GetProperty("status").GetString());
        Assert.False(plan.GetProperty("canShare").GetBoolean());
        Assert.Equal(0, plan.GetProperty("votedCount").GetInt32());
        Assert.Equal(2, plan.GetProperty("voterCount").GetInt32());
        Assert.Equal(2, plan.GetProperty("headcount").GetInt32());

        var sunday = Today.AddDays(6);
        var eightyResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = sunday.ToString("yyyy-MM-dd"),
            title = eightyRunes,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, eightyResp.StatusCode);

        var conflictResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "Another party",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, conflictResp.StatusCode);
    }

    [Fact]
    public async Task HostingEntry_GuardsAssignRemoveNonCookingAndOpenDishes_With409()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, _, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var createResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "Grandma's Birthday",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);

        var schedResp = await client.GetAsync("/api/schedule?weekOffset=0");
        var sched = await ReadDataAsync(schedResp);
        var satDay = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        var occurrenceId = satDay.GetProperty("occurrenceId").GetGuid();
        var removalToken = satDay.GetProperty("removalToken").GetString();

        var assignResp = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-05", new
        {
            weekOffset = 0,
            dayIndex = 5,
            recipeId = r1.Id,
            requireEmpty = false,
        });
        Assert.Equal(HttpStatusCode.Conflict, assignResp.StatusCode);

        var removeResp = await client.DeleteAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/remove?expectedPlanToken={Uri.EscapeDataString(removalToken ?? "")}");
        Assert.Equal(HttpStatusCode.Conflict, removeResp.StatusCode);

        var nonCookingResp = await client.PostAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/validate", new
        {
            status = 3,
            nonCooking = new { kind = "order_in" },
        });
        Assert.Equal(HttpStatusCode.Conflict, nonCookingResp.StatusCode);

        var putDishResp = await client.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{r1.Id}", new
        {
            occurrenceId,
        });
        Assert.Equal(HttpStatusCode.Conflict, putDishResp.StatusCode);

        var delDishResp = await client.DeleteAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{r1.Id}?occurrenceId={occurrenceId}");
        Assert.Equal(HttpStatusCode.Conflict, delDishResp.StatusCode);
    }

    [Fact]
    public async Task AssignRecipe_SundayDisplacement_SkipsMondayHostingDay()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var sunday = Today.AddDays(6);
        var nextMonday = Today.AddDays(7);

        var assignSun = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-05", new
        {
            weekOffset = 0,
            dayIndex = 6,
            recipeId = r1.Id,
        });
        Assert.Equal(HttpStatusCode.OK, assignSun.StatusCode);

        var createMon = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = nextMonday.ToString("yyyy-MM-dd"),
            title = "Monday Hosting",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createMon.StatusCode);

        var displaceResp = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-05", new
        {
            weekOffset = 0,
            dayIndex = 6,
            recipeId = r2.Id,
        });
        Assert.Equal(HttpStatusCode.OK, displaceResp.StatusCode);
        var displaceData = await ReadDataAsync(displaceResp);
        var displaced = displaceData.GetProperty("displacedRecipe");
        Assert.Equal(r1.Id, displaced.GetProperty("id").GetGuid());
        Assert.Equal(1, displaced.GetProperty("movedToWeekOffset").GetInt32());
        Assert.Equal(1, displaced.GetProperty("movedToDayIndex").GetInt32());

        var nextWeekResp = await client.GetAsync("/api/schedule?weekOffset=1&referenceWeekStartDate=2026-10-05");
        var nextWeek = await ReadDataAsync(nextWeekResp);
        var days = nextWeek.GetProperty("days");
        Assert.Equal("hosting", days[0].GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal("Monday Hosting", days[0].GetProperty("plan").GetProperty("title").GetString());
        Assert.Equal("meal", days[1].GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(r1.Id, days[1].GetProperty("plan").GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task HostingEntry_IsExcludedFromCloseRound_Suggestions_AndCloseVoting()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, _, _) = await SeedRecipesAsync(db);

        db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = r1.Id,
            FamilyMemberId = factory.DefaultFamilyMemberId,
            Vote = VoteType.Like,
        });
        await db.SaveChangesAsync();

        using var client = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var createResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "Saturday Hosting",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);

        var openResp = await client.PostAsync("/api/schedule/voting/open?weekOffset=0&referenceWeekStartDate=2026-10-05", null);
        Assert.Equal(HttpStatusCode.OK, openResp.StatusCode);

        var defaultsResp = await client.GetAsync("/api/schedule/0/smart-defaults?referenceWeekStartDate=2026-10-05");
        Assert.Equal(HttpStatusCode.OK, defaultsResp.StatusCode);
        var defaults = await ReadDataAsync(defaultsResp);
        var preSelectedDays = defaults.GetProperty("preSelectedRecipes").EnumerateArray().Select(x => x.GetProperty("dayIndex").GetInt32()).ToList();
        var openSlots = defaults.GetProperty("openSlots").EnumerateArray().Select(x => x.GetProperty("dayIndex").GetInt32()).ToList();
        Assert.DoesNotContain(5, preSelectedDays);
        Assert.DoesNotContain(5, openSlots);

        var schedResp = await client.GetAsync("/api/schedule?weekOffset=0&referenceWeekStartDate=2026-10-05");
        var sched = await ReadDataAsync(schedResp);
        var roundId = sched.GetProperty("votingRoundId").GetGuid();
        var lockResp = await client.PostAsync($"/api/schedule/lock?weekOffset=0&referenceWeekStartDate=2026-10-05&votingRoundId={roundId}", null);
        Assert.Equal(HttpStatusCode.OK, lockResp.StatusCode);

        db.ChangeTracker.Clear();
        var satEvent = await db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == saturday && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Planned, satEvent.Status);
        Assert.Null(satEvent.VoteCount);
    }

    [Fact]
    public async Task CanShare_IsFalseBelowTwoDishes_AndTrueAtTwo_WithIdempotentCandidateAdd()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var createResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(3).ToString("yyyy-MM-dd"),
            title = "Dinner Party",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var occasion = await ReadDataAsync(createResp);
        var occasionId = occasion.GetProperty("id").GetGuid();
        Assert.False(occasion.GetProperty("canShare").GetBoolean());

        var add1 = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new
        {
            recipeId = r1.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, add1.StatusCode);
        var after1 = await ReadDataAsync(add1);
        Assert.False(after1.GetProperty("canShare").GetBoolean());
        Assert.Single(after1.GetProperty("shortlist").EnumerateArray());

        var reAdd1 = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new
        {
            recipeId = r1.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, reAdd1.StatusCode);
        var afterReAdd1 = await ReadDataAsync(reAdd1);
        Assert.False(afterReAdd1.GetProperty("canShare").GetBoolean());
        Assert.Single(afterReAdd1.GetProperty("shortlist").EnumerateArray());

        var add2 = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new
        {
            recipeId = r2.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, add2.StatusCode);
        var after2 = await ReadDataAsync(add2);
        Assert.True(after2.GetProperty("canShare").GetBoolean());
        Assert.Equal(2, after2.GetProperty("shortlist").GetArrayLength());
    }

    [Fact]
    public async Task DerivedTokens_ForGuestAndMember_HaveNoDot_AreDeterministic_AndRejectedByHouseholdAuth()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var createResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
            title = "Token Check",
            guests = new[] { new { name = "Grandma" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var overview = await ReadDataAsync(createResp);
        var occasionId = overview.GetProperty("id").GetGuid();
        var participants = overview.GetProperty("participants").EnumerateArray().ToList();
        var guestPid = participants.Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var memberPid = participants.Single(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();

        var link1Resp = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{guestPid}/link", new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, link1Resp.StatusCode);
        var link1 = await ReadDataAsync(link1Resp);
        var guestToken = link1.GetProperty("token").GetString()!;
        Assert.StartsWith("t_", guestToken);
        Assert.DoesNotContain(".", guestToken);

        var link2Resp = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{guestPid}/link", new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, link2Resp.StatusCode);
        var link2 = await ReadDataAsync(link2Resp);
        Assert.Equal(guestToken, link2.GetProperty("token").GetString());

        var memberLinkResp = await client.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{memberPid}/link", new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, memberLinkResp.StatusCode);
        var memberToken = (await ReadDataAsync(memberLinkResp)).GetProperty("token").GetString()!;
        Assert.StartsWith("t_", memberToken);
        Assert.DoesNotContain(".", memberToken);
        Assert.NotEqual(guestToken, memberToken);

        using var anon = factory.CreateClient();
        foreach (var path in new[] { "/api/bootstrap", "/api/recipes", "/api/family", "/api/schedule", $"/api/hosting/{occasionId}" })
        {
            using var reqBearer = new HttpRequestMessage(HttpMethod.Get, path);
            reqBearer.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", guestToken);
            using var respBearer = await anon.SendAsync(reqBearer);
            Assert.Equal(HttpStatusCode.Unauthorized, respBearer.StatusCode);

            using var reqSecret = new HttpRequestMessage(HttpMethod.Get, path);
            reqSecret.Headers.Add("X-Hearth-Secret", guestToken);
            using var respSecret = await anon.SendAsync(reqSecret);
            Assert.Equal(HttpStatusCode.Unauthorized, respSecret.StatusCode);

            using var reqCookie = new HttpRequestMessage(HttpMethod.Get, path);
            reqCookie.Headers.Add("Cookie", $"h_access={guestToken}");
            using var respCookie = await anon.SendAsync(reqCookie);
            Assert.Equal(HttpStatusCode.Unauthorized, respCookie.StatusCode);
        }
    }

    [Fact]
    public async Task DerivedTokens_FailClosedWith503_WhenHearthSecretIsBlank()
    {
        await using var blankFactory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["HEARTH_SECRET"] = "   ",
        });

        using var blankClient = blankFactory.CreateClient();
        var futureDate = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(4);
        var createResp = await blankClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = futureDate.ToString("yyyy-MM-dd"),
            title = "Blank Secret Check",
            guests = new[] { new { name = "Grandma" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var overview = await ReadDataAsync(createResp);
        var occasionId = overview.GetProperty("id").GetGuid();
        var guestPid = overview.GetProperty("participants").EnumerateArray().First(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();

        var linkResp = await blankClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{guestPid}/link", new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, linkResp.StatusCode);

        var guestReadResp = await blankClient.GetAsync("/api/hosting/guest/t_some_token");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, guestReadResp.StatusCode);

        var guestVoteResp = await blankClient.PutAsJsonAsync($"/api/hosting/guest/t_some_token/votes/{Guid.NewGuid()}", new
        {
            vote = "like",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, guestVoteResp.StatusCode);
    }

    [Fact]
    public async Task HostingPathMasker_MasksTokensInHttpLoggingAndApiExceptionHandler()
    {
        var token = "t_SuperSecretGuestTokenValue12345";
        using var logProvider = new CapturingLoggerProvider();
        var errorLogger = new CapturingLogger<ApiExceptionHandler>();

        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            configureServices: services =>
            {
                services.AddLogging(logging =>
                {
                    logging.AddProvider(logProvider);
                    logging.AddFilter("Microsoft.AspNetCore.HttpLogging", LogLevel.Information);
                });
                services.AddHttpLogging(options =>
                {
                    options.CombineLogs = true;
                    options.LoggingFields = HttpLoggingFields.Duration | HttpLoggingFields.ResponseStatusCode;
                });
                services.AddHttpLoggingInterceptor<HostingPathLoggingInterceptor>();
            },
            configureApplication: app =>
            {
                app.UseHttpLogging();
            });

        Assert.Equal("/hosting/[redacted]", HostingPathMasker.Mask(new PathString($"/hosting/{token}")));
        Assert.Equal("/api/hosting/guest/[redacted]/votes/123", HostingPathMasker.Mask(new PathString($"/api/hosting/guest/{token}/votes/123")));

        var handler = new ApiExceptionHandler(errorLogger);
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Method = "PUT";
        httpContext.Request.Path = $"/api/hosting/guest/{token}/votes/{Guid.NewGuid()}";
        httpContext.Response.Body = new MemoryStream();
        await handler.TryHandleAsync(httpContext, new InvalidOperationException("Simulated error"), CancellationToken.None);

        Assert.NotEmpty(errorLogger.Messages);
        Assert.All(errorLogger.Messages, msg => Assert.DoesNotContain(token, msg, StringComparison.Ordinal));
        Assert.Contains(errorLogger.Messages, msg => msg.Contains("[redacted]", StringComparison.Ordinal));

        using var client = factory.CreateClient();
        var resp = await client.GetAsync($"/api/hosting/guest/{token}");
        Assert.True((int)resp.StatusCode < 500);
        Assert.All(logProvider.Messages, msg => Assert.DoesNotContain(token, msg, StringComparison.Ordinal));
    }

    [Fact]
    public async Task GuestRead_StampsFirstOpenedAndIssuedForDateOnce_EmitsHostingUpdated_IsScrubbed_AndSetsNoHAccess()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        sseManager.AddConnection(sseCtx.Response);

        using var hostClient = factory.CreateAuthenticatedClient();
        var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
            title = "Guest Read Test",
            guests = new[]
            {
                new { name = "Grandma", dietaryRestrictions = "no peanuts" },
                new { name = "Grandpa", dietaryRestrictions = "shellfish" },
            },
            mutationId = Guid.NewGuid(),
        });
        var occasion = await ReadDataAsync(createResp);
        var occasionId = occasion.GetProperty("id").GetGuid();
        var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var linkResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() });
        var token = (await ReadDataAsync(linkResp)).GetProperty("token").GetString()!;

        sseBody.SetLength(0);

        using var guestClient = factory.CreateClient();
        var guestResp = await guestClient.GetAsync($"/api/hosting/guest/{token}");
        Assert.Equal(HttpStatusCode.OK, guestResp.StatusCode);

        if (guestResp.Headers.TryGetValues("Set-Cookie", out var cookies))
        {
            Assert.DoesNotContain(cookies, c => c.Contains("h_access", StringComparison.OrdinalIgnoreCase));
        }

        var rawJson = await guestResp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("totalTime", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Secret family note", rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain("Bake at 375F", rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain("shellfish", rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain("voteCount", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"likes\"", rawJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"passes\"", rawJson, StringComparison.OrdinalIgnoreCase);

        var view = await ReadDataAsync(guestResp);
        Assert.Equal("voting", view.GetProperty("state").GetString());
        Assert.Equal("Grandma", view.GetProperty("me").GetProperty("name").GetString());
        Assert.Equal("no peanuts", view.GetProperty("me").GetProperty("dietaryRestrictions").GetString());
        Assert.False(view.GetProperty("me").GetProperty("hasVoted").GetBoolean());
        Assert.Equal(2, view.GetProperty("dishes").GetArrayLength());
        Assert.Contains("1 pasta", view.GetProperty("dishes")[0].GetProperty("ingredientLines").EnumerateArray().Select(e => e.GetString()));

        var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
        Assert.Contains("event: hosting_updated", sseText);

        sseBody.SetLength(0);
        var secondResp = await guestClient.GetAsync($"/api/hosting/guest/{token}");
        Assert.Equal(HttpStatusCode.OK, secondResp.StatusCode);
        var sseText2 = Encoding.UTF8.GetString(sseBody.ToArray());
        Assert.DoesNotContain("event: hosting_updated", sseText2);
    }

    [Fact]
    public async Task GuestVote_StoresOncePerParticipantDish_ReplaysMutationId_AndHandlesConcurrentVotes()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
            title = "Vote Test",
            guests = new[] { new { name = "Grandma" }, new { name = "Grandpa" } },
            mutationId = Guid.NewGuid(),
        });
        var occasion = await ReadDataAsync(createResp);
        var occasionId = occasion.GetProperty("id").GetGuid();
        var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var grandmaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;
        var grandpaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandpaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

        using var guestClient = factory.CreateClient();
        var mutation1 = Guid.NewGuid();
        var vote1 = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}", new { vote = "like", mutationId = mutation1 });
        Assert.Equal(HttpStatusCode.OK, vote1.StatusCode);

        var replay = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}", new { vote = "like", mutationId = mutation1 });
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        var replayData = await ReadDataAsync(replay);
        Assert.Equal("like", replayData.GetProperty("vote").GetString());

        var t1 = guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}", new { vote = "pass", mutationId = Guid.NewGuid() });
        var t2 = guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandpaToken}/votes/{r2.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        var results = await Task.WhenAll(t1, t2);
        Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));

        var overviewAfter = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
        var tallyR2 = overviewAfter.GetProperty("tally").EnumerateArray().Single(t => t.GetProperty("recipeId").GetGuid() == r2.Id);
        Assert.Equal(1, tallyR2.GetProperty("likes").GetInt32());
        Assert.Equal(1, tallyR2.GetProperty("passes").GetInt32());

        var grandmaOverview = overviewAfter.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid);
        Assert.Equal("voted", grandmaOverview.GetProperty("status").GetString());
    }

    [Fact]
    public async Task LockFreeSse_GuestVoteBroadcastsHostingUpdatedAndWeekUpdated_WithoutMutatingVotingSession()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        var votingSession = factory.Services.GetRequiredService<VotingSession>();
        var beforeSession = await votingSession.ReadAsync();

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        sseManager.AddConnection(sseCtx.Response);

        using var hostClient = factory.CreateAuthenticatedClient();
        var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
            title = "LockFree SSE",
            guests = new[] { new { name = "Grandma" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var occasion = await ReadDataAsync(createResp);
        var occasionId = occasion.GetProperty("id").GetGuid();
        var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });
        var token = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

        sseBody.SetLength(0);
        using var guestClient = factory.CreateClient();
        var voteResp = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{token}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, voteResp.StatusCode);

        var raw = Encoding.UTF8.GetString(sseBody.ToArray());
        Assert.Contains("event: hosting_updated", raw);
        Assert.Contains("event: week_updated", raw);
        Assert.DoesNotContain("event: voting_session_updated", raw);

        var afterSession = await votingSession.ReadAsync();
        Assert.Equal(beforeSession.Revision + 1, afterSession.Revision);
    }

    [Fact]
    public async Task CreateOccasion_DisplacedTomorrow_ChainShiftsMeals_AndCreatesHostingAtomically()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);
        var thu = Today.AddDays(3);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = r1.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 2, recipeId = r2.Id })).StatusCode);

        var sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        var resp = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Tuesday Hosting",
            displaced = new { action = "tomorrow", expectedPlanToken = tueToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        var created = await ReadDataAsync(resp);
        Assert.Equal(tue.ToString("yyyy-MM-dd"), created.GetProperty("supperDate").GetString());

        db.ChangeTracker.Clear();
        var occasion = await db.HostingOccasions.SingleAsync(h => h.Id == created.GetProperty("id").GetGuid());
        Assert.Equal(tue, occasion.SupperDate);
        Assert.Equal(r1.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == wed && e.MealSlot == 0)).HeadlineRecipeId());
        Assert.Equal(r2.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == thu && e.MealSlot == 0)).HeadlineRecipeId());
    }

    [Fact]
    public async Task CreateOccasion_DisplacedNextWeek_MultiDishAndCookedDisposition_MovesToNextWeek()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, r3) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);
        var thu = Today.AddDays(3);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = r1.Id })).StatusCode);
        var sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueDay = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd"));
        var tueOccId = tueDay.GetProperty("occurrenceId").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/schedule/day/{tue:yyyy-MM-dd}/dishes/{r2.Id}", new { occurrenceId = tueOccId })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 2, recipeId = r3.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/day/{wed:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 3, recipeId = r1.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/day/{thu:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);

        sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var wedToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == wed.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var thuToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thu.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        var resp1 = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Multi-dish displace",
            displaced = new { action = "next_week", expectedPlanToken = tueToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, resp1.StatusCode);

        var resp2 = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = wed.ToString("yyyy-MM-dd"),
            title = "Cooked preserve",
            displaced = new { action = "next_week", cookedDisposition = "preserve", expectedPlanToken = wedToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, resp2.StatusCode);

        var resp3 = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = thu.ToString("yyyy-MM-dd"),
            title = "Cooked reset",
            displaced = new { action = "next_week", cookedDisposition = "reset", expectedPlanToken = thuToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, resp3.StatusCode);

        db.ChangeTracker.Clear();
        var nextMon = Today.AddDays(7);
        var nextTue = Today.AddDays(8);
        var nextWed = Today.AddDays(9);

        var movedMulti = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextMon && e.MealSlot == 0);
        Assert.Equal(2, movedMulti.Dishes.Count);
        Assert.Equal(r1.Id, movedMulti.HeadlineRecipeId());

        var preservedEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextTue && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Cooked, preservedEntry.Status);
        Assert.NotNull((await db.Recipes.SingleAsync(r => r.Id == r3.Id)).LastCookedDate);

        var resetEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextWed && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Planned, resetEntry.Status);
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == r1.Id)).LastCookedDate);
    }

    [Fact]
    public async Task CreateOccasion_DisplacedDrop_CookedMealRecalculatesLastCooked_AndNonCookingPlanSucceeds()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, _, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = r1.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/day/{tue:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/day/{wed:yyyy-MM-dd}/validate", new { status = 3, nonCooking = new { kind = "order_in" } })).StatusCode);

        var sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var wedToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == wed.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        var dropCooked = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Drop cooked",
            displaced = new { action = "drop", expectedPlanToken = tueToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, dropCooked.StatusCode);

        var dropNonCooking = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = wed.ToString("yyyy-MM-dd"),
            title = "Drop non-cooking",
            displaced = new { action = "drop", expectedPlanToken = wedToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, dropNonCooking.StatusCode);

        db.ChangeTracker.Clear();
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == r1.Id)).LastCookedDate);
        Assert.Equal(2, await db.HostingOccasions.CountAsync(h => h.Status != "cancelled"));
    }

    [Fact]
    public async Task CreateOccasion_DisplacedConflictsAndRollback_LeaveDbUntouched()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = r1.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 2, recipeId = r2.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/day/{wed:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);

        var sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        var omittedResp = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Should conflict",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, omittedResp.StatusCode);
        Assert.Equal("DATE_OCCUPIED", JsonDocument.Parse(await omittedResp.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());

        var staleResp = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Stale token",
            displaced = new { action = "tomorrow", expectedPlanToken = "v1." + new string('A', 43) },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);
        Assert.Equal("DATE_OCCUPIED", JsonDocument.Parse(await staleResp.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());

        var blockedResp = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Blocked chain",
            displaced = new { action = "tomorrow", expectedPlanToken = tueToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, blockedResp.StatusCode);

        db.ChangeTracker.Clear();
        Assert.Equal(0, await db.HostingOccasions.CountAsync());
        Assert.Equal(r1.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == tue && e.MealSlot == 0)).HeadlineRecipeId());
        var wedEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == wed && e.MealSlot == 0);
        Assert.Equal(r2.Id, wedEntry.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Cooked, wedEntry.Status);
    }

    [Fact]
    public async Task CreateOccasion_Displaced_IdempotencyReplayWithMutationId()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, _, _) = await SeedRecipesAsync(db);

        using var client = factory.CreateAuthenticatedClient();
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = r1.Id })).StatusCode);
        var sched0 = await ReadDataAsync(await client.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        var mutationId = Guid.NewGuid();
        var payload = new
        {
            supperDate = tue.ToString("yyyy-MM-dd"),
            title = "Replay Hosting",
            displaced = new { action = "tomorrow", expectedPlanToken = tueToken },
            mutationId,
        };

        var first = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", payload);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var firstData = await ReadDataAsync(first);

        var replay = await client.PostAsJsonAsync($"/api/hosting?referenceWeekStartDate={Today:yyyy-MM-dd}", payload);
        Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
        var replayData = await ReadDataAsync(replay);

        Assert.Equal(firstData.GetProperty("id").GetGuid(), replayData.GetProperty("id").GetGuid());
        db.ChangeTracker.Clear();
        Assert.Equal(r1.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == wed && e.MealSlot == 0)).HeadlineRecipeId());
    }
}
