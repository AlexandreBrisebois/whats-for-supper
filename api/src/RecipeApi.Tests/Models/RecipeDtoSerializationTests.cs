using System.Text.Json;
using RecipeApi.Dto;
using Xunit;

namespace RecipeApi.Tests.Models;

public class RecipeDtoSerializationTests
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    [Fact]
    public void UpdateRecipeDto_TotalTime_TracksPresenceAcrossOmissionValueAndNull()
    {
        var omitted = JsonSerializer.Deserialize<UpdateRecipeDto>("""{"name":"Pasta"}""", JsonOptions)!;
        Assert.False(omitted.HasTotalTime);
        Assert.Null(omitted.TotalTime);

        var set = JsonSerializer.Deserialize<UpdateRecipeDto>("""{"totalTime":"PT35M"}""", JsonOptions)!;
        Assert.True(set.HasTotalTime);
        Assert.Equal("PT35M", set.TotalTime);

        var cleared = JsonSerializer.Deserialize<UpdateRecipeDto>("""{"totalTime":null}""", JsonOptions)!;
        Assert.True(cleared.HasTotalTime);
        Assert.Null(cleared.TotalTime);
    }
}
