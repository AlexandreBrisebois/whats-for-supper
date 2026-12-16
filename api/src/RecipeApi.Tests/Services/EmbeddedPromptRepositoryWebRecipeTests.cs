using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public class EmbeddedPromptRepositoryWebRecipeTests
{

    [Fact]
    public void GetPrompt_WebRecipeExtraction_ReturnsNonEmptyString()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.NotNull(prompt);
        Assert.NotEmpty(prompt);
    }


    [Fact]
    public void PromptText_ContainsJsonLdInstruction()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.Contains("application/ld+json", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void PromptText_ContainsMicrodataInstruction()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.Contains("schema.org/Recipe", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void PromptText_ContainsLanguagePreservationInstruction()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.Contains("inLanguage", prompt, StringComparison.Ordinal);
        Assert.Contains("NEVER use `languageCode`", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void PromptText_InstructsNullForMissingFields()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.Contains("null", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void RecipeSynthesis_Prompt_EnforcesV3SchemaOrgFieldsAndNullNutrition()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.RecipeSynthesis);

        Assert.Contains("inLanguage", prompt, StringComparison.Ordinal);
        Assert.Contains("JSON number", prompt, StringComparison.Ordinal);
        Assert.Contains("\"nutrition\"", prompt, StringComparison.Ordinal);
        Assert.Contains("null", prompt, StringComparison.Ordinal);
        Assert.Contains("HowToSupply", prompt, StringComparison.Ordinal);
        Assert.Contains("HowToDirection", prompt, StringComparison.Ordinal);
        Assert.Contains("NEVER emit `notes` or `suggestedPairing`", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void DescriptionGeneration_Prompt_InstructsMatchingRecipeLanguage()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.DescriptionGeneration);

        Assert.Contains("same language as the recipe", prompt, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void WebRecipeExtraction_Prompt_OmitsMarkdownFencesAndAmbiguousLanguageCode()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.WebRecipeExtraction);

        Assert.DoesNotContain("```json", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("\"FR/EN\"", prompt, StringComparison.Ordinal);
        Assert.Contains("JSON number", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void RecipeExtraction_Prompt_HasV3Boundary1ProtocolAndSupplySeparation()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.RecipeExtraction);

        Assert.Contains("BOUNDARY 1 SCHEMA.ORG PROTOCOL", prompt, StringComparison.Ordinal);
        Assert.Contains("inLanguage", prompt, StringComparison.Ordinal);
        Assert.Contains("HowToSupply", prompt, StringComparison.Ordinal);
        Assert.Contains("HowToTool", prompt, StringComparison.Ordinal);
        Assert.Contains("HowToDirection", prompt, StringComparison.Ordinal);
        Assert.Contains("JSON number", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void RecipeExtraction_Prompt_SupportsMealKitLayoutsTotalTimeAndSwapComments()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.RecipeExtraction);

        Assert.Contains("170 g | 340 g", prompt, StringComparison.Ordinal);
        Assert.Contains("OPTIONAL SWAPS / CUSTOMIZATIONS", prompt, StringComparison.Ordinal);
        Assert.Contains("\"comment\"", prompt, StringComparison.Ordinal);
        Assert.Contains("NEVER emit `notes` or `suggestedPairing`", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void RecipeExtraction_Prompt_HandlesAddOnsAndSelectedServingBasis()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.RecipeExtraction);

        Assert.Contains("+ Add", prompt, StringComparison.Ordinal);
        Assert.Contains("CUSTOMIZABLE WITH", prompt, StringComparison.Ordinal);
        Assert.Contains("recipeInstructions", prompt, StringComparison.Ordinal);
        Assert.Contains("selected serving basis", prompt, StringComparison.Ordinal);
        Assert.Contains("totalTime", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void RecipeStepBinding_Prompt_DefinesV3BindingRolesAndSafetyGuards()
    {
        var repo = new EmbeddedPromptRepository();

        var prompt = repo.GetPrompt(PromptType.RecipeStepBinding);

        Assert.NotEmpty(prompt);
        Assert.Contains("Zero-Trust Culinary Step-Binding Analyst", prompt, StringComparison.Ordinal);
        Assert.Contains("supplyRef", prompt, StringComparison.Ordinal);
        Assert.Contains("bindingRole", prompt, StringComparison.Ordinal);
    }
}
