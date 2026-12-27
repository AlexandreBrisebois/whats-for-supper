using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services;

internal sealed record RankedRecipe(
    Recipe Recipe,
    double Score,
    List<RecipeSearchReasonDto> Reasons,
    IReadOnlyDictionary<string, double>? ScoreComponents = null);

internal sealed record SearchIndexCoverage(
    int EligibleRecipeCount,
    int ReadyDocumentCount,
    int ReadyEmbeddingCount);

public static class RecipeSearchRanking
{
    internal static string CreateContinuationFingerprint(
        RecipeSearchRequestDto dto,
        string query,
        IReadOnlyCollection<string> concepts,
        string searchMode,
        RecipeSearchPredicate.NormalizedFilters filters,
        string? normalizedOrder = null)
    {
        var serialized = JsonSerializer.Serialize(new
        {
            searchMode,
            query,
            concepts,
            filters,
            order = normalizedOrder,
            dto.WeekOffset,
            dto.DayIndex
        }, JsonDefaults.CamelCase);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(serialized)));
    }

    internal static string ClassifySearchMode(
        string query,
        IReadOnlyCollection<string> concepts,
        bool hasEffectiveFilters)
    {
        return !string.IsNullOrWhiteSpace(query) || concepts.Count > 0 || hasEffectiveFilters
            ? "explicit"
            : "discovery";
    }

    internal static string[] NormalizeConcepts(IEnumerable<string>? concepts) => concepts?
        .Where(concept => !string.IsNullOrWhiteSpace(concept))
        .Select(concept => concept.Trim())
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray() ?? [];

    internal static string CreateSemanticQuery(string query, IEnumerable<string> concepts) => string.Join(
        " ",
        new[] { query }.Concat(concepts).Where(value => !string.IsNullOrWhiteSpace(value)));

    internal static List<RankedRecipe> BuildDefaultCandidates(List<Recipe> recipes) =>
        recipes
            .Select(recipe => new RankedRecipe(
                recipe,
                0,
                [new RecipeSearchReasonDto
                {
                    Source = "name-match",
                    Label = "Ready to revisit from your library"
                }]))
            .ToList();

    internal static List<RecipeSearchReasonDto> BuildLexicalReasons(Recipe recipe, string query)
    {
        if (string.IsNullOrWhiteSpace(query))
            return [new RecipeSearchReasonDto { Source = "name-match", Label = "Matches your filters" }];

        var nameMatch = new RecipeSearchReasonDto { Source = "name-match", Label = "Matches your search" };
        var patterns = IngredientOverlapScorer.ExtractQueryTerms(query)
            .SelectMany(term => new[] { term, IngredientOverlapScorer.NormalizeInflection(term) })
            .Select(IngredientOverlapScorer.BuildAccentInsensitiveRegex)
            .ToArray();
        bool Mentions(string? text) => Normalize(text) is var normalized
            && patterns.Any(pattern => Regex.IsMatch(normalized, pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant));

        if (!Mentions(recipe.Notes)) return [nameMatch];

        var notesMatch = new RecipeSearchReasonDto { Source = "notes-match", Label = "Your notes mention this" };
        return Mentions(recipe.Name) ? [nameMatch, notesMatch] : [notesMatch];
    }

    internal static List<RankedRecipe> OrderStrictCandidates(
        List<RankedRecipe> candidates,
        string searchMode,
        RecipeSearchFiltersDto filters,
        string? normalizedOrder = null)
    {
        _ = searchMode;
        if (normalizedOrder == "alphabetical")
        {
            return candidates
                .OrderBy(candidate => Normalize(candidate.Recipe.Name), StringComparer.Ordinal)
                .ThenBy(candidate => candidate.Recipe.Id)
                .ToList();
        }

        var ordered = candidates.OrderByDescending(candidate => candidate.Score);
        return (filters.NotCookedInLongTime == true
                ? ordered.ThenBy(candidate => candidate.Recipe.LastCookedDate)
                : ordered.ThenByDescending(candidate => candidate.Recipe.CreatedAt))
            .ThenBy(candidate => Normalize(candidate.Recipe.Name), StringComparer.Ordinal)
            .ToList();
    }

    internal static RecipeSearchResultDto MapResult(
        RankedRecipe candidate,
        IReadOnlyDictionary<Guid, RecipeImportReportStatus> reportStatuses,
        bool isPromotionEligible = false)
    {
        var recipe = candidate.Recipe;
        return new RecipeSearchResultDto
        {
            Id = recipe.Id,
            Name = recipe.Name,
            Description = recipe.Description,
            Score = candidate.Score,
            ImageUrl = $"/api/recipes/{recipe.Id}/hero",
            TotalTime = recipe.TotalTime,
            Rating = (int)recipe.Rating,
            IsDiscoverable = recipe.IsDiscoverable,
            Notes = recipe.Notes,
            Reasons = candidate.Reasons,
            ImportIssueStatus = reportStatuses.TryGetValue(recipe.Id, out var status)
                ? status switch
                {
                    RecipeImportReportStatus.ReadyToReview => "readyToReview",
                    RecipeImportReportStatus.DuplicateDetected => "duplicateDetected",
                    _ => "reported"
                }
                : null,
            IsPromotionEligible = isPromotionEligible
        };
    }

    internal static string Normalize(string? value) => RecipeSearchDocumentBuilder.Normalize(value) ?? string.Empty;

    internal static List<RankedRecipe> ApplyIngredientOverlapScoring(List<RankedRecipe> candidates, string query)
    {
        if (IngredientOverlapScorer.ExtractQueryTerms(query).Count < 2)
            return candidates;

        return candidates
            .Select(candidate =>
            {
                var overlap = IngredientOverlapScorer.Score(
                    query,
                    candidate.Recipe.Name,
                    RecipeMapper.GetUnscaledIngredientLines(candidate.Recipe));
                return candidate with
                {
                    Score = candidate.Score + overlap.Boost,
                    ScoreComponents = WithComponents(
                        candidate.ScoreComponents,
                        ("retrieval.ingredient_overlap.matched", overlap.MatchedTerms),
                        ("retrieval.ingredient_overlap.total", overlap.TotalTerms),
                        ("retrieval.ingredient_overlap.boost", overlap.Boost))
                };
            })
            .ToList();
    }

    internal static string GetLatencyPopulation(string resultPath) => resultPath switch
    {
        "hybrid" => "hybrid",
        "fallback-lexical" => "semantic-failure-fallback",
        _ => "lexical-only"
    };

    internal static string GetTelemetryPath(string resultPath) => resultPath switch
    {
        "lexical-only" => "lexical",
        _ => resultPath
    };

    internal static List<RankedRecipe> MergeCandidates(
        List<RankedRecipe> lexical,
        List<RankedRecipe> vector,
        RecipeSemanticSearchOptions semanticOptions)
    {
        var all = new Dictionary<Guid, RankedRecipe>();

        foreach (var l in lexical)
        {
            var normalized = NormalizeLexicalScore(l.Score);
            all[l.Recipe.Id] = l with { Score = normalized * semanticOptions.LexicalWeight, ScoreComponents = WithComponents(l.ScoreComponents, ("retrieval.lexical.normalized", normalized), ("retrieval.lexical.weighted", normalized * semanticOptions.LexicalWeight)) };
        }

        foreach (var v in vector)
        {
            if (all.TryGetValue(v.Recipe.Id, out var existing))
            {
                var mergedReasons = existing.Reasons.ToList();
                if (!mergedReasons.Any(r => r.Source == "semantic-match"))
                    mergedReasons.AddRange(v.Reasons);

                all[v.Recipe.Id] = existing with
                {
                    Score = existing.Score + (NormalizeSemanticScore(v.Score) * semanticOptions.SemanticWeight),
                    Reasons = mergedReasons,
                    ScoreComponents = WithComponents(existing.ScoreComponents, ("retrieval.semantic.raw", v.Score), ("retrieval.semantic.normalized", NormalizeSemanticScore(v.Score)), ("retrieval.semantic.weighted", NormalizeSemanticScore(v.Score) * semanticOptions.SemanticWeight))
                };
            }
            else
            {
                var normalized = NormalizeSemanticScore(v.Score);
                all[v.Recipe.Id] = v with { Score = normalized * semanticOptions.SemanticWeight, ScoreComponents = WithComponents(v.ScoreComponents, ("retrieval.semantic.normalized", normalized), ("retrieval.semantic.weighted", normalized * semanticOptions.SemanticWeight)) };
            }
        }

        return all.Values.ToList();
    }

    internal static double NormalizeLexicalScore(double score) => Math.Clamp(score, 0, 1);
    internal static double NormalizeSemanticScore(double score) => Math.Clamp((score + 1) / 2, 0, 1);

    internal static IReadOnlyDictionary<string, double> WithComponents(IReadOnlyDictionary<string, double>? current, params (string Name, double Value)[] additions)
    {
        var components = current is null ? new Dictionary<string, double>() : new Dictionary<string, double>(current);
        foreach (var (name, value) in additions) components[name] = value;
        return components;
    }
}
