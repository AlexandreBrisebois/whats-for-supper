using RecipeApi.Services.Recipes;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed partial class StructuredRecipeReadTests
{
    [Fact]
    public void CompatibleInstructions_RenderStructuredStepsWithSchemaOrgKeys()
    {
        var content = new StructuredRecipeContent(2, "saved-content", "saved-source", null, [],
            [new(Guid.NewGuid(), "Sauce", [new(Guid.NewGuid(), "Current step", "text-revision", [])])]);
        var recipe = new Recipe { StructuredContent = JsonSerializer.Serialize(content), RawMetadata = """{"recipeInstructions":["Stale source step"]}""" };
        var dto = JsonSerializer.SerializeToElement(RecipeMapper.MapToDto(recipe));
        var section = dto.GetProperty("recipeInstructions")[0];
        Assert.Equal("HowToSection", section.GetProperty("@type").GetString());
        Assert.Equal("Sauce", section.GetProperty("name").GetString());
        var step = section.GetProperty("itemListElement")[0];
        Assert.Equal("HowToStep", step.GetProperty("@type").GetString());
        Assert.Equal("Current step", step.GetProperty("text").GetString());
    }

    [Fact]
    public void ExactProjection_ScalesStructuredOriginalsWithoutReplayingSourceOrChangingThem()
    {
        RecipeIngredientLineDto Line(string description, string? amount, string scaling = "proportional") => new()
        {
            Id = Guid.NewGuid(),
            Description = description,
            Amount = amount is null ? null : QuantityMath.Parse(amount),
            AmountText = amount,
            Unit = new("cup", null),
            Scaling = scaling,
            Package = null,
            Shopping = new(description, null, null),
            Provenance = new("human", null, ["amount"])
        };
        var content = new StructuredRecipeContent(2, "saved-content", "saved-source", 3,
            [Line("flour", "⅓"), Line("oil", "2–3"), Line("herbs", null), Line("fixed", "1", "fixed")], []);
        var recipe = new Recipe
        {
            Servings = 3,
            StructuredContent = JsonSerializer.Serialize(content),
            Ingredients = "[]",
            RawMetadata = """{"recipeIngredient":["9 cup stale"],"supply":[{"name":"stale","quantity":9,"unitText":"cup"}]}"""
        };
        var before = JsonSerializer.Serialize(recipe);
        var projected = SupperIngredientProjection.Read(recipe, 5);
        Assert.Equal(QuantityMath.Parse("5/9"), projected[0].GroceryObservation.Quantity);
        Assert.Equal(QuantityMath.Parse("10/3–5"), projected[1].GroceryObservation.Quantity);
        Assert.Null(projected[2].GroceryObservation.Quantity);
        Assert.Empty(projected[2].Issues);
        Assert.Equal(QuantityMath.Parse("1"), projected[3].GroceryObservation.Quantity);
        Assert.Equal(QuantityMath.Parse("1/3"), SupperIngredientProjection.Read(recipe, 3)[0].GroceryObservation.Quantity);
        Assert.Equal(before, JsonSerializer.Serialize(recipe));
    }

    [Fact]
    public void Projection_EmptyUnreadyPlaceholderReturnsEmpty_AndPopulatedUnstructuredRecipeFailsClosed()
    {
        Assert.Empty(SupperIngredientProjection.Read(new Recipe { Name = "Pending", IsReady = false }, 4));
        Assert.Empty(SupperIngredientProjection.Read(new Recipe { Name = "Pending", IsReady = false, Ingredients = "[]" }, 4));

        Assert.Throws<InvalidDataException>(() => SupperIngredientProjection.Read(
            new Recipe { Name = "Legacy", Servings = 4, Ingredients = "[\"200 g pasta\"]" }, 4));
        Assert.Throws<InvalidDataException>(() => SupperIngredientProjection.Read(
            new Recipe
            {
                Name = "LegacySupply",
                Servings = 4,
                Ingredients = "[]",
                RawMetadata = "{\"supply\":[{\"name\":\"pasta\",\"quantity\":200,\"unitText\":\"g\"}]}"
            }, 4));
        Assert.Throws<InvalidDataException>(() => SupperIngredientProjection.Read(
            new Recipe
            {
                Name = "UnsupportedVersion",
                StructuredContent = "{\"contentSchemaVersion\":1,\"contentRevision\":\"rev\",\"sourceRevision\":\"src\",\"servings\":4,\"ingredientLines\":[],\"instructionSections\":[]}"
            }, 4));
    }
}
