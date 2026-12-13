using System.Net;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

/// <summary>Malformed route dates are the caller's mistake, not a server failure.</summary>
public sealed class ApiErrorMappingTests
{
    [Fact]
    public async Task RemoveRecipe_MalformedDate_ReturnsBadRequest()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();

        var response = await client.DeleteAsync("/api/schedule/day/not-a-date/remove");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ValidateDay_MalformedDate_ReturnsBadRequest()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/schedule/day/not-a-date/validate", new { status = 1 });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
