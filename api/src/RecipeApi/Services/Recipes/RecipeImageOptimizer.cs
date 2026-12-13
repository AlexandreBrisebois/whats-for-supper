using SkiaSharp;

namespace RecipeApi.Services;

public sealed record OptimizedRecipeImage(byte[] Bytes, string ContentType, int Width, int Height);

public interface IRecipeImageOptimizer
{
    OptimizedRecipeImage Optimize(byte[] inputBytes);
}

public sealed class RecipeImageOptimizer : IRecipeImageOptimizer
{
    public const string OutputContentType = "image/webp";
    public const int MaxLongEdgePx = 2200;
    public const int TargetMaxBytes = 600_000;
    public const int StrictMaxBytes = 1_000_000;

    private const int MinDownscaleFloorPx = 640;
    private static readonly int[] PreferredQualities = [85, 82, 80];
    private static readonly int[] FallbackQualities = [76, 72, 68, 60, 50];
    private static readonly int[] EmergencyQualities = [75, 65, 50];

    public OptimizedRecipeImage Optimize(byte[] inputBytes)
    {
        if (inputBytes is null || inputBytes.Length == 0)
            throw new ArgumentException("Image file must not be empty.");

        using var inputData = SKData.CreateCopy(inputBytes);
        using var codec = SKCodec.Create(inputData)
            ?? throw new ArgumentException("Image could not be decoded. Please upload a valid JPEG, PNG, or WebP image.");

        if (codec.Info.Width <= 0 || codec.Info.Height <= 0)
            throw new ArgumentException("Image has invalid dimensions.");

        var origin = codec.EncodedOrigin;
        using var srgb = SKColorSpace.CreateSrgb();
        var decodeInfo = new SKImageInfo(
            codec.Info.Width,
            codec.Info.Height,
            SKColorType.Rgba8888,
            SKAlphaType.Premul,
            srgb);

        using var decoded = new SKBitmap(decodeInfo);
        var decodeResult = codec.GetPixels(decodeInfo, decoded.GetPixels());
        if (decodeResult != SKCodecResult.Success)
            throw new ArgumentException("Image could not be decoded cleanly. Please upload a valid JPEG, PNG, or WebP image.");

        using var upright = BakeOrientation(decoded, origin, srgb);
        var longerEdge = Math.Max(upright.Width, upright.Height);

        using var resized = longerEdge > MaxLongEdgePx
            ? DownscaleToLongEdge(upright, MaxLongEdgePx, srgb)
            : null;

        var working = resized ?? upright;
        var (encodedBytes, finalWidth, finalHeight) = EncodeWithinBudget(working, srgb);

        VerifyOutput(encodedBytes, finalWidth, finalHeight);
        return new OptimizedRecipeImage(encodedBytes, OutputContentType, finalWidth, finalHeight);
    }

    private static SKBitmap BakeOrientation(SKBitmap source, SKEncodedOrigin origin, SKColorSpace srgb)
    {
        var swapAxes = origin is SKEncodedOrigin.LeftTop
            or SKEncodedOrigin.RightTop
            or SKEncodedOrigin.RightBottom
            or SKEncodedOrigin.LeftBottom;

        var destWidth = swapAxes ? source.Height : source.Width;
        var destHeight = swapAxes ? source.Width : source.Height;

        var destInfo = new SKImageInfo(destWidth, destHeight, SKColorType.Rgba8888, SKAlphaType.Premul, srgb);
        var dest = new SKBitmap(destInfo);

        try
        {
            using var canvas = new SKCanvas(dest);
            switch (origin)
            {
                case SKEncodedOrigin.TopRight:
                    canvas.Translate(destWidth, 0);
                    canvas.Scale(-1, 1);
                    break;
                case SKEncodedOrigin.BottomRight:
                    canvas.Translate(destWidth, destHeight);
                    canvas.RotateDegrees(180);
                    break;
                case SKEncodedOrigin.BottomLeft:
                    canvas.Translate(0, destHeight);
                    canvas.Scale(1, -1);
                    break;
                case SKEncodedOrigin.LeftTop:
                    canvas.RotateDegrees(90);
                    canvas.Scale(1, -1);
                    break;
                case SKEncodedOrigin.RightTop:
                    canvas.Translate(destWidth, 0);
                    canvas.RotateDegrees(90);
                    break;
                case SKEncodedOrigin.RightBottom:
                    canvas.Translate(destWidth, destHeight);
                    canvas.RotateDegrees(270);
                    canvas.Scale(1, -1);
                    break;
                case SKEncodedOrigin.LeftBottom:
                    canvas.Translate(0, destHeight);
                    canvas.RotateDegrees(270);
                    break;
                default:
                    break;
            }

            using var sourceImage = SKImage.FromBitmap(source);
            canvas.DrawImage(sourceImage, 0, 0, new SKSamplingOptions(SKFilterMode.Nearest));
            canvas.Flush();
            return dest;
        }
        catch
        {
            dest.Dispose();
            throw;
        }
    }

    private static SKBitmap DownscaleToLongEdge(SKBitmap source, int maxLongEdge, SKColorSpace srgb)
    {
        var longerEdge = Math.Max(source.Width, source.Height);
        var scale = (double)maxLongEdge / longerEdge;
        var targetWidth = Math.Max(1, (int)Math.Round(source.Width * scale));
        var targetHeight = Math.Max(1, (int)Math.Round(source.Height * scale));
        return ResizeHighQuality(source, targetWidth, targetHeight, srgb);
    }

