using System.Globalization;
using System.Text.Json;
using Xunit;

namespace RecipeApi.Tests.Integration;

internal static class GroceryQuantityAssertions
{
    internal static double ExactScalar(this JsonElement quantity)
    {
        Assert.Equal("scalar", quantity.GetProperty("kind").GetString());
        var value = quantity.GetProperty("value");
        Assert.Equal("1", value.GetProperty("d").GetString());
        return double.Parse(value.GetProperty("n").GetString()!, CultureInfo.InvariantCulture);
    }
}
