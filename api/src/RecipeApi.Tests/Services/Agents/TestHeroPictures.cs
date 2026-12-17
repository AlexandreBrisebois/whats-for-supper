using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public static class TestHeroPictures
{
    public static string Base64 { get; } = Convert.ToBase64String(Jpeg(SKColors.Green, 64, 64));

    public static byte[] Jpeg(SKColor color, int width, int height)
    {
        using var bitmap = new SKBitmap(width, height);
        bitmap.Erase(color);
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return encoded.ToArray();
    }

    public static void AssertSavedHero(byte[]? hero, int width, int height, SKColor? color = null)
    {
        Assert.NotNull(hero);
        using var data = SKData.CreateCopy(hero);
        using var codec = SKCodec.Create(data);
        Assert.Equal((SKEncodedImageFormat.Webp, width, height), (codec.EncodedFormat, codec.Info.Width, codec.Info.Height));
        if (color is not { } expected) return;
        using var bitmap = SKBitmap.Decode(codec);
        var middle = bitmap.GetPixel(width / 2, height / 2);
        Assert.True(Math.Abs(middle.Red - expected.Red) < 24 && Math.Abs(middle.Green - expected.Green) < 24 && Math.Abs(middle.Blue - expected.Blue) < 24,
            $"The hero is {middle}, not {expected}.");
    }
}
