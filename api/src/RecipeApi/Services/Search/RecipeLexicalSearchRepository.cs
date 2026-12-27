using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using System.Text.RegularExpressions;

namespace RecipeApi.Services;

public sealed class RecipeLexicalSearchRepository(RecipeDbContext db, IClock clock, GoToService? goToService = null)
{
    public async Task<IReadOnlyList<RecipeLexicalCandidate>> SearchAsync(
        string query,
        RecipeSearchFiltersDto filters,
        int candidateLimit,
        Guid? excludedRecipeId = null,
        CancellationToken ct = default,
        Guid[]? gotoRecipeIds = null,
        bool prioritizeMultiTermMatches = true,
        string[]? focuses = null)
    {
        var trimmedQuery = query?.Trim() ?? string.Empty;
        var hasFocuses = focuses is { Length: > 0 };
        if (string.IsNullOrWhiteSpace(trimmedQuery) && !hasFocuses)
        {
            throw new ArgumentException("Value cannot be null or whitespace.", nameof(query));
        }

        var parameters = new List<NpgsqlParameter>
        {
            new("candidateLimit", candidateLimit),
            new("excludedRecipeId", (object?)excludedRecipeId ?? DBNull.Value)
        };
        if (filters.GotoOnly == true && gotoRecipeIds is null)
            gotoRecipeIds = await (goToService ?? new GoToService(clock, db, Microsoft.Extensions.Logging.Abstractions.NullLogger<GoToService>.Instance)).GetConfiguredRecipeIdsAsync();
        var hardFilters = RecipeSearchPredicate.BuildSql(filters, parameters, clock.UtcNow, gotoRecipeIds, focuses);

        if (string.IsNullOrWhiteSpace(trimmedQuery))
        {
            var focusOnlySql = $"""
                SELECT d.recipe_id AS "RecipeId", 0.0::double precision AS "Score"
                FROM recipe_search_documents d
                INNER JOIN recipes r ON r.id = d.recipe_id
                WHERE r.deleted_at IS NULL
                  AND r.is_ready = TRUE
                  AND d.index_status = 'ready'
                  AND d.document_text <> ''
                  AND (@excludedRecipeId::uuid IS NULL OR d.recipe_id <> @excludedRecipeId){hardFilters}
                ORDER BY r.created_at DESC, d.recipe_id
                LIMIT @candidateLimit
                """;

            return await db.Database.SqlQueryRaw<RecipeLexicalCandidate>(focusOnlySql, parameters.Cast<object>().ToArray())
                .ToListAsync(ct);
        }

        parameters.Add(new NpgsqlParameter("query", trimmedQuery));
        var matchPredicates = new List<string>();
        AddPattern("phrase", trimmedQuery);

        var meaningfulTerms = IngredientOverlapScorer.ExtractQueryTerms(trimmedQuery);
        string orderBy;

        if (prioritizeMultiTermMatches && meaningfulTerms.Count >= 2)
        {
            var termPredicates = new List<string>(meaningfulTerms.Count);
            for (var index = 0; index < meaningfulTerms.Count; index++)
            {
                var term = meaningfulTerms[index];
                var stem = IngredientOverlapScorer.NormalizeInflection(term);
                var termParam = $"term{index}";
                string termPredicate;

                if (!string.Equals(stem, term, StringComparison.Ordinal) &&
                    !term.Contains(stem, StringComparison.Ordinal))
                {
                    var stemParam = $"stem{index}";
                    parameters.Add(new NpgsqlParameter(termParam, IngredientOverlapScorer.BuildAccentInsensitiveRegex(term)));
                    parameters.Add(new NpgsqlParameter(stemParam, IngredientOverlapScorer.BuildAccentInsensitiveRegex(stem)));
                    termPredicate = $"(d.document_text ~* @{termParam} OR d.document_text ~* @{stemParam})";
                }
                else
                {
                    parameters.Add(new NpgsqlParameter(termParam, IngredientOverlapScorer.BuildAccentInsensitiveRegex(stem)));
                    termPredicate = $"d.document_text ~* @{termParam}";
                }

                termPredicates.Add(termPredicate);
                matchPredicates.Add(termPredicate);
            }

            var hitCountExpression = string.Join(" + ", termPredicates.Select(predicate => $"CASE WHEN {predicate} THEN 1 ELSE 0 END"));
            orderBy = $"({hitCountExpression}) DESC, word_similarity(@query, d.document_text) DESC, d.recipe_id";
        }
        else
        {
            foreach (var term in Regex.Matches(trimmedQuery, @"[\p{L}\p{N}]+")
                         .Select(match => match.Value)
                         .Distinct(StringComparer.OrdinalIgnoreCase)
                         .Where(term => !string.Equals(term, trimmedQuery, StringComparison.OrdinalIgnoreCase)))
                AddPattern("term" + matchPredicates.Count, term);

            foreach (var term in meaningfulTerms)
            {
                var name = "folded" + matchPredicates.Count;
                parameters.Add(new NpgsqlParameter(name, IngredientOverlapScorer.BuildAccentInsensitiveRegex(term)));
                matchPredicates.Add($"d.document_text ~* @{name}");
            }

            orderBy = "word_similarity(@query, d.document_text) DESC, d.recipe_id";
        }

        var matchPredicate = $"({string.Join(" OR ", matchPredicates)})";

        var sql = $"""
            SELECT d.recipe_id AS "RecipeId", word_similarity(@query, d.document_text) AS "Score"
            FROM recipe_search_documents d
            INNER JOIN recipes r ON r.id = d.recipe_id
            WHERE r.deleted_at IS NULL
              AND r.is_ready = TRUE
              AND d.index_status = 'ready'
              AND d.document_text <> ''
              AND (@excludedRecipeId::uuid IS NULL OR d.recipe_id <> @excludedRecipeId)
              AND {matchPredicate}{hardFilters}
            ORDER BY {orderBy}
            LIMIT @candidateLimit
            """;

        return await db.Database.SqlQueryRaw<RecipeLexicalCandidate>(sql, parameters.Cast<object>().ToArray())
            .ToListAsync(ct);

        void AddPattern(string name, string value)
        {
            parameters.Add(new NpgsqlParameter(name, $"%{value}%"));
            matchPredicates.Add($"d.document_text ILIKE @{name}");
        }
    }
}

public sealed class RecipeLexicalCandidate
{
    public Guid RecipeId { get; init; }
    public double Score { get; init; }
}
