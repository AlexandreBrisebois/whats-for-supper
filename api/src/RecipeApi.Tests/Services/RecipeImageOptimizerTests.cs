using System.Text;
using RecipeApi.Services;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Services;

public class RecipeImageOptimizerTests
{
    private readonly RecipeImageOptimizer _sut = new();

    [Fact]
    public void Optimize_DownscalesOversizedPortraitTo2200LongEdge_PreservingAspectRatio()
    {
        var input = CreateTextCardImage(2800, 4000, SKEncodedImageFormat.Jpeg, 95);

        var result = _sut.Optimize(input);

        Assert.Equal("image/webp", result.ContentType);
        Assert.Equal(1540, result.Width);
        Assert.Equal(2200, result.Height);
        Assert.InRange(result.Bytes.Length, 1, RecipeImageOptimizer.StrictMaxBytes - 1);
        AssertDecodedWebp(result.Bytes, 1540, 2200);
    }

    [Fact]
    public void Optimize_DownscalesOversizedLandscapeTo2200LongEdge_PreservingAspectRatio()
    {
        var input = CreateTextCardImage(4000, 2800, SKEncodedImageFormat.Jpeg, 95);

        var result = _sut.Optimize(input);

        Assert.Equal("image/webp", result.ContentType);
        Assert.Equal(2200, result.Width);
        Assert.Equal(1540, result.Height);
        Assert.InRange(result.Bytes.Length, 1, RecipeImageOptimizer.StrictMaxBytes - 1);
        AssertDecodedWebp(result.Bytes, 2200, 1540);
    }

    [Theory]
    [InlineData(800, 1200)]
    [InlineData(1200, 800)]
    [InlineData(2200, 1650)]
    public void Optimize_NeverUpscalesImagesWithin2200Limit(int width, int height)
    {
        var input = CreateTextCardImage(width, height, SKEncodedImageFormat.Png, 100);

        var result = _sut.Optimize(input);

        Assert.Equal("image/webp", result.ContentType);
        Assert.Equal(width, result.Width);
        Assert.Equal(height, result.Height);
        Assert.InRange(result.Bytes.Length, 1, RecipeImageOptimizer.StrictMaxBytes - 1);
        AssertDecodedWebp(result.Bytes, width, height);
    }

    [Fact]
    public void Optimize_BakesExifOrientation6RightTop_AndStripsMetadata()
    {
        // Stored raw pixels: 400w x 200h (landscape), with EXIF Orientation 6 (90° CW -> upright 200w x 400h portrait)
        // Stored quadrants:
        //   TL = Red, TR = Green
        //   BL = Blue, BR = Yellow
        // After 90° CW rotation:
        //   Upright TL = stored BL (Blue)
        //   Upright TR = stored TL (Red)
        //   Upright BR = stored TR (Green)
        //   Upright BL = stored BR (Yellow)
        var rawJpeg = CreateFourQuadrantJpeg(400, 200);
        var withExif = InjectExifOrientationAndCameraMake(rawJpeg, orientation: 6, cameraMake: "TestCam");

        using (var probeData = SKData.CreateCopy(withExif))
        using (var probeCodec = SKCodec.Create(probeData))
        {
            Assert.NotNull(probeCodec);
            Assert.Equal(SKEncodedOrigin.RightTop, probeCodec!.EncodedOrigin);
        }

        var result = _sut.Optimize(withExif);

        Assert.Equal(200, result.Width);
        Assert.Equal(400, result.Height);
        Assert.DoesNotContain("TestCam", Encoding.ASCII.GetString(result.Bytes), StringComparison.Ordinal);

        using var decoded = AssertDecodedWebp(result.Bytes, 200, 400);
        AssertColorClose(SKColors.Blue, decoded.GetPixel(25, 25));
        AssertColorClose(SKColors.Red, decoded.GetPixel(175, 25));
        AssertColorClose(SKColors.Green, decoded.GetPixel(175, 375));
        AssertColorClose(SKColors.Yellow, decoded.GetPixel(25, 375));
    }

    [Fact]
    public void Optimize_BakesExifOrientation8LeftBottom()
    {
        // Stored raw pixels: 400w x 200h, with EXIF Orientation 8 (270° CW / 90° CCW -> upright 200w x 400h portrait)
        // After 90° CCW rotation:
        //   Upright TL = stored TR (Green)
        //   Upright TR = stored BR (Yellow)
        //   Upright BR = stored BL (Blue)
        //   Upright BL = stored TL (Red)
        var rawJpeg = CreateFourQuadrantJpeg(400, 200);
        var withExif = InjectExifOrientationAndCameraMake(rawJpeg, orientation: 8, cameraMake: "TestCam");

        var result = _sut.Optimize(withExif);

        Assert.Equal(200, result.Width);
        Assert.Equal(400, result.Height);
        using var decoded = AssertDecodedWebp(result.Bytes, 200, 400);
        AssertColorClose(SKColors.Green, decoded.GetPixel(25, 25));
        AssertColorClose(SKColors.Yellow, decoded.GetPixel(175, 25));
        AssertColorClose(SKColors.Blue, decoded.GetPixel(175, 375));
        AssertColorClose(SKColors.Red, decoded.GetPixel(25, 375));
    }

