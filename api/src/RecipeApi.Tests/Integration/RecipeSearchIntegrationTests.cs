using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeSearchIntegrationTests : IAsyncLifetime
{
    private static readonly DateTimeOffset TestNow = new(2026, 9, 20, 12, 0, 0, TimeSpan.Zero);

    private TestWebApplicationFactory _factory = null!;

    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new FixedClock(TestNow));
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<HttpResponseMessage> PostSearchAsync(object payload)
    {
        return await _client.PostAsJsonAsync("/api/recipes/search", payload);
    }

    private async Task SeedAffinityFactsAsync(params (Guid RecipeId, int Affinity, DateOnly? LastCookedOn)[] facts)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.RecipeSearchAffinityFacts.AddRange(facts.Select(fact => new RecipeSearchAffinityFact
        {
            RecipeId = fact.RecipeId,
            Affinity = fact.Affinity,
            LastCookedOn = fact.LastCookedOn,
            GeneratedAt = new DateTimeOffset(2026, 9, 20, 12, 0, 0, TimeSpan.Zero)
        }));
        await db.SaveChangesAsync();
    }

    private async Task SeedCalendarEventsAsync(params (Guid RecipeId, DateOnly Date, CalendarEventStatus Status)[] events)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.CalendarEvents.AddRange(events.Select(@event =>
        {
            var id = Guid.NewGuid();
            return new CalendarEvent
            {
                Id = id,
                Date = @event.Date,
                Status = @event.Status,
                MealSlot = 0,
                Dishes = [new SupperDish { OccurrenceId = id, RecipeId = @event.RecipeId, Role = "main", Position = 0 }]
            };
        }));
        await db.SaveChangesAsync();
    }

    private async Task RemoveCalendarEventsAsync(Guid recipeId, CalendarEventStatus status)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var events = await db.CalendarEvents.Where(@event => @event.Dishes.Any(d => d.RecipeId == recipeId) && @event.Status == status).ToListAsync();
        db.CalendarEvents.RemoveRange(events);
        await db.SaveChangesAsync();
    }

    private async Task<JsonDocument> ReadDataAsync(HttpResponseMessage response)
    {
        var json = await response.Content.ReadAsStringAsync();
        using var envelope = JsonDocument.Parse(json);
        var root = envelope.RootElement;
        return root.TryGetProperty("data", out var data)
            ? JsonDocument.Parse(data.GetRawText())
            : JsonDocument.Parse(root.GetRawText());
    }

    private async Task SeedRecipeAsync(Recipe recipe)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        if (recipe.AddedBy is { } addedBy) db.AddMembers(addedBy);
        recipe.ImageCount = recipe.ImageCount == 0 &&
                            !recipe.IsSynthesized &&
                            !string.IsNullOrWhiteSpace(recipe.Name) &&
                            recipe.Name != "Captured Recipe"
            ? 1
            : recipe.ImageCount;

        if (!recipe.IsReady && recipe.Name != null && recipe.Name != "Captured Recipe")
        {
            recipe.IsReady = true;
        }

        db.Recipes.Add(recipe);
        db.IndexForSearch(recipe);
        await db.SaveChangesAsync();
    }

    private async Task SeedLikeVotesAsync(Guid recipeId, int count)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        for (var index = 0; index < count; index++)
        {
            var familyMemberId = Guid.NewGuid();
            db.FamilyMembers.Add(new FamilyMember
            {
                Id = familyMemberId,
                Name = $"Tester {familyMemberId:N}",
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });

            db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipeId,
                FamilyMemberId = familyMemberId,
                Vote = VoteType.Like,
                VotedAt = DateTimeOffset.UtcNow.AddMinutes(index)
            });
        }

        await db.SaveChangesAsync();
    }

    private async Task SeedReportAsync(Guid recipeId, RecipeImportReportStatus status)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = recipeId,
            Reasons = ["ingredients"],
            Status = status,
            ReportedBy = _factory.DefaultFamilyMemberId,
            UpdatedBy = _factory.DefaultFamilyMemberId
        });
        await db.SaveChangesAsync();
    }

    private static List<Guid> SearchResultIds(JsonElement root) =>
        root.GetProperty("results")
            .EnumerateArray()
            .Select(result => result.GetProperty("id").GetGuid())
            .ToList();

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    private async Task SeedWeekAsync(int weekOffset, IReadOnlyList<Guid> assignedRecipeIds)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var monday = GetMondayForWeekOffset(weekOffset);
        db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday
        });

        for (var index = 0; index < assignedRecipeIds.Count; index++)
        {
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(assignedRecipeIds[index]),
                Date = monday.AddDays(index),
                MealSlot = 0,
                Status = CalendarEventStatus.Planned
            });
        }

        await db.SaveChangesAsync();
    }

    private static Recipe CreateRecipe(string name, string description, string? totalTime)
    {
        return new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = Guid.NewGuid(),
            Name = name,
            Description = description,
            TotalTime = totalTime,
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken", "garlic", "spinach" } }),
            Notes = description,
            ImageCount = 1,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
    }

    private static DateOnly GetMondayForWeekOffset(int weekOffset)
    {
        var today = DateOnly.FromDateTime(TestNow.UtcDateTime);
        var monday = today.AddDays(-(7 + (int)today.DayOfWeek - (int)DayOfWeek.Monday) % 7);
        return monday.AddDays(weekOffset * 7);
    }
}
