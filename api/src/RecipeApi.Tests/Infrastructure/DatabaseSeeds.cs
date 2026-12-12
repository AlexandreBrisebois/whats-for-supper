using RecipeApi.Services;
using System.Text.Json.Nodes;
using Xunit;
using System.Globalization;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>Seeds rows in the shape PostgreSQL requires.</summary>
public static class DatabaseSeeds
{
    /// <summary>Publishes the search document that indexing would produce, which lexical search reads.</summary>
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

    /// <summary>The database only accepts a change to canonical recipe data under a new content revision.</summary>
    public static void AdvanceContentRevision(Recipe recipe)
    {
        if (recipe.StructuredContent is null) return;
        var content = JsonNode.Parse(recipe.StructuredContent)!;
        content["contentRevision"] = Guid.NewGuid().ToString("N");
        recipe.StructuredContent = content.ToJsonString();
    }

    /// <summary>jsonb normalizes whitespace and key order, so stored documents compare by value.</summary>
    public static void AssertSameJson(string? expected, string? actual)
    {
        Assert.NotNull(expected);
        Assert.NotNull(actual);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(actual)), $"Expected JSON {expected} but was {actual}");
    }

    /// <summary>The current time at PostgreSQL's microsecond precision, so it survives a round trip.</summary>
    public static DateTimeOffset Now()
    {
        var now = DateTimeOffset.UtcNow;
        return now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMicrosecond));
    }

    private const int EmbeddingDimensions = 1536;

    /// <summary>The leading values followed by zeros, as wide as the vector column.</summary>
    public static float[] Embedding(params float[] leading)
    {
        var vector = new float[EmbeddingDimensions];
        leading.CopyTo(vector, 0);
        return vector;
    }

    public static string EmbeddingJson(params float[] leading) =>
        "[" + string.Join(',', Embedding(leading).Select(value => value.ToString(CultureInfo.InvariantCulture))) + "]";

    /// <summary>
    /// The discovery projection is a view, so a test arranges the recipe behind it. A recipe already
    /// added under the same id is made eligible; otherwise one is created from the expected projection.
    /// </summary>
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

    /// <summary>Adds a household member for each id that does not have one yet.</summary>
    public static void AddMembers(this RecipeDbContext db, params Guid[] ids)
    {
        foreach (var id in ids.Distinct())
        {
            if (db.FamilyMembers.Local.Any(member => member.Id == id) || db.FamilyMembers.Find(id) is not null) continue;
            db.FamilyMembers.Add(new FamilyMember { Id = id, Name = $"Member {id:N}" });
        }
    }
}
