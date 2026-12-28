using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class HostingBackupIntegrationTests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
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
    public async Task BackupAndRestore_RoundTripsOpenAndChosenHostingOccasions_GuestTokens_AndScheduleProjection()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock,
            new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var management = scope.ServiceProvider.GetRequiredService<ManagementService>();
        var dataRoot = scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;

        Recipe MakeRecipe(string name, string mealType, string ingredient) => new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = $"{name} description",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([(ingredient, "1", null)], 4),
            IsSynthesized = true,
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = [mealType],
        };

        var lasagna = MakeRecipe("Homemade Lasagna", "Supper", "pasta");
        var chicken = MakeRecipe("Herb Roast Chicken", "Supper", "chicken");
        var salad = MakeRecipe("Caesar Salad", "Sides", "romaine");
        db.Recipes.AddRange(lasagna, chicken, salad);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();
        using var guestClient = factory.CreateClient();

        var openDate = Today.AddDays(4);
        var createOpenResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = openDate.ToString("yyyy-MM-dd"),
            title = "Friday Game Night",
            guests = new[] { new { name = "Maya", dietaryRestrictions = "No peanuts" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createOpenResp.StatusCode);
        var openOverview = await ReadDataAsync(createOpenResp);
        var openId = openOverview.GetProperty("id").GetGuid();

        await hostClient.PostAsJsonAsync($"/api/hosting/{openId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{openId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var mayaPid = openOverview.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("displayName").GetString() == "Maya")
            .GetProperty("id").GetGuid();
        var mayaLinkResp = await hostClient.PostAsJsonAsync(
            $"/api/hosting/{openId}/participants/{mayaPid}/link",
            new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, mayaLinkResp.StatusCode);
        var mayaToken = (await ReadDataAsync(mayaLinkResp)).GetProperty("token").GetString()!;

        var voteResp = await guestClient.PutAsJsonAsync(
            $"/api/hosting/guest/{mayaToken}/votes/{lasagna.Id}",
            new { vote = "like", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, voteResp.StatusCode);

        var chosenDate = Today.AddDays(5);
        var createChosenResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = chosenDate.ToString("yyyy-MM-dd"),
            title = "Grandma's Birthday",
            guests = new[] { new { name = "Sam", dietaryRestrictions = "Gluten free" } },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, createChosenResp.StatusCode);
        var chosenOverview = await ReadDataAsync(createChosenResp);
        var chosenId = chosenOverview.GetProperty("id").GetGuid();

        await hostClient.PostAsJsonAsync($"/api/hosting/{chosenId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{chosenId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var samPid = chosenOverview.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("displayName").GetString() == "Sam")
            .GetProperty("id").GetGuid();
        var samLinkResp = await hostClient.PostAsJsonAsync(
            $"/api/hosting/{chosenId}/participants/{samPid}/link",
            new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, samLinkResp.StatusCode);
        var samToken = (await ReadDataAsync(samLinkResp)).GetProperty("token").GetString()!;

        var chooseResp = await hostClient.PostAsJsonAsync(
            $"/api/hosting/{chosenId}/choose",
            new { recipeId = lasagna.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, chooseResp.StatusCode);

        var schedBefore = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var chosenOccurrenceId = schedBefore.GetProperty("days").EnumerateArray()
            .Single(d => d.GetProperty("date").GetString() == chosenDate.ToString("yyyy-MM-dd"))
            .GetProperty("occurrenceId").GetGuid();

        var addSideResp = await hostClient.PutAsJsonAsync(
            $"/api/schedule/day/{chosenDate:yyyy-MM-dd}/dishes/{salad.Id}",
            new { occurrenceId = chosenOccurrenceId });
        Assert.Equal(HttpStatusCode.OK, addSideResp.StatusCode);

        await management.BackupAsync();

        var householdStatePath = Path.Combine(dataRoot, "sync", "household-state.json");
        Assert.True(File.Exists(householdStatePath), "BackupAsync must write sync/household-state.json");
        using (var backupDoc = JsonDocument.Parse(await File.ReadAllTextAsync(householdStatePath)))
        {
            var occasions = backupDoc.RootElement.GetProperty("hostingOccasions").EnumerateArray().ToList();
            Assert.Equal(2, occasions.Count);
            Assert.True(occasions.All(o => o.GetProperty("guestTokens").GetArrayLength() >= 1));
        }

        db.HostingGuestTokens.RemoveRange(db.HostingGuestTokens);
        db.HostingOccasions.RemoveRange(db.HostingOccasions);
        db.SupperDishes.RemoveRange(db.SupperDishes);
        db.CalendarEvents.RemoveRange(db.CalendarEvents);
        await db.SaveChangesAsync();

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var restoreResult = await management.RestoreAsync();
            Assert.Equal(0, restoreResult.Errors);
            db.ChangeTracker.Clear();

            var schedAfter = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var openDay = schedAfter.GetProperty("days").EnumerateArray()
                .Single(d => d.GetProperty("date").GetString() == openDate.ToString("yyyy-MM-dd"));
            Assert.Equal("hosting", openDay.GetProperty("plan").GetProperty("kind").GetString());
            Assert.Equal("open", openDay.GetProperty("plan").GetProperty("status").GetString());
            Assert.Equal(openId, openDay.GetProperty("plan").GetProperty("occasionId").GetGuid());

            var chosenDay = schedAfter.GetProperty("days").EnumerateArray()
                .Single(d => d.GetProperty("date").GetString() == chosenDate.ToString("yyyy-MM-dd"));
            Assert.Equal("hosting", chosenDay.GetProperty("plan").GetProperty("kind").GetString());
            Assert.Equal("chosen", chosenDay.GetProperty("plan").GetProperty("status").GetString());
            Assert.Equal(chosenId, chosenDay.GetProperty("plan").GetProperty("occasionId").GetGuid());
            Assert.Equal(2, chosenDay.GetProperty("plan").GetProperty("dishes").GetArrayLength());

            var mayaGuestRead = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{mayaToken}"));
            Assert.Equal("voting", mayaGuestRead.GetProperty("state").GetString());
            Assert.Equal("No peanuts", mayaGuestRead.GetProperty("me").GetProperty("dietaryRestrictions").GetString());
            var mayaLasagnaDish = mayaGuestRead.GetProperty("dishes").EnumerateArray()
                .Single(d => d.GetProperty("recipeId").GetGuid() == lasagna.Id);
            Assert.Equal("like", mayaLasagnaDish.GetProperty("myVote").GetString());

            var samGuestRead = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{samToken}"));
            Assert.Equal("menuReveal", samGuestRead.GetProperty("state").GetString());
            Assert.Equal(lasagna.Id, samGuestRead.GetProperty("menu").GetProperty("recipeId").GetGuid());
        }

        db.HostingGuestTokens.RemoveRange(db.HostingGuestTokens);
        db.HostingOccasions.RemoveRange(db.HostingOccasions);
        await db.SaveChangesAsync();
        await management.BackupAsync();

        using var emptyDoc = JsonDocument.Parse(await File.ReadAllTextAsync(householdStatePath));
        Assert.Empty(emptyDoc.RootElement.GetProperty("hostingOccasions").EnumerateArray());
    }
}
