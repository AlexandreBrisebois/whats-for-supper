using RecipeApi.Tests.Infrastructure;
using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class PreparedSupperPostgresTests
{
    [PostgresFact]
    public async Task PreparedSupper_CalendarMerge_PostgresRoundTripRepeatLegacyAndMalformedBatch()
    {
        foreach (var scenario in new[] { "roundtrip", "partial", "count", "null" })
            await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
            {
                await using var app = await Factory(settings.ConnectionString, localRecipeStore: scenario == "roundtrip");
                if (scenario == "roundtrip") await PreparedCalendarMergeTests.RoundTrip(app);
                else if (scenario == "null") await PreparedCalendarMergeTests.LegacyNull(app);
                else await PreparedCalendarMergeTests.Malformed(app, scenario);
            });
    }

    [PostgresFact]
    public async Task PreparedSupper_MetadataAssociation_PostgresReplacementDeferralSwapAndSunday()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            foreach (var operation in new[] { "replace", "defer", "swap", "sunday" })
            {
                await using var app = await Factory(settings.ConnectionString);
                using (var clean = app.Services.CreateScope())
                {
                    var db = clean.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    db.CalendarEvents.RemoveRange(db.CalendarEvents); db.SupperServings.RemoveRange(db.SupperServings);
                    db.FamilySettings.RemoveRange(db.FamilySettings); db.WeeklyPlans.RemoveRange(db.WeeklyPlans);
                    db.Recipes.RemoveRange(db.Recipes); await db.SaveChangesAsync();
                }
                await MetadataAssociation(app, operation);
            }
        });
    }

    private static async Task MetadataAssociation(RecipeApi.Tests.Infrastructure.TestWebApplicationFactory app, string operation)
    {
        var recipe = await Seed(app); using var client = app.CreateAuthenticatedClient();
        var request = await Capture(client, recipe); var receipt = await Prepare(client, request);
        using var scope = app.Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var entry = await db.CalendarEvents.Include(x => x.Dishes).SingleAsync(x => x.Date == Friday);
        var id = entry.Id; var other = await db.CalendarEvents.Include(x => x.Dishes).SingleAsync(x => x.Date == Friday.AddDays(-3));
        var otherRecipeId = other.HeadlineRecipeId()!.Value;
        HttpResponseMessage response;
        if (operation == "defer")
            response = await client.PostAsJsonAsync("/api/schedule/move?referenceWeekStartDate=2026-10-12", new { weekOffset = 0, sourceDate = "2026-10-16", recipeId = recipe, intent = "defer", targetWeekOffset = 1 });
        else if (operation == "swap")
            response = await client.PostAsJsonAsync("/api/schedule/move?referenceWeekStartDate=2026-10-12", new { weekOffset = 0, fromIndex = 4, toIndex = 1, recipeId = recipe });
        else if (operation == "sunday")
        {
            entry.Date = Friday.AddDays(2);
            var target = new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = Friday.AddDays(3),
                Dishes = SupperDishTestHelpers.SingleDish(otherRecipeId, preparedOn: entry.PreparedOn, preparedAtUtc: entry.PreparedAtUtc),
                Status = CalendarEventStatus.Cooked,
                PreparedOn = entry.PreparedOn,
                PreparedAtUtc = entry.PreparedAtUtc,
                PreparedServings = 3,
                PreparedOriginalServings = 1,
                PreparationPlanToken = entry.PreparationPlanToken,
                PreparationServingVersion = entry.PreparationServingVersion
            };
            db.CalendarEvents.Add(target); (await db.Recipes.FindAsync(otherRecipeId))!.LastCookedDate = Tuesday; await db.SaveChangesAsync();
            response = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-12", new { weekOffset = 0, dayIndex = 6, recipeId = otherRecipeId });
        }
        else response = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-12", new { weekOffset = 0, dayIndex = 4, recipeId = otherRecipeId });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode); db.ChangeTracker.Clear();
        var saved = await db.CalendarEvents.Include(x => x.Dishes).SingleAsync(x => x.Id == id);
        if (operation == "swap")
        {
            Assert.Equal(otherRecipeId, saved.HeadlineRecipeId()); Assert.Null(saved.PreparedAtUtc);
            var destination = await db.CalendarEvents.Include(x => x.Dishes).SingleAsync(x => x.Id == other.Id);
            Assert.Equal(recipe, destination.HeadlineRecipeId()); Assert.Equal(CalendarEventStatus.Cooked, destination.Status);
            Assert.Equal(Tuesday, destination.PreparedAtUtc); Assert.Equal(6, destination.PreparedServings);
            Assert.Equal(receipt.GetProperty("preparation").GetProperty("planToken").GetString(), destination.PreparationPlanToken);
            Assert.Equal(Tuesday, (await db.Recipes.FindAsync(recipe))!.LastCookedDate);
        }
        else
        {
            Assert.Equal(CalendarEventStatus.Planned, saved.Status);
            Assert.Null(saved.PreparedAtUtc); Assert.Null(saved.PreparedOn); Assert.Null(saved.PreparedServings);
            Assert.Null(saved.PreparedOriginalServings); Assert.Null(saved.PreparationPlanToken); Assert.Null(saved.PreparationServingVersion);
            Assert.Null((await db.Recipes.FindAsync(recipe))!.LastCookedDate);
            if (operation == "sunday")
            {
                var monday = await db.CalendarEvents.Include(x => x.Dishes).SingleAsync(x => x.Date == Friday.AddDays(3));
                Assert.Equal(recipe, monday.HeadlineRecipeId()); Assert.Equal(CalendarEventStatus.Planned, monday.Status); Assert.Null(monday.PreparedAtUtc);
                Assert.Null((await db.Recipes.FindAsync(otherRecipeId))!.LastCookedDate);
            }
        }
    }

    [PostgresFact]
    public async Task PreparedSupper_MoveDefer_CookedDisposition_PostgresResetAndPreserve()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            foreach (var disposition in new string?[] { null, "reset", "preserve" })
            {
                await using var app = await Factory(settings.ConnectionString);
                using (var clean = app.Services.CreateScope())
                {
                    var db = clean.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    db.CalendarEvents.RemoveRange(db.CalendarEvents); db.SupperServings.RemoveRange(db.SupperServings);
                    db.FamilySettings.RemoveRange(db.FamilySettings); db.WeeklyPlans.RemoveRange(db.WeeklyPlans);
                    db.Recipes.RemoveRange(db.Recipes); await db.SaveChangesAsync();
                }
                await MoveDeferCookedDisposition(app, disposition);
            }
        });
    }

    private static async Task MoveDeferCookedDisposition(RecipeApi.Tests.Infrastructure.TestWebApplicationFactory app, string? cookedDisposition)
    {
        var recipe = await Seed(app); using var client = app.CreateAuthenticatedClient();
        var request = await Capture(client, recipe); var receipt = await Prepare(client, request);
        using var scope = app.Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var id = (await db.CalendarEvents.SingleAsync(x => x.Date == Friday)).Id;

        var response = await client.PostAsJsonAsync("/api/schedule/move?referenceWeekStartDate=2026-10-12", new
        {
            weekOffset = 0,
            recipeId = recipe,
            intent = "defer",
            sourceDate = "2026-10-16",
            targetWeekOffset = 1,
            cookedDisposition,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("data");
        Assert.True(body.GetProperty("moved").GetBoolean());
        Assert.Equal("2026-10-16", body.GetProperty("sourceDate").GetString());
        Assert.Equal("2026-10-19", body.GetProperty("destinationDate").GetString());
        Assert.Equal(1, body.GetProperty("scheduledWeekOffset").GetInt32());
        Assert.True(body.GetProperty("refreshComplete").GetBoolean());

        db.ChangeTracker.Clear();
        var saved = await db.CalendarEvents.SingleAsync(x => x.Id == id);
        Assert.Equal(new DateOnly(2026, 10, 19), saved.Date);
        if (cookedDisposition == "preserve")
        {
            Assert.Equal(CalendarEventStatus.Cooked, saved.Status);
            Assert.Equal(Tuesday, saved.PreparedAtUtc);
            Assert.Equal(DateOnly.FromDateTime(Tuesday.UtcDateTime), saved.PreparedOn);
            Assert.Equal(6, saved.PreparedServings);
            Assert.Equal(receipt.GetProperty("preparation").GetProperty("planToken").GetString(), saved.PreparationPlanToken);
            Assert.Equal(receipt.GetProperty("preparation").GetProperty("servingVersion").GetString(), saved.PreparationServingVersion);
            Assert.Equal(Tuesday, (await db.Recipes.FindAsync(recipe))!.LastCookedDate);
        }
        else
        {
            Assert.Equal(CalendarEventStatus.Planned, saved.Status);
            Assert.Null(saved.PreparedAtUtc); Assert.Null(saved.PreparedOn); Assert.Null(saved.PreparedServings);
            Assert.Null(saved.PreparedOriginalServings); Assert.Null(saved.PreparationPlanToken); Assert.Null(saved.PreparationServingVersion);
            Assert.Null((await db.Recipes.FindAsync(recipe))!.LastCookedDate);
        }
    }
}
