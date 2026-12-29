using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.AI;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Categorization;

public sealed record RecipeCategorizationResult(
    bool Succeeded,
    string? CuisineType,
    string[] MealTypes,
    bool? IsVegetarian,
    DateTimeOffset CategorizedAt,
    string[]? Focuses = null);

public sealed class RecipeCategorizer
{
    private readonly IChatClient _chatClient;
    private readonly VegetarianClassificationPolicy _vegetarianPolicy;
    private readonly DemoModeOptions _demoMode;
    private readonly IClock _clock;
    private readonly ILogger _logger;

    public RecipeCategorizer(
        [FromKeyedServices(AiChatClients.Lite)] IChatClient chatClient,
        VegetarianClassificationPolicy vegetarianPolicy,
        DemoModeOptions demoMode,
        IClock clock,
        ILogger<RecipeCategorizer> logger)
        : this(chatClient, vegetarianPolicy, demoMode, clock, (ILogger)logger)
    {
    }

    internal RecipeCategorizer(
        IChatClient chatClient,
        VegetarianClassificationPolicy vegetarianPolicy,
        DemoModeOptions demoMode,
        IClock clock,
        ILogger logger)
    {
        _chatClient = chatClient;
        _vegetarianPolicy = vegetarianPolicy;
        _demoMode = demoMode;
        _clock = clock;
        _logger = logger;
    }

    private static readonly Regex SidesRegex = new(
        @"\b(side|side-dish|accompagnement|accompagnements|gravy|dressing|condiment|dip|salsa|vinaigrette|pesto)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex ProteinRegex = new(
        @"(chicken|beef|pork|salmon)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly HashSet<string> EstablishedNonSideMealTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "Supper", "Lunch", "Breakfast", "Brunch", "Dessert"
    };

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed class LlmCategorizationResult
    {
        public string? CuisineType { get; set; }
        public string[]? MealTypes { get; set; }
        public string? PrimaryMealType { get; set; }
        public bool? IsVegetarian { get; set; }
        public string[]? Focuses { get; set; }
    }

    public void EnsureAiAvailable() => _demoMode.EnsureAiAvailable();

    public async Task<RecipeCategorizationResult> CategorizeAsync(Recipe recipe, CancellationToken ct)
    {
        string? cuisineType = null;
        var mealTypesList = new List<string>();
        string? primaryMeal = null;
        bool? isVegetarian = null;
        string[]? focuses = null;
        var llmSucceeded = false;

        try
        {
            var ingredients = RecipeMapper.GetUnscaledIngredientLines(recipe);
            var prompt = $$"""
                You are a recipe facts categorization assistant. Given a recipe's name, description, and ingredients, identify its cuisine type, applicable meal types, and whether its available ingredients make the prepared recipe vegetarian.

                Cuisine Type: Choose the best-fitting cuisine from these options, or provide free text if none fit:
                Italian, French-Canadian, Canadian, French, American, Mexican, Spanish, Greek, Mediterranean, Middle-Eastern, Indian, Chinese, Japanese, Korean, Thai, Vietnamese, Caribbean, Latin American

                Meal Types: Select all applicable meal slots from:
                Breakfast, Brunch, Snack, Lunch, Supper, Sides, Dessert, Appetizer, Beverage, Celebration, Holiday, Tradition, Party
                (Note: Map "Dinner" to "Supper")

                Primary Meal Type: Select the single primary meal slot from the selected meal types.

                Vegetarian: {{_vegetarianPolicy?.BuildPromptRules() ?? "Return true only when ingredients establish the recipe is vegetarian. Eggs and ordinary dairy are vegetarian. Use ingredients, never the title alone. Return null when insufficient."}}

                Focuses: Select zero or more canonical main-dish focuses from:
                beef, poultry, pork, fish, pasta
                (Choose based on the main dish protein or pasta base. Ignore condiments, sauces, and stocks such as fish sauce, sauce de poisson, oyster sauce, worcestershire, chicken broth, or beef stock. Include no meat or fish focuses when isVegetarian is true. Return [] if none apply.)

                Return a JSON object exactly matching this schema:
                {
                  "cuisineType": "string",
                  "mealTypes": ["string"],
                  "primaryMealType": "string",
                  "isVegetarian": true | false | null,
                  "focuses": ["beef" | "poultry" | "pork" | "fish" | "pasta"]
                }

                Return ONLY valid JSON. No markdown. No explanation.

                Recipe Name: {{recipe.Name}}
                Recipe Description: {{recipe.Description}}
                Recipe Ingredients: {{JsonSerializer.Serialize(ingredients)}}
                """;

            var response = await _chatClient.GetResponseAsync(prompt, cancellationToken: ct);
            var responseText = response.Text?.Trim() ?? string.Empty;

            if (responseText.StartsWith("```"))
            {
                var firstNewline = responseText.IndexOf('\n');
                var lastFence = responseText.LastIndexOf("```");
                if (firstNewline >= 0 && lastFence > firstNewline)
                    responseText = responseText[(firstNewline + 1)..lastFence].Trim();
            }

            var result = JsonSerializer.Deserialize<LlmCategorizationResult>(responseText, new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            });

            if (result != null)
            {
                llmSucceeded = true;
                cuisineType = result.CuisineType;
                primaryMeal = result.PrimaryMealType;
                isVegetarian = ingredients.Count == 0 ? null : result.IsVegetarian;
                if (result.Focuses is not null)
                {
                    focuses = RecipeFocusClassifier.NormalizeFocuses(result.Focuses, isVegetarian);
                }

                if (result.MealTypes != null)
                {
                    foreach (var mt in result.MealTypes)
                    {
                        var mapped = MealTypeMapping.Normalize(mt);
                        if (mapped != null && !mealTypesList.Contains(mapped))
                        {
                            mealTypesList.Add(mapped);
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "CategorizeRecipe: LLM call failed for recipe {RecipeId}", recipe.Id);
        }

        if (!llmSucceeded)
        {
            return new RecipeCategorizationResult(false, null, [], null, _clock.UtcNow);
        }

        var mappedPrimaryMeal = MealTypeMapping.Normalize(primaryMeal);
        var hasEstablishedPrimaryMeal = mappedPrimaryMeal is not null
            && EstablishedNonSideMealTypes.Contains(mappedPrimaryMeal);

        var textToSearch = (recipe.Name ?? "") + " " + (recipe.Description ?? "");
        var hasSidesKeyword = SidesRegex.IsMatch(textToSearch);
        var hasProteinKeyword = ProteinRegex.IsMatch(textToSearch);
        var isSides = !hasEstablishedPrimaryMeal && hasSidesKeyword && !hasProteinKeyword;

        if (isSides)
        {
            if (mappedPrimaryMeal is not null && !mealTypesList.Contains(mappedPrimaryMeal))
            {
                mealTypesList.Add(mappedPrimaryMeal);
            }
            if (!mealTypesList.Contains("Sides"))
            {
                mealTypesList.Add("Sides");
            }
        }
        else
        {
            var resolvedPrimary = mappedPrimaryMeal ?? "Supper";
            if (!mealTypesList.Contains(resolvedPrimary))
            {
                mealTypesList.Add(resolvedPrimary);
            }
        }

        return new RecipeCategorizationResult(
            true,
            cuisineType,
            mealTypesList.ToArray(),
            isVegetarian,
            _clock.UtcNow,
            focuses);
    }
}