    [Fact]
    public void Optimize_BakesExifOrientation3BottomRight()
    {
        // Stored raw pixels: 400w x 200h, with EXIF Orientation 3 (180° -> upright 400w x 200h)
        // After 180° rotation:
        //   Upright TL = stored BR (Yellow)
        //   Upright TR = stored BL (Blue)
        //   Upright BR = stored TL (Red)
        //   Upright BL = stored TR (Green)
        var rawJpeg = CreateFourQuadrantJpeg(400, 200);
        var withExif = InjectExifOrientationAndCameraMake(rawJpeg, orientation: 3, cameraMake: "TestCam");

        var result = _sut.Optimize(withExif);

        Assert.Equal(400, result.Width);
        Assert.Equal(200, result.Height);
        using var decoded = AssertDecodedWebp(result.Bytes, 400, 200);
        AssertColorClose(SKColors.Yellow, decoded.GetPixel(25, 25));
        AssertColorClose(SKColors.Blue, decoded.GetPixel(375, 25));
        AssertColorClose(SKColors.Red, decoded.GetPixel(375, 175));
        AssertColorClose(SKColors.Green, decoded.GetPixel(25, 175));
    }

    [Fact]
    public void Optimize_KeepsHighEntropyNoisyImageUnder1MB()
    {
        var noisy = CreateHighEntropyImage(4000, 3000);

        var result = _sut.Optimize(noisy);

        Assert.Equal("image/webp", result.ContentType);
        Assert.True(result.Bytes.Length < RecipeImageOptimizer.StrictMaxBytes,
            $"Expected < {RecipeImageOptimizer.StrictMaxBytes} bytes, got {result.Bytes.Length}.");
        Assert.True(Math.Max(result.Width, result.Height) <= RecipeImageOptimizer.MaxLongEdgePx);
        AssertDecodedWebp(result.Bytes, result.Width, result.Height);
    }

    [Fact]
    public void Optimize_NormalizesWebpInputToWebp()
    {
        var input = CreateTextCardImage(1200, 900, SKEncodedImageFormat.Webp, 95);

        var result = _sut.Optimize(input);

        Assert.Equal("image/webp", result.ContentType);
        Assert.Equal(1200, result.Width);
        Assert.Equal(900, result.Height);
        AssertDecodedWebp(result.Bytes, 1200, 900);
    }

