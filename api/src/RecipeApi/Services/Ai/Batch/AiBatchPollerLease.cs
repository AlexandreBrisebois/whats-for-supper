using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;

namespace RecipeApi.Services.Ai.Batch;

internal static class AiBatchPollerLease
{
    public static async Task<IAsyncDisposable?> TryEnterAsync(RecipeDbContext db, CancellationToken ct)
    {
        var settings = new NpgsqlConnectionStringBuilder(db.Database.GetConnectionString()) { Pooling = false };
        var connection = new NpgsqlConnection(settings.ConnectionString);
        var acquired = false;
        try
        {
            await connection.OpenAsync(ct);
            await using var command = new NpgsqlCommand("SELECT pg_try_advisory_lock(hashtextextended('ai-batch-poller', 0))", connection);
            acquired = await command.ExecuteScalarAsync(ct) is true;
            return acquired ? connection : null;
        }
        finally { if (!acquired) await connection.DisposeAsync(); }
    }
}
