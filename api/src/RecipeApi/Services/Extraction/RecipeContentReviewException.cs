namespace RecipeApi.Services;

public sealed class RecipeContentReviewException(string message, IReadOnlyList<string> reasons) : Exception(message)
{
    public IReadOnlyList<string> Reasons { get; } = reasons;
}
