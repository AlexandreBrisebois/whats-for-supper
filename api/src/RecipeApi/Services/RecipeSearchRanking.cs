using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal sealed record BrowseRankedRecipe(
    Recipe Recipe,
    int Affinity,
    DateOnly? AffinityLastCookedOn,
    bool IsPromotionEligible,
    bool IsCalendarEligible);

internal sealed record RankedRecipe(
    Recipe Recipe,
    double Score,
    List<RecipeSearchReasonDto> Reasons,
    IReadOnlyDictionary<string, double>? ScoreComponents = null);

internal sealed record SearchIndexCoverage(
    int EligibleRecipeCount,
    int ReadyDocumentCount,
    int ReadyEmbeddingCount);

/// <summary>
/// Pure ranking, scoring, similarity, continuation fingerprinting, and DTO projection helpers for recipe search.
/// </summary>
public static class RecipeSearchRanking
{
    internal static string CreateContinuationFingerprint(
        RecipeSearchRequestDto dto,
        string query,
        IReadOnlyCollection<string> concepts,
        string searchMode,
        RecipeSearchPredicate.CanonicalFilters filters)
    {
        var serialized = JsonSerializer.Serialize(new
        {
            searchMode,
            query,
            concepts,
            filters,
            dto.SimilarToRecipeId,
            dto.WeekOffset,
            dto.DayIndex
        }, JsonDefaults.CamelCase);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(serialized)));
    }

    internal static string ClassifySearchMode(
        Guid? similarToRecipeId,
        string query,
        IReadOnlyCollection<string> concepts,
        bool hasEffectiveFilters)
    {
        if (similarToRecipeId is not null) return "similar";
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

    internal static List<RankedRecipe> OrderStrictCandidates(
        List<RankedRecipe> candidates,
        string searchMode,
        RecipeSearchFiltersDto filters)
    {
        if (searchMode == "similar")
            return candidates
                .OrderByDescending(candidate => candidate.Score)
                .ThenByDescending(candidate => candidate.Recipe.CreatedAt)
                .ThenBy(candidate => Normalize(candidate.Recipe.Name), StringComparer.Ordinal)
                .ToList();

        var ordered = candidates.OrderByDescending(candidate => candidate.Score);
        return (filters.NotCookedInLongTime == true
                ? ordered.ThenBy(candidate => candidate.Recipe.LastCookedDate)
                : ordered.ThenByDescending(candidate => candidate.Recipe.CreatedAt))
            .ThenBy(candidate => Normalize(candidate.Recipe.Name), StringComparer.Ordinal)
            .ToList();
    }

    internal static (RankedRecipe? TopPick, List<RankedRecipe> Alternatives) SelectStrictTopPick(
        List<RankedRecipe> candidates,
        IReadOnlyDictionary<Guid, RecipeImportReportStatus> reportStatuses,
        bool reviewFilterActive)
    {
        var first = candidates.FirstOrDefault();
        if (reviewFilterActive || first is null || reportStatuses.ContainsKey(first.Recipe.Id))
            return (null, candidates);

        return (first, candidates.Skip(1).ToList());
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
                ? status == RecipeImportReportStatus.ReadyToReview ? "readyToReview" : "reported"
                : null,
            IsPromotionEligible = isPromotionEligible
        };
    }

    internal static string Normalize(string? value) => RecipeSearchDocumentBuilder.Normalize(value) ?? string.Empty;

    internal static RankedRecipe ToSimilarRankedRecipe(
        Recipe recipe,
        RecipeSimilarityInput source,
        double semanticScore,
        RecipeSimilarityScorer scorer,
        string reasonSource)
    {
        var score = scorer.Score(source, ToSimilarityInput(recipe), semanticScore);
        return new RankedRecipe(
            recipe,
            score.Total,
            [new RecipeSearchReasonDto { Source = reasonSource, Label = "Similar to original" }],
            new Dictionary<string, double>
            {
                ["similarity.total"] = score.Total,
                ["similarity.semantic"] = score.Semantic,
                ["similarity.ingredients"] = score.Ingredients,
                ["similarity.cuisine"] = score.Cuisine,
                ["similarity.meal-types"] = score.MealTypes,
                ["similarity.vegetarian"] = score.VegetarianCompatibility,
                ["similarity.preparation-time"] = score.PreparationTime
            });
    }

    internal static RecipeSimilarityInput ToSimilarityInput(Recipe recipe) => new(
        recipe.Ingredients,
        recipe.CuisineType,
        recipe.MealTypes,
        recipe.IsVegetarian,
        recipe.TotalTime);

    internal static string BuildSimilarLexicalQuery(Recipe source)
    {
        var terms = new List<string>();
        Add(source.Name);
        foreach (var ingredient in RecipeSearchDocumentBuilder.ReadIngredients(source.Ingredients).Take(12)) Add(ingredient);
        Add(source.CuisineType);
        foreach (var mealType in (source.MealTypes ?? []).Take(6)) Add(mealType);

        var compact = string.Join(' ', terms.Distinct(StringComparer.Ordinal).Take(20)).Trim();
        return compact.Length <= 300 ? compact : compact[..300];

        void Add(string? value)
        {
            var normalized = RecipeSearchDocumentBuilder.Normalize(value);
            if (normalized is not null) terms.Add(normalized);
        }
    }

    internal static List<RankedRecipe> ApplyIngredientOverlapScoring(List<RankedRecipe> candidates, string query)
    {
        if (IngredientOverlapScorer.ExtractQueryTerms(query).Count < 2)
            return candidates;

        return candidates
            .Select(candidate =>
            {
                var overlap = IngredientOverlapScorer.Score(query, candidate.Recipe.Name, candidate.Recipe.Ingredients);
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

    internal static List<RankedRecipe> BuildInMemoryTestCandidates(
        IEnumerable<Recipe> recipes,
        string query,
        bool prioritizeMultiTermMatches = true)
    {
        var normalizedQuery = Normalize(query);
        return recipes
            .Select(recipe =>
            {
                var normalizedName = Normalize(recipe.Name);
                var normalizedNotes = Normalize(recipe.Notes);
                var normalizedDocument = Normalize($"{recipe.Name}. {recipe.Description}. {recipe.Ingredients}. {recipe.Notes}.");
                var nameScore = TrigramSimilarity(normalizedQuery, normalizedName);
                var notesScore = TrigramSimilarity(normalizedQuery, normalizedNotes);
                var score = Math.Max(nameScore, Math.Max(notesScore, TrigramSimilarity(normalizedQuery, normalizedDocument)));
                var reasons = new List<RecipeSearchReasonDto>();
                if (nameScore >= 0.3)
                    reasons.Add(new RecipeSearchReasonDto { Source = "name-match", Label = "Name matches your search" });
                if (notesScore >= 0.3)
                {
                    score += 0.10;
                    reasons.Add(new RecipeSearchReasonDto { Source = "notes-match", Label = "Your notes mention this" });
                }
                if (reasons.Count == 0)
                    reasons.Add(new RecipeSearchReasonDto { Source = "name-match", Label = "Matches your search" });
                var overlap = prioritizeMultiTermMatches
                    ? IngredientOverlapScorer.Score(query, recipe.Name, recipe.Ingredients)
                    : null;
                return new
                {
                    Candidate = new RankedRecipe(recipe, score, reasons, new Dictionary<string, double> { ["retrieval.lexical.raw"] = score }),
                    Overlap = overlap
                };
            })
            .Where(item => item.Candidate.Score >= 0.15 || (item.Overlap is { IsActive: true, MatchedTerms: > 0 }))
            .OrderByDescending(item => item.Overlap?.MatchedTerms ?? 0)
            .ThenByDescending(item => item.Candidate.Score)
            .ThenByDescending(item => item.Candidate.Recipe.CreatedAt)
            .Select(item => item.Candidate)
            .ToList();
    }

    internal static double TrigramSimilarity(string left, string right)
    {
        if (string.IsNullOrWhiteSpace(left) || string.IsNullOrWhiteSpace(right)) return 0;
        if (right.Contains(left, StringComparison.Ordinal)) return 1;
        var leftTrigrams = BuildTrigrams(left);
        var rightTrigrams = BuildTrigrams(right);
        return leftTrigrams.Count == 0 || rightTrigrams.Count == 0
            ? 0
            : (2d * leftTrigrams.Intersect(rightTrigrams).Count()) / (leftTrigrams.Count + rightTrigrams.Count);
    }

    internal static HashSet<string> BuildTrigrams(string value)
    {
        var padded = $"  {value}  ";
        var trigrams = new HashSet<string>();
        for (var index = 0; index <= padded.Length - 3; index++) trigrams.Add(padded.Substring(index, 3));
        return trigrams;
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

    // Lexical similarity is already a 0-1 score. Cosine similarity is -1 to 1;
    // map it to the same 0-1 fusion scale before applying configured weights.
    internal static double NormalizeLexicalScore(double score) => Math.Clamp(score, 0, 1);
    internal static double NormalizeSemanticScore(double score) => Math.Clamp((score + 1) / 2, 0, 1);

    internal static IReadOnlyDictionary<string, double> WithComponents(IReadOnlyDictionary<string, double>? current, params (string Name, double Value)[] additions)
    {
        var components = current is null ? new Dictionary<string, double>() : new Dictionary<string, double>(current);
        foreach (var (name, value) in additions) components[name] = value;
        return components;
    }
}
