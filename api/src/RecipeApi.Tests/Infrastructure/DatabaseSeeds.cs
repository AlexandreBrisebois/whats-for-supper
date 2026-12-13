using RecipeApi.Services;
using System.Text.Json.Nodes;
using Xunit;
using System.Globalization;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Tests.Infrastructure;

public static class DatabaseSeeds
{
    public static void IndexForSearch(this RecipeDbContext db, params Recipe[] recipes)
    {
        var builder = new RecipeSearchDocumentBuilder();
        foreach (var recipe in recipes)
        {
            var content = builder.Build(recipe);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                SchemaVersion = content.SchemaVersion,
                IndexStatus = "ready",
                EmbeddingModel = "not-embedded",
            });
        }
    }

    public static void AdvanceContentRevision(Recipe recipe)
    {
        if (recipe.StructuredContent is null) return;
        var content = JsonNode.Parse(recipe.StructuredContent)!;
        content["contentRevision"] = Guid.NewGuid().ToString("N");
        recipe.StructuredContent = content.ToJsonString();
    }

    public static void AssertSameJson(string? expected, string? actual)
    {
        Assert.NotNull(expected);
        Assert.NotNull(actual);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(actual)), $"Expected JSON {expected} but was {actual}");
    }

    public static DateTimeOffset Now()
    {
        var now = DateTimeOffset.UtcNow;
        return now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMicrosecond));
    }

    private const int EmbeddingDimensions = 1536;

    public static float[] Embedding(params float[] leading)
    {
        var vector = new float[EmbeddingDimensions];
        leading.CopyTo(vector, 0);
        return vector;
    }

    public static string EmbeddingJson(params float[] leading) =>
        "[" + string.Join(',', Embedding(leading).Select(value => value.ToString(CultureInfo.InvariantCulture))) + "]";

    public static void AddDiscoverable(this RecipeDbContext db, params DiscoveryRecipe[] rows)
    {
        foreach (var row in rows)
        {
            var recipe = db.Recipes.Local.SingleOrDefault(candidate => candidate.Id == row.Id)
                ?? db.Recipes.Find(row.Id);
            if (recipe is null)
            {
                recipe = row.ToRecipe();
                recipe.Name ??= "Discoverable recipe";
                recipe.SupperSuitable = row.SupperSuitable ?? recipe.SupperSuitable;
                db.Recipes.Add(recipe);
            }

            recipe.IsDiscoverable = true;
            recipe.IsReady = true;
        }
    }

    public static void AddMembers(this RecipeDbContext db, params Guid[] ids)
    {
        foreach (var id in ids.Distinct())
        {
            if (db.FamilyMembers.Local.Any(member => member.Id == id) || db.FamilyMembers.Find(id) is not null) continue;
            db.FamilyMembers.Add(new FamilyMember { Id = id, Name = $"Member {id:N}" });
        }
    }
}
