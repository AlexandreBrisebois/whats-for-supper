using System.Diagnostics.CodeAnalysis;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace RecipeApi.Tests.Infrastructure;

internal static class PostgresScript
{
    private static void ValidateIdentifier(string identifier)
    {
        if (string.IsNullOrEmpty(identifier) || identifier.Any(c => c is not ((>= 'a' and <= 'z') or (>= 'A' and <= 'Z') or (>= '0' and <= '9') or '_')))
            throw new ArgumentException($"Invalid SQL identifier '{identifier}'.", nameof(identifier));
    }

    // A maintained SQL file is literal SQL, including regex braces; EF's
    // ExecuteSqlRaw overload applies composite formatting to parameter syntax.
    [SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "Test helper executes static or repository-owned DDL/migration scripts.")]
    internal static async Task ExecuteAsync(DbContext db, string sql)
    {
        var shouldClose = db.Database.GetDbConnection().State != System.Data.ConnectionState.Open;
        if (shouldClose)
            await db.Database.OpenConnectionAsync();
        try
        {
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.CommandText = sql;
            command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            await command.ExecuteNonQueryAsync();
        }
        finally
        {
            if (shouldClose)
                await db.Database.CloseConnectionAsync();
        }
    }

    [SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "Test helper executes static or repository-owned DDL/migration scripts.")]
    internal static async Task ExecuteAsync(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    internal static string ReadDatabaseSql(string fileName)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", fileName))
            && !File.Exists(Path.Combine(root.FullName, "api", "database", fileName)))
        {
            root = root.Parent;
        }

        if (root is null)
            throw new FileNotFoundException($"Could not find database/{fileName} above the test binaries.");

        var direct = Path.Combine(root.FullName, "database", fileName);
        return File.ReadAllText(File.Exists(direct) ? direct : Path.Combine(root.FullName, "api", "database", fileName));
    }

    internal static Task ApplySchemaAsync(NpgsqlConnection connection) =>
        ExecuteAsync(connection, ReadDatabaseSql("schema.sql"));

    [SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "Database name is validated to [A-Za-z0-9_]+ before DDL execution in isolated test fixtures.")]
    internal static async Task CreateDatabaseAsync(NpgsqlConnection admin, string database)
    {
        ValidateIdentifier(database);
        await using var command = new NpgsqlCommand($"CREATE DATABASE {database}", admin);
        await command.ExecuteNonQueryAsync();
    }

    [SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "Database name is validated to [A-Za-z0-9_]+ before DDL execution in isolated test fixtures.")]
    internal static async Task DropDatabaseAsync(NpgsqlConnection admin, string database)
    {
        ValidateIdentifier(database);
        await using var command = new NpgsqlCommand($"DROP DATABASE IF EXISTS {database} WITH (FORCE)", admin);
        await command.ExecuteNonQueryAsync();
    }
}
