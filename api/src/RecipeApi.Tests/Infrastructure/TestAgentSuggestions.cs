using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

internal static class TestAgentSuggestions
{
    public static AgentSuggestionService Create(RecipeDbContext db, IClock clock, IScheduleEventPublisher? publisher = null)
        => new(db, clock, publisher ?? new Mock<IScheduleEventPublisher>().Object, NullLogger<AgentSuggestionService>.Instance);
}
