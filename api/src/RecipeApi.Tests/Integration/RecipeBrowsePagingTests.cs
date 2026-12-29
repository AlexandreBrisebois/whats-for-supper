using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class RecipeBrowsePagingTests
{
    private sealed class CommandLog : DbCommandInterceptor
    {
        public List<string> Commands { get; } = [];

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Commands.Add(command.CommandText);
            return ValueTask.FromResult(result);
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("explore")]
    [InlineData("alphabetical")]
    public async Task Browse_PagesReadContentOnlyForTheRecipesReturned(string? order)
    {
        var database = $"browse_{Guid.NewGuid():N}";
        try
        {
            var log = new CommandLog();
            await using var db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>()
                .UseTestDatabase(database).AddInterceptors(log).Options);
            var start = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
            var recipes = Enumerable.Range(1, 5)
                .Select(i => new Recipe { Id = Guid.NewGuid(), Name = $"Dish {i}", CreatedAt = start.AddDays(i), IsDiscoverable = true })
                .ToList();
            db.Recipes.AddRange(recipes);
            await db.SaveChangesAsync();

            var clock = new SystemClock();
            var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build();
            var calendar = new DeploymentCalendar(configuration);
            var service = new RecipeSearchBrowseService(
                clock,
                TestHistoricalInterest.Create(db, clock, calendar),
                TestAgentSuggestions.Create(db, clock),
                db,
                new RecipeSearchContinuationStore(clock),
                calendar,
                null);
            var query = db.Recipes.AsNoTracking();
            log.Commands.Clear();

            var response = order is null
                ? await service.BrowseAsync(query, new RecipeSearchFiltersDto(), "default", 2, "f", null, default)
                : await service.FilterOnlyAsync(query, new RecipeSearchFiltersDto(), 2, "f", default, normalizedOrder: order);
            var seen = response.Results.Select(result => result.Id).ToList();
            while (response.NextCursor is { } cursor)
            {
                response = await service.ContinueAsync(cursor, "f", query, 2, default);
                seen.AddRange(response.Results.Select(result => result.Id));
            }

            var expected = order == "alphabetical" ? recipes : recipes.AsEnumerable().Reverse();
            Assert.Equal(expected.Select(recipe => recipe.Id), seen);
            Assert.All(
                log.Commands.Where(sql => sql.Contains(".description", StringComparison.Ordinal)),
                sql => Assert.True(sql.Contains("LIMIT", StringComparison.Ordinal) || sql.Contains("= ANY", StringComparison.Ordinal), sql));
        }
        finally
        {
            PostgresTestDatabase.Release(database);
        }
    }
}