    [Theory]
    [InlineData(new byte[0])]
    [InlineData(new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10 })]
    [InlineData(new byte[] { 0x01, 0x02, 0x03, 0x04 })]
    public void Optimize_RejectsEmptyOrCorruptBytes(byte[] invalidBytes)
    {
        Assert.Throws<ArgumentException>(() => _sut.Optimize(invalidBytes));
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static SKBitmap AssertDecodedWebp(byte[] bytes, int expectedWidth, int expectedHeight)
    {
        using var data = SKData.CreateCopy(bytes);
        using var codec = SKCodec.Create(data);
        Assert.NotNull(codec);
        Assert.Equal(SKEncodedImageFormat.Webp, codec!.EncodedFormat);
        Assert.Equal(SKEncodedOrigin.TopLeft, codec.EncodedOrigin);
        Assert.Equal(expectedWidth, codec.Info.Width);
        Assert.Equal(expectedHeight, codec.Info.Height);

        var bitmap = SKBitmap.Decode(codec);
        Assert.NotNull(bitmap);
        Assert.Equal(expectedWidth, bitmap!.Width);
        Assert.Equal(expectedHeight, bitmap.Height);
        return bitmap;
    }

    private static void AssertColorClose(SKColor expected, SKColor actual)
    {
        const int tolerance = 35;
        Assert.True(Math.Abs(expected.Red - actual.Red) <= tolerance, $"Red mismatch: expected {expected.Red}, got {actual.Red}");
        Assert.True(Math.Abs(expected.Green - actual.Green) <= tolerance, $"Green mismatch: expected {expected.Green}, got {actual.Green}");
        Assert.True(Math.Abs(expected.Blue - actual.Blue) <= tolerance, $"Blue mismatch: expected {expected.Blue}, got {actual.Blue}");
    }

    private static byte[] CreateTextCardImage(int width, int height, SKEncodedImageFormat format, int quality)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(new SKColor(250, 248, 242));

        using var linePaint = new SKPaint { Color = new SKColor(40, 35, 30), StrokeWidth = Math.Max(2, width / 400f), IsAntialias = true };
        using var accentPaint = new SKPaint { Color = new SKColor(180, 75, 50), IsAntialias = true };
        canvas.DrawRect(width * 0.08f, height * 0.08f, width * 0.84f, height * 0.06f, accentPaint);
        for (var row = 0; row < 14; row++)
        {
            var y = height * (0.20f + row * 0.05f);
            canvas.DrawLine(width * 0.1f, y, width * 0.85f, y, linePaint);
        }

        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(format, quality);
        return encoded.ToArray();
    }

    private static byte[] CreateFourQuadrantJpeg(int width, int height)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var canvas = new SKCanvas(bitmap);
        var halfW = width / 2f;
        var halfH = height / 2f;
        using var paint = new SKPaint();
        paint.Color = SKColors.Red;
        canvas.DrawRect(0, 0, halfW, halfH, paint);
        paint.Color = SKColors.Green;
        canvas.DrawRect(halfW, 0, halfW, halfH, paint);
        paint.Color = SKColors.Blue;
        canvas.DrawRect(0, halfH, halfW, halfH, paint);
        paint.Color = SKColors.Yellow;
        canvas.DrawRect(halfW, halfH, halfW, halfH, paint);

        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 95);
        return encoded.ToArray();
    }

    private static byte[] CreateHighEntropyImage(int width, int height)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Premul);
        var pixels = new int[width * height];
        var rng = new Random(42);
        for (var i = 0; i < pixels.Length; i++)
        {
            var r = rng.Next(256);
            var g = rng.Next(256);
            var b = rng.Next(256);
            pixels[i] = unchecked((int)0xFF000000) | (b << 16) | (g << 8) | r;
        }

        System.Runtime.InteropServices.Marshal.Copy(pixels, 0, bitmap.GetPixels(), pixels.Length);
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Png, 100);
        return encoded.ToArray();
    }

    private static byte[] InjectExifOrientationAndCameraMake(byte[] jpegBytes, ushort orientation, string cameraMake)
    {
        Assert.True(jpegBytes.Length >= 2 && jpegBytes[0] == 0xFF && jpegBytes[1] == 0xD8);
        var makeBytes = Encoding.ASCII.GetBytes(cameraMake + "\0");
        // TIFF header (8) + IFD count (2) + 2 entries (24) + next IFD (4) = 38 (0x26)
        const uint makeOffset = 38;
        using var tiff = new MemoryStream();
        using var bw = new BinaryWriter(tiff);
        // Little-endian TIFF header
        bw.Write((byte)'I');
        bw.Write((byte)'I');
        bw.Write((ushort)42);
        bw.Write((uint)8);
        // IFD0 count = 2 (tags must be in ascending order: 0x010F, 0x0112)
        bw.Write((ushort)2);
        // Tag 0x010F (Make)
        bw.Write((ushort)0x010F);
        bw.Write((ushort)2); // ASCII
        bw.Write((uint)makeBytes.Length);
        if (makeBytes.Length <= 4)
        {
            Span<byte> inline = stackalloc byte[4];
            makeBytes.CopyTo(inline);
            bw.Write(inline);
        }
        else
        {
            bw.Write(makeOffset);
        }
        // Tag 0x0112 (Orientation)
        bw.Write((ushort)0x0112);
        bw.Write((ushort)3); // SHORT
        bw.Write((uint)1);
        bw.Write(orientation);
        bw.Write((ushort)0);
        // Next IFD = 0
        bw.Write((uint)0);
        if (makeBytes.Length > 4)
        {
            bw.Write(makeBytes);
        }

        var tiffBytes = tiff.ToArray();
        var exifHeader = Encoding.ASCII.GetBytes("Exif\0\0");
        var segmentLength = checked((ushort)(2 + exifHeader.Length + tiffBytes.Length));

        using var output = new MemoryStream();
        output.Write(jpegBytes, 0, 2); // SOI
        output.WriteByte(0xFF);
        output.WriteByte(0xE1); // APP1
        output.WriteByte((byte)(segmentLength >> 8));
        output.WriteByte((byte)(segmentLength & 0xFF));
        output.Write(exifHeader, 0, exifHeader.Length);
        output.Write(tiffBytes, 0, tiffBytes.Length);
        output.Write(jpegBytes, 2, jpegBytes.Length - 2);
        return output.ToArray();
    }
}