    private static SKBitmap ResizeHighQuality(SKBitmap source, int targetWidth, int targetHeight, SKColorSpace srgb)
    {
        SKBitmap current = source;
        var ownsCurrent = false;

        try
        {
            var prefilterSampling = new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear);
            while (current.Width > targetWidth * 2 && current.Height > targetHeight * 2)
            {
                var nextWidth = Math.Max(targetWidth, current.Width / 2);
                var nextHeight = Math.Max(targetHeight, current.Height / 2);
                var stepInfo = new SKImageInfo(nextWidth, nextHeight, SKColorType.Rgba8888, SKAlphaType.Premul, srgb);
                var stepped = current.Resize(stepInfo, prefilterSampling)
                    ?? throw new InvalidOperationException("Image pre-downscale failed.");

                if (ownsCurrent)
                    current.Dispose();

                current = stepped;
                ownsCurrent = true;
            }

            var finalInfo = new SKImageInfo(targetWidth, targetHeight, SKColorType.Rgba8888, SKAlphaType.Premul, srgb);
            var lanczosOrMitchell = new SKSamplingOptions(SKCubicResampler.Mitchell);
            var finalBitmap = current.Resize(finalInfo, lanczosOrMitchell)
                ?? throw new InvalidOperationException("Image downscale failed.");

            return finalBitmap;
        }
        finally
        {
            if (ownsCurrent)
                current.Dispose();
        }
    }

    private static (byte[] Bytes, int Width, int Height) EncodeWithinBudget(SKBitmap bitmap, SKColorSpace srgb)
    {
        byte[]? candidate = null;

        foreach (var quality in PreferredQualities)
        {
            var encoded = EncodeWebp(bitmap, quality);
            candidate = encoded;
            if (encoded.Length <= TargetMaxBytes)
                return (encoded, bitmap.Width, bitmap.Height);
        }

        if (candidate is not null && candidate.Length < StrictMaxBytes)
            return (candidate, bitmap.Width, bitmap.Height);

        foreach (var quality in FallbackQualities)
        {
            var encoded = EncodeWebp(bitmap, quality);
            if (encoded.Length < StrictMaxBytes)
                return (encoded, bitmap.Width, bitmap.Height);
        }

        SKBitmap current = bitmap;
        var ownsCurrent = false;
        try
        {
            for (var step = 0; step < 6; step++)
            {
                var longer = Math.Max(current.Width, current.Height);
                if (longer <= MinDownscaleFloorPx)
                    break;

                var nextWidth = Math.Max(1, (int)Math.Round(current.Width * 0.85));
                var nextHeight = Math.Max(1, (int)Math.Round(current.Height * 0.85));
                if (Math.Max(nextWidth, nextHeight) < MinDownscaleFloorPx)
                {
                    var floorScale = (double)MinDownscaleFloorPx / longer;
                    nextWidth = Math.Max(1, (int)Math.Round(current.Width * floorScale));
                    nextHeight = Math.Max(1, (int)Math.Round(current.Height * floorScale));
                }

                var shrunk = ResizeHighQuality(current, nextWidth, nextHeight, srgb);
                if (ownsCurrent)
                    current.Dispose();
                current = shrunk;
                ownsCurrent = true;

                foreach (var quality in EmergencyQualities)
                {
                    var encoded = EncodeWebp(current, quality);
                    if (encoded.Length < StrictMaxBytes)
                        return (encoded, current.Width, current.Height);
                }
            }
        }
        finally
        {
            if (ownsCurrent)
                current.Dispose();
        }

        throw new InvalidOperationException("Optimized image still exceeds the 1 MB size limit.");
    }

    private static byte[] EncodeWebp(SKBitmap bitmap, int quality)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Webp, quality)
            ?? throw new InvalidOperationException("WebP encoding failed.");
        return data.ToArray();
    }

    private static void VerifyOutput(byte[] bytes, int expectedWidth, int expectedHeight)
    {
        if (bytes.Length == 0 || bytes.Length >= StrictMaxBytes)
            throw new InvalidOperationException($"Optimized image size {bytes.Length} bytes is outside allowed bounds.");

        using var verifyData = SKData.CreateCopy(bytes);
        using var verifyCodec = SKCodec.Create(verifyData)
            ?? throw new InvalidOperationException("Optimized WebP output could not be reopened for verification.");

        if (verifyCodec.EncodedFormat != SKEncodedImageFormat.Webp)
            throw new InvalidOperationException($"Unexpected encoded format: {verifyCodec.EncodedFormat}.");

        if (verifyCodec.EncodedOrigin != SKEncodedOrigin.TopLeft)
            throw new InvalidOperationException($"Optimized image retained non-upright origin: {verifyCodec.EncodedOrigin}.");

        if (verifyCodec.Info.Width != expectedWidth || verifyCodec.Info.Height != expectedHeight)
            throw new InvalidOperationException("Optimized image dimensions did not match expected upright dimensions.");

        if (Math.Max(verifyCodec.Info.Width, verifyCodec.Info.Height) > MaxLongEdgePx)
            throw new InvalidOperationException("Optimized image exceeds 2200px long-edge limit.");

        using var verifyBitmap = SKBitmap.Decode(verifyCodec)
            ?? throw new InvalidOperationException("Optimized WebP output failed full decode verification.");

        if (verifyBitmap.Width != expectedWidth || verifyBitmap.Height != expectedHeight)
            throw new InvalidOperationException("Decoded WebP bitmap dimensions did not match.");
    }
}
