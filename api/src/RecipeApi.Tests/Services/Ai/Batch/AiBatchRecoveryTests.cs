using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchRecoveryTests
{
    [Fact]
    public async Task DemoInventory_ClassifiesEveryTable()
    {
        await using var db = TestDbContextFactory.Create();
        await using var connection = new NpgsqlConnection(db.Database.GetConnectionString());
        await connection.OpenAsync();

        await RecoveryDemoBaselineCoordinator.ValidateDemoInventoryAsync(connection, CancellationToken.None);
    }
}
