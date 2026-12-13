namespace RecipeApi.Services;

internal static class FamilyMatchRule
{
    public static int RequiredLikes(int familySize) => familySize / 2 + 1;
}
