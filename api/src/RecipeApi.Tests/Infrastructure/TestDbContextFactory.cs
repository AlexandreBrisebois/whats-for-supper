using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;

namespace RecipeApi.Tests.Infrastructure;

public static class TestDbContextFactory
{
    public static RecipeDbContext Create()
    {
        var options = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase(Guid.NewGuid().ToString())
            .Options;

        return new RecipeDbContext(options);
    }
}
