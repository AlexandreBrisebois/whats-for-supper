using System.Data;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using RecipeApi.Data;

namespace RecipeApi.Services;

/// <summary>
/// Persisted monotonic household schedule revision clock.
/// Every schedule, slot, plan, servings, and grocery write transaction calls
/// <see cref="BumpAsync"/> as its final SQL statement immediately before commit,
/// preventing AB-BA lock-order deadlocks. Pure schedule reads call <see cref="ReadAsync"/>
/// inside their repeatable-read snapshot without acquiring write locks.
/// </summary>
public static class ScheduleRevisionClock
{
    public static async Task<long> ReadAsync(RecipeDbContext db, CancellationToken ct = default)
    {
        var state = await db.ScheduleRevisionStates.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == 1, ct);
        return state?.Revision ?? 0L;
    }

    public static async Task<long> BumpAsync(RecipeDbContext db, CancellationToken ct = default)
    {
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere)
            await db.Database.OpenConnectionAsync(ct);
        try
        {
            await using var command = connection.CreateCommand();
            command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            command.CommandText = """
                INSERT INTO schedule_revision_state (id, revision) VALUES (1, 1)
                ON CONFLICT (id) DO UPDATE SET revision = schedule_revision_state.revision + 1
                RETURNING revision
                """;
            var result = await command.ExecuteScalarAsync(ct);
            return Convert.ToInt64(result, CultureInfo.InvariantCulture);
        }
        finally
        {
            if (openedHere)
                await db.Database.CloseConnectionAsync();
        }
    }
}
