using Serilog.AspNetCore;
using Serilog.Events;

namespace RecipeApi.Infrastructure;

public static class HostingPathMasker
{
    public const string RedactedSegment = "[redacted]";

    public static string Mask(PathString path)
    {
        var value = path.Value;
        if (string.IsNullOrEmpty(value))
            return string.Empty;

        const string guestPrefix = "/api/hosting/guest/";
        if (value.StartsWith(guestPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return MaskSegmentAfterPrefix(value, guestPrefix);
        }

        const string hostingPrefix = "/hosting/";
        if (value.StartsWith(hostingPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return MaskSegmentAfterPrefix(value, hostingPrefix);
        }

        return value;
    }

    private static string MaskSegmentAfterPrefix(string value, string prefix)
    {
        var tokenStart = prefix.Length;
        if (tokenStart >= value.Length)
            return value;

        var nextSlash = value.IndexOf('/', tokenStart);
        return nextSlash < 0
            ? string.Concat(value.AsSpan(0, tokenStart), RedactedSegment)
            : string.Concat(value.AsSpan(0, tokenStart), RedactedSegment, value.AsSpan(nextSlash));
    }

    public static void ConfigureRequestLogging(RequestLoggingOptions opts)
    {
        opts.MessageTemplate =
            "HTTP {RequestMethod} {RequestPath} responded {StatusCode} in {Elapsed:0.0000} ms";
        opts.GetMessageTemplateProperties = (httpContext, _, elapsedMs, statusCode) =>
        [
            new LogEventProperty("RequestMethod", new ScalarValue(httpContext.Request.Method)),
            new LogEventProperty("RequestPath", new ScalarValue(Mask(httpContext.Request.Path))),
            new LogEventProperty("StatusCode", new ScalarValue(statusCode)),
            new LogEventProperty("Elapsed", new ScalarValue(elapsedMs)),
        ];
    }
}
