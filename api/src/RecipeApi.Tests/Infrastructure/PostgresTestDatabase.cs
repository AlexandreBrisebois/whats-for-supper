using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>
/// Gives each test its own PostgreSQL database, cloned from one template built from schema.sql.
/// </summary>
public static class PostgresTestDatabase
{
    private static readonly ConcurrentDictionary<string, Lazy<string>> Databases = new(StringComparer.Ordinal);
    private static readonly Lazy<string> Template = new(CreateTemplate);
    private static readonly ConcurrentQueue<string> Created = new();
    private const int Retained = 400;

    /// <summary>Points the context at the database for <paramref name="name"/>; one name is one database.</summary>
    public static DbContextOptionsBuilder UseTestDatabase(this DbContextOptionsBuilder options, string name) =>
        options.UseNpgsql(ConnectionString(name));

    /// <inheritdoc cref="UseTestDatabase(DbContextOptionsBuilder, string)"/>
    public static DbContextOptionsBuilder<TContext> UseTestDatabase<TContext>(this DbContextOptionsBuilder<TContext> options, string name)
        where TContext : DbContext =>
        (DbContextOptionsBuilder<TContext>)options.UseNpgsql(ConnectionString(name));

    public static string ConnectionString(string name) =>
        Databases.GetOrAdd(name, _ => new Lazy<string>(Clone)).Value;

    /// <summary>Drops the database for <paramref name="name"/> once its owner is finished with it.</summary>
    public static void Release(string name)
    {
        if (Databases.TryRemove(name, out var database) && database.IsValueCreated)
            Execute(Admin().ConnectionString, $"DROP DATABASE IF EXISTS \"{new NpgsqlConnectionStringBuilder(database.Value).Database}\" WITH (FORCE)");
    }

    private static NpgsqlConnectionStringBuilder Admin() => new(
        Environment.GetEnvironmentVariable("WFS_TEST_FIXTURE_CONNECTION")
        ?? Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")
        ?? throw new InvalidOperationException("API tests need PostgreSQL. Run them with `task test:api`."))
    { Pooling = false, IncludeErrorDetail = true };

    private static string Clone()
    {
        var database = $"wfs_test_{Guid.NewGuid():N}";
        Execute(Admin().ConnectionString, $"CREATE DATABASE \"{database}\" TEMPLATE \"{Template.Value}\"");
        Created.Enqueue(database);
        // Tests do not hand databases back, so the oldest ones are reclaimed to bound disk use.
        if (Created.Count > Retained && Created.TryDequeue(out var oldest))
            Execute(Admin().ConnectionString, $"DROP DATABASE IF EXISTS \"{oldest}\" WITH (FORCE)");
        var settings = Admin();
        settings.Database = database;
        // Reuse a database's few connections: opening one per query exhausts ephemeral ports behind
        // a published Docker port. Idle ones close quickly because there are thousands of databases.
        settings.Pooling = true;
        settings.ConnectionIdleLifetime = 2;
        settings.ConnectionPruningInterval = 1;
        return settings.ConnectionString;
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "The only interpolated value is a hex digest of schema.sql.")]
    private static string CreateTemplate()
    {
        var schema = File.ReadAllText(SchemaPath());
        var template = "wfs_template_" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(schema)))[..16];

        using var admin = new NpgsqlConnection(Admin().ConnectionString);
        admin.Open();
        // One test process builds the template; others wait for it.
        Execute(admin, $"SELECT pg_advisory_lock(hashtext('{template}'))");
        using (var exists = new NpgsqlCommand($"SELECT 1 FROM pg_database WHERE datname = '{template}' AND datistemplate", admin))
        {
            if (exists.ExecuteScalar() is not null) return template;
        }

        Execute(admin, $"DROP DATABASE IF EXISTS \"{template}\"");
        Execute(admin, $"CREATE DATABASE \"{template}\"");
        var settings = Admin();
        settings.Database = template;
        Execute(settings.ConnectionString, schema);
        Execute(admin, $"ALTER DATABASE \"{template}\" IS_TEMPLATE true");
        return template;
    }

    private static string SchemaPath()
    {
        for (var root = new DirectoryInfo(AppContext.BaseDirectory); root is not null; root = root.Parent)
        {
            var candidate = Path.Combine(root.FullName, "database", "schema.sql");
            if (File.Exists(candidate)) return candidate;
        }

        throw new FileNotFoundException("database/schema.sql was not found above the test output.");
    }

    private static void Execute(string connectionString, string sql)
    {
        using var connection = new NpgsqlConnection(connectionString);
        connection.Open();
        Execute(connection, sql);
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
        Justification = "Test infrastructure runs repository DDL and generated identifiers.")]
    private static void Execute(NpgsqlConnection connection, string sql)
    {
        using var command = new NpgsqlCommand(sql, connection);
        command.ExecuteNonQuery();
    }
}
