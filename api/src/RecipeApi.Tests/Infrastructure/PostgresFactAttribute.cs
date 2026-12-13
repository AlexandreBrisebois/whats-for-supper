using Xunit;

namespace RecipeApi.Tests.Infrastructure;

public class PostgresFactAttribute : FactAttribute
{
    public PostgresFactAttribute() => Skip = PostgresRequirement.SkipReason;
}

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
