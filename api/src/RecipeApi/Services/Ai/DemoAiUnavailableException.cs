namespace RecipeApi.Services;

public sealed class DemoAiUnavailableException() : InvalidOperationException(Explanation)
{
    public const string Code = "DEMO_AI_UNAVAILABLE";
    public const string Explanation = "AI recipe import and generation are unavailable in Demo Mode. Explore the prepared recipes instead.";
}
