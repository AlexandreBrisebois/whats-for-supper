using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public class BootstrapControllerTests
{
    [Fact]
    public async Task GetBootstrap_WithoutHouseholdAccess_Returns401()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync();
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/api/bootstrap");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetBootstrap_WithValidHAccessCookieAndNoMemberIdentity_ReturnsUnbound200()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock: new Integration.DeploymentCalendarIntegrationTests.CalendarClock());
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var goToRecipe = new Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Unbound Go-To",
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow,
            };
            db.Recipes.Add(goToRecipe);
            db.FeatureFlagOverrides.Add(new FeatureFlagOverride
            {
                MemberId = factory.DefaultFamilyMemberId,
                FlagKey = "some-flag",
                Enabled = true,
                UpdatedAt = DateTimeOffset.UtcNow,
            });
            await db.SaveChangesAsync();

            var goToService = scope.ServiceProvider.GetRequiredService<GoToService>();
            await goToService.SaveGoToListAsync(new Dto.GoToListDto
            {
                Items =
                [
                    new Dto.GoToItemDto
                    {
                        RecipeId = goToRecipe.Id,
                        Description = "Unbound Go-To",
                    },
                ],
            });
        }

        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/bootstrap");
        request.Headers.Add("Cookie", $"h_access={CreateHAccessToken(TestWebApplicationFactory.TestSecret)}");

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal(JsonValueKind.Null, data.GetProperty("currentMemberId").ValueKind);
        Assert.Equal(JsonValueKind.Array, data.GetProperty("familyMembers").ValueKind);
        Assert.NotEmpty(data.GetProperty("familyMembers").EnumerateArray());
        var firstMember = data.GetProperty("familyMembers").EnumerateArray().First();
        Assert.Equal("alphabetical", firstMember.GetProperty("browseSortMode").GetString());
        Assert.Equal(JsonValueKind.Array, data.GetProperty("featureFlags").ValueKind);
        Assert.Empty(data.GetProperty("featureFlags").EnumerateArray());
        Assert.False(data.GetProperty("demoMode").GetBoolean());
        Assert.Equal(0, data.GetProperty("currentWeek").GetProperty("weekOffset").GetInt32());
        Assert.Equal("unowned", data.GetProperty("votingSession").GetProperty("phase").GetString());
        Assert.Equal(JsonValueKind.Array, data.GetProperty("votingSession").GetProperty("pendingDiscoveryMemberIds").ValueKind);
        Assert.Equal(JsonValueKind.Array, data.GetProperty("captureActivity").ValueKind);
        Assert.Equal(JsonValueKind.Null, data.GetProperty("activeGoto").ValueKind);
    }

    [Fact]
    public async Task GetBootstrap_WithBoundMemberCookie_ReturnsMemberAndReadyActiveGotoWhenTodayEmpty()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock: new Integration.DeploymentCalendarIntegrationTests.CalendarClock());

        var goToRecipeId = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new Recipe
            {
                Id = goToRecipeId,
                Name = "Sheet Pan Fajitas",
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow,
            });
            await db.SaveChangesAsync();

            var goToService = scope.ServiceProvider.GetRequiredService<GoToService>();
            await goToService.SaveGoToListAsync(new Dto.GoToListDto
            {
                Items =
                [
                    new Dto.GoToItemDto
                    {
                        RecipeId = goToRecipeId,
                        Description = "Sheet Pan Fajitas",
                    },
                ],
            });
        }

        using var client = factory.CreateAuthenticatedClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/bootstrap");
        request.Headers.Add("Cookie", $"x-family-member-id={factory.DefaultFamilyMemberId}");

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal(factory.DefaultFamilyMemberId, data.GetProperty("currentMemberId").GetGuid());
        var activeGoto = data.GetProperty("activeGoto");
        Assert.Equal(JsonValueKind.Object, activeGoto.ValueKind);
        Assert.Equal(goToRecipeId, activeGoto.GetProperty("recipeId").GetGuid());
        Assert.Equal("ready", activeGoto.GetProperty("status").GetString());
    }

    [Theory]
    [InlineData("empty", true)]
    [InlineData("mystery", true)]
    [InlineData("planned", false)]
    [InlineData("cooked", false)]
    [InlineData("order_in", false)]
    [InlineData("eating_out", false)]
    [InlineData("custom", false)]
    [InlineData("legacy_skipped", false)]
    public async Task GetBootstrap_ActiveGoto_FollowsTonightSlotCondition(string tonightState, bool expectGoto)
    {
        var clock = new Integration.DeploymentCalendarIntegrationTests.CalendarClock();
        await using var factory = await TestWebApplicationFactory.CreateAsync(clock);

        var goToRecipeId = Guid.NewGuid();
        var scheduledRecipeId = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var calendar = scope.ServiceProvider.GetRequiredService<DeploymentCalendar>();
            var today = calendar.Capture(clock.UtcNow).Today;

            db.Recipes.Add(new Recipe
            {
                Id = goToRecipeId,
                Name = "Emergency Tacos",
                IsReady = true,
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow,
            });
            db.Recipes.Add(new Recipe
            {
                Id = scheduledRecipeId,
                Name = "Scheduled Pasta",
                IsReady = true,
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow,
            });

            switch (tonightState)
            {
                case "mystery":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Status = CalendarEventStatus.Skipped,
                        NonCookingKind = "mystery",
                    });
                    break;
                case "planned":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Dishes = SupperDishTestHelpers.SingleDish(scheduledRecipeId),
                        Status = CalendarEventStatus.Planned,
                    });
                    break;
                case "cooked":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Dishes = SupperDishTestHelpers.SingleDish(scheduledRecipeId),
                        Status = CalendarEventStatus.Cooked,
                    });
                    break;
                case "order_in":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Status = CalendarEventStatus.Skipped,
                        NonCookingKind = "order_in",
                    });
                    break;
                case "eating_out":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Status = CalendarEventStatus.Skipped,
                        NonCookingKind = "eating_out",
                    });
                    break;
                case "custom":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Status = CalendarEventStatus.Skipped,
                        NonCookingKind = "custom",
                        NonCookingLabel = "Leftovers",
                    });
                    break;
                case "legacy_skipped":
                    db.CalendarEvents.Add(new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = today,
                        Status = CalendarEventStatus.Skipped,
                    });
                    break;
            }

            await db.SaveChangesAsync();

            var goToService = scope.ServiceProvider.GetRequiredService<GoToService>();
            await goToService.SaveGoToListAsync(new Dto.GoToListDto
            {
                Items =
                [
                    new Dto.GoToItemDto
                    {
                        RecipeId = goToRecipeId,
                        Description = "Emergency Tacos",
                    },
                ],
            });
        }

        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/bootstrap");
        request.Headers.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var activeGoto = doc.RootElement.GetProperty("data").GetProperty("activeGoto");
        if (expectGoto)
        {
            Assert.Equal(JsonValueKind.Object, activeGoto.ValueKind);
            Assert.Equal(goToRecipeId, activeGoto.GetProperty("recipeId").GetGuid());
        }
        else
        {
            Assert.Equal(JsonValueKind.Null, activeGoto.ValueKind);
        }
    }

    [Fact]
    public async Task GetBootstrap_DemoModeEnabled_ReportsDemoModeAndDemoGenerationHeader()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["DEMO_MODE"] = "true",
        });

        var expectedGeneration = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.RecoveryPublications.Add(new RecoveryPublication
            {
                OperationId = expectedGeneration,
                SnapshotId = Guid.NewGuid(),
            });
            await db.SaveChangesAsync();
        }

        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/bootstrap");
        request.Headers.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(
            expectedGeneration.ToString(),
            Assert.Single(response.Headers.GetValues(DemoGenerationProtocol.Header)));

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(doc.RootElement.GetProperty("data").GetProperty("demoMode").GetBoolean());
    }

    [Fact]
    public async Task GetBootstrap_WhenRecoveryJournalBusy_Returns503WithRetryAfter()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync();
        using (var scope = factory.Services.CreateScope())
        {
            var recipes = scope.ServiceProvider.GetRequiredService<RecipesRootResolver>();
            Directory.CreateDirectory(recipes.BaseRoot);
            await File.WriteAllTextAsync(Path.Combine(recipes.BaseRoot, ".recovery-journal.json"), "{}");
        }

        using var client = factory.CreateAuthenticatedClient();
        var response = await client.GetAsync("/api/bootstrap");

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("5", Assert.Single(response.Headers.GetValues("Retry-After")));
    }

    private static string CreateHAccessToken(string secret)
    {
        const string timestamp = "1700000000";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
        var hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(timestamp));
        var b64 = Convert.ToBase64String(hash)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
        return $"{timestamp}.{b64}";
    }
}
