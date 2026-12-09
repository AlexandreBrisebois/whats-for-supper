using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Hosting;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class HostingOccasionGuardTests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z"); // Monday 2026-10-05
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    [Fact]
    public async Task CreateHostingOccasion_RejectsGuestCollidingWithHouseholdMemberName_CaseInsensitive()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);

        Guid aliceId;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var alice = new FamilyMember
            {
                Id = Guid.NewGuid(),
                Name = "Alice",
                CreatedAt = FixedUtc,
            };
            db.FamilyMembers.Add(alice);
            await db.SaveChangesAsync();
            aliceId = alice.Id;
        }

        using var client = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);

        // Collides with active household member (case-insensitive)
        var resp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "Saturday Supper",
            guests = new[] { new { name = "alice", dietaryRestrictions = (string?)null } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);
        var body = JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("DUPLICATE_GUEST_NAME", body.GetProperty("code").GetString());
        Assert.Contains("Alice is already on the list", body.GetProperty("message").GetString());

        // Still collides even when the household member is excluded from headcount
        var excludedResp = await client.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = saturday.ToString("yyyy-MM-dd"),
            title = "Saturday Supper",
            excludedFamilyMemberIds = new[] { aliceId },
            guests = new[] { new { name = "ALICE", dietaryRestrictions = (string?)null } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, excludedResp.StatusCode);
        var excludedBody = JsonDocument.Parse(await excludedResp.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("DUPLICATE_GUEST_NAME", excludedBody.GetProperty("code").GetString());
    }

    [Fact]
    public void ResetCookedPreparation_ResetsCookedEntryAndDishes_WhenNotPreserved()
    {
        var r1 = Guid.NewGuid();
        var r2 = Guid.NewGuid();
        var entry = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = Today,
            MealSlot = 0,
            Status = CalendarEventStatus.Cooked,
            PreparedOn = Today,
            PreparedAtUtc = FixedUtc,
            PreparedServings = 4,
            PreparedOriginalServings = 4,
            PreparationPlanToken = "token",
            PreparationServingVersion = Guid.NewGuid().ToString("D"),
            Dishes =
            [
                new SupperDish { RecipeId = r1, PreparedOn = Today, PreparedAtUtc = FixedUtc },
                new SupperDish { RecipeId = r2, PreparedOn = null, PreparedAtUtc = null },
            ],
        };

        var recalcIds = HostingDisplacedMovePlanner.ResetCookedPreparation(entry, cookedDisposition: "reset");

        Assert.Equal(CalendarEventStatus.Planned, entry.Status);
        Assert.Null(entry.PreparedOn);
        Assert.Null(entry.PreparedAtUtc);
        Assert.Null(entry.PreparedServings);
        Assert.Null(entry.PreparedOriginalServings);
        Assert.Null(entry.PreparationPlanToken);
        Assert.Null(entry.PreparationServingVersion);
        Assert.All(entry.Dishes, d =>
        {
            Assert.Null(d.PreparedOn);
            Assert.Null(d.PreparedAtUtc);
        });
        Assert.Equal(new HashSet<Guid> { r1, r2 }, recalcIds);
    }

    [Fact]
    public void ResetCookedPreparation_PreservesCookedState_WhenDispositionIsPreserve()
    {
        var r1 = Guid.NewGuid();
        var servingVersion = Guid.NewGuid().ToString("D");
        var entry = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = Today,
            MealSlot = 0,
            Status = CalendarEventStatus.Cooked,
            PreparedOn = Today,
            PreparedAtUtc = FixedUtc,
            PreparedServings = 4,
            PreparedOriginalServings = 4,
            PreparationPlanToken = "token",
            PreparationServingVersion = servingVersion,
            Dishes =
            [
                new SupperDish { RecipeId = r1, PreparedOn = Today, PreparedAtUtc = FixedUtc },
            ],
        };

        var recalcIds = HostingDisplacedMovePlanner.ResetCookedPreparation(entry, cookedDisposition: "preserve");

        Assert.Equal(CalendarEventStatus.Cooked, entry.Status);
        Assert.Equal(Today, entry.PreparedOn);
        Assert.Equal(FixedUtc, entry.PreparedAtUtc);
        Assert.Equal(4, entry.PreparedServings);
        Assert.Equal(servingVersion, entry.PreparationServingVersion);
        Assert.Equal(FixedUtc, entry.Dishes.Single().PreparedAtUtc);
        Assert.Empty(recalcIds);
    }

    [Fact]
    public void ResetCookedPreparation_ResetsOnlyPreparedDishes_WhenEntryIsPlannedWithPreparedDish()
    {
        var preparedRecipeId = Guid.NewGuid();
        var unpreparedRecipeId = Guid.NewGuid();
        var entry = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = Today,
            MealSlot = 0,
            Status = CalendarEventStatus.Planned,
            Dishes =
            [
                new SupperDish { RecipeId = preparedRecipeId, PreparedOn = Today, PreparedAtUtc = FixedUtc },
                new SupperDish { RecipeId = unpreparedRecipeId, PreparedOn = null, PreparedAtUtc = null },
            ],
        };

        var recalcIds = HostingDisplacedMovePlanner.ResetCookedPreparation(entry, cookedDisposition: null);

        Assert.Equal(CalendarEventStatus.Planned, entry.Status);
        Assert.All(entry.Dishes, d =>
        {
            Assert.Null(d.PreparedOn);
            Assert.Null(d.PreparedAtUtc);
        });
        Assert.Equal(new HashSet<Guid> { preparedRecipeId }, recalcIds);
    }
}
