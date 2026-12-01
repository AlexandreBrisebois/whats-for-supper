using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

// Isolated disposable databases only; the supplied connection is used to create/drop them.
public class FamilyContrastPostgresTests
{
    [FamilyContrastPostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task InstallAndCompatibility_PersistContrastModeAndEnforceCheckConstraint(bool upgrade)
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        var database = $"wfs_contrast_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, database);
        try
        {
            settings.Database = database;
            await using var connection = new NpgsqlConnection(settings.ConnectionString);
            await connection.OpenAsync();

            var schema = ReadSql("schema.sql");
            if (upgrade)
            {
                schema = string.Join('\n', schema.Split('\n').Where(line => !line.Contains("contrast_mode", StringComparison.OrdinalIgnoreCase)));
            }
            await PostgresScript.ExecuteAsync(connection, schema);

            var existingId = Guid.NewGuid();
            await using (var insertCmd = new NpgsqlCommand("INSERT INTO family_members (id, name) VALUES (@id, 'PreExistingMember')", connection))
            {
                insertCmd.Parameters.AddWithValue("id", existingId);
                await insertCmd.ExecuteNonQueryAsync();
            }

            if (upgrade)
            {
                var compatibility = ReadSql("compatibility.sql");
                await PostgresScript.ExecuteAsync(connection, compatibility);
                // Idempotent second run must succeed cleanly without altering constraint.
                await PostgresScript.ExecuteAsync(connection, compatibility);
            }

            await using (var initialCmd = new NpgsqlCommand("SELECT contrast_mode FROM family_members WHERE id = @id", connection))
            {
                initialCmd.Parameters.AddWithValue("id", existingId);
                Assert.Equal(DBNull.Value, await initialCmd.ExecuteScalarAsync());
            }

            await using (var updateStandardCmd = new NpgsqlCommand("UPDATE family_members SET contrast_mode = 'standard' WHERE id = @id", connection))
            {
                updateStandardCmd.Parameters.AddWithValue("id", existingId);
                await updateStandardCmd.ExecuteNonQueryAsync();
            }
            await using (var selectStandardCmd = new NpgsqlCommand("SELECT contrast_mode FROM family_members WHERE id = @id", connection))
            {
                selectStandardCmd.Parameters.AddWithValue("id", existingId);
                Assert.Equal("standard", await selectStandardCmd.ExecuteScalarAsync());
            }

            await using (var updateHighCmd = new NpgsqlCommand("UPDATE family_members SET contrast_mode = 'high' WHERE id = @id", connection))
            {
                updateHighCmd.Parameters.AddWithValue("id", existingId);
                await updateHighCmd.ExecuteNonQueryAsync();
            }
            await using (var selectHighCmd = new NpgsqlCommand("SELECT contrast_mode FROM family_members WHERE id = @id", connection))
            {
                selectHighCmd.Parameters.AddWithValue("id", existingId);
                Assert.Equal("high", await selectHighCmd.ExecuteScalarAsync());
            }

            await using (var updateNullCmd = new NpgsqlCommand("UPDATE family_members SET contrast_mode = NULL WHERE id = @id", connection))
            {
                updateNullCmd.Parameters.AddWithValue("id", existingId);
                await updateNullCmd.ExecuteNonQueryAsync();
            }
            await using (var selectNullCmd = new NpgsqlCommand("SELECT contrast_mode FROM family_members WHERE id = @id", connection))
            {
                selectNullCmd.Parameters.AddWithValue("id", existingId);
                Assert.Equal(DBNull.Value, await selectNullCmd.ExecuteScalarAsync());
            }

            await using var invalidCmd = new NpgsqlCommand("UPDATE family_members SET contrast_mode = 'ultra' WHERE id = @id", connection);
            invalidCmd.Parameters.AddWithValue("id", existingId);
            var failure = await Assert.ThrowsAsync<PostgresException>(() => invalidCmd.ExecuteNonQueryAsync());
            Assert.Equal("23514", failure.SqlState);

            await using var db = new RecipeDbContext(
                new DbContextOptionsBuilder<RecipeDbContext>()
                    .UseNpgsql(settings.ConnectionString)
                    .Options);
            var efMemberId = Guid.NewGuid();
            db.FamilyMembers.Add(new FamilyMember
            {
                Id = efMemberId,
                Name = "EfContrastMember",
                ContrastMode = "high",
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow,
            });
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();

            var reloaded = await db.FamilyMembers.SingleAsync(m => m.Id == efMemberId);
            Assert.Equal("high", reloaded.ContrastMode);
            reloaded.ContrastMode = "standard";
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();
            Assert.Equal("standard", (await db.FamilyMembers.SingleAsync(m => m.Id == efMemberId)).ContrastMode);
            reloaded = await db.FamilyMembers.SingleAsync(m => m.Id == efMemberId);
            reloaded.ContrastMode = null;
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();
            Assert.Null((await db.FamilyMembers.SingleAsync(m => m.Id == efMemberId)).ContrastMode);
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(admin, database);
        }
    }

    private static string ReadSql(string name)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            var path = Path.Combine(directory.FullName, "api", "database", name);
            if (File.Exists(path)) return File.ReadAllText(path);
            directory = directory.Parent;
        }
        throw new FileNotFoundException(name);
    }

    public sealed class FamilyContrastPostgresTheoryAttribute : TheoryAttribute
    {
        public FamilyContrastPostgresTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")))
                Skip = "Set WFS_TEST_POSTGRES_CONNECTION to an isolated PostgreSQL test admin connection.";
        }
    }
}
