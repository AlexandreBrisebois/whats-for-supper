using Xunit;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>Runs only when an isolated PostgreSQL admin connection is configured.</summary>
public class PostgresFactAttribute : FactAttribute
{
    public PostgresFactAttribute() => Skip = PostgresRequirement.SkipReason;
}

/// <summary>Theory form of <see cref="PostgresFactAttribute"/>.</summary>
public sealed class PostgresTheoryAttribute : TheoryAttribute
{
    public PostgresTheoryAttribute() => Skip = PostgresRequirement.SkipReason;
}

internal static class PostgresRequirement
{
    internal static string? SkipReason =>
        string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION"))
            ? "Set WFS_TEST_POSTGRES_CONNECTION to an isolated PostgreSQL admin connection."
            : null;
}
