using System.Data;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using RecipeApi.Data;
using RecipeApi.Models;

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
    private static readonly object InMemoryLock = new();

    public static async Task<long> ReadAsync(RecipeDbContext db, CancellationToken ct = default)
    {
        if (!db.Database.IsRelational())
        {
            lock (InMemoryLock)
            {
                return db.ScheduleRevisionStates.AsNoTracking()
                    .SingleOrDefault(x => x.Id == 1)?.Revision ?? 0L;
            }
        }

        var state = await db.ScheduleRevisionStates.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == 1, ct);
        return state?.Revision ?? 0L;
    }

    public static async Task<long> BumpAsync(RecipeDbContext db, CancellationToken ct = default)
    {
        if (db.Database.IsNpgsql())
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

        lock (InMemoryLock)
        {
            var state = db.ScheduleRevisionStates.SingleOrDefault(x => x.Id == 1);
            if (state is null)
            {
                state = new ScheduleRevisionState { Id = 1, Revision = 1 };
                db.ScheduleRevisionStates.Add(state);
            }
            else
            {
                state.Revision++;
            }

            db.SaveChanges();
            return state.Revision;
        }
    }
}
