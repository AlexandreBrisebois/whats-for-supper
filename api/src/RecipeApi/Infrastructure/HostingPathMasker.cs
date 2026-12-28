using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.HttpLogging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;
using Microsoft.Extensions.Options;

namespace RecipeApi.Infrastructure;

public static partial class HostingPathMasker
{
    public const string RedactedSegment = "[redacted]";

    [GeneratedRegex(@"(/api/hosting/guest/|/hosting/)[^/\s""?&#\\]+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TokenPathRegex();

    public static string Mask(PathString path)
    {
        var value = path.Value;
        if (string.IsNullOrEmpty(value))
            return string.Empty;

        const string guestPrefix = "/api/hosting/guest/";
        if (value.StartsWith(guestPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return SanitizeForLog(MaskSegmentAfterPrefix(value, guestPrefix));
        }

        const string hostingPrefix = "/hosting/";
        if (value.StartsWith(hostingPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return SanitizeForLog(MaskSegmentAfterPrefix(value, hostingPrefix));
        }

        return SanitizeForLog(value);
    }

    public static string MaskText(string? value)
    {
        if (string.IsNullOrEmpty(value))
            return string.Empty;

        return TokenPathRegex().Replace(value, "$1" + RedactedSegment);
    }

    public static string SanitizeForLog(string? value)
    {
        if (string.IsNullOrEmpty(value))
            return string.Empty;

        return value.Replace("\r", string.Empty).Replace("\n", string.Empty);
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
}

public sealed class HostingPathLoggingInterceptor : IHttpLoggingInterceptor
{
    public ValueTask OnRequestAsync(HttpLoggingInterceptorContext logContext) => ValueTask.CompletedTask;

    public ValueTask OnResponseAsync(HttpLoggingInterceptorContext logContext)
    {
        var httpContext = logContext.HttpContext;
        if (httpContext.Request.Path.StartsWithSegments("/api/health", StringComparison.OrdinalIgnoreCase) &&
            httpContext.Response.StatusCode == StatusCodes.Status200OK)
        {
            logContext.LoggingFields = HttpLoggingFields.None;
            return ValueTask.CompletedTask;
        }

        logContext.AddParameter("Method", HostingPathMasker.SanitizeForLog(httpContext.Request.Method));
        logContext.AddParameter("Path", HostingPathMasker.Mask(httpContext.Request.Path));
        return ValueTask.CompletedTask;
    }
}

public sealed class RedactingJsonConsoleFormatter(IOptionsMonitor<JsonConsoleFormatterOptions> options)
    : ConsoleFormatter(FormatterName)
{
    public const string FormatterName = "redacting-json";

    public override void Write<TState>(
        in LogEntry<TState> logEntry,
        IExternalScopeProvider? scopeProvider,
        TextWriter textWriter)
    {
        var message = logEntry.Formatter?.Invoke(logEntry.State, logEntry.Exception);
        if (logEntry.Exception is null && message is null)
            return;

        var current = options.CurrentValue;
        var timestamp = current.UseUtcTimestamp ? DateTimeOffset.UtcNow : DateTimeOffset.Now;
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, current.JsonWriterOptions))
        {
            writer.WriteStartObject();
            writer.WriteString("Timestamp", timestamp.ToString(current.TimestampFormat ?? "O"));
            writer.WriteNumber("EventId", logEntry.EventId.Id);
            writer.WriteString("LogLevel", logEntry.LogLevel.ToString());
            writer.WriteString("Category", logEntry.Category);
            writer.WriteString("Message", HostingPathMasker.MaskText(message));
            if (logEntry.Exception is not null)
                writer.WriteString("Exception", HostingPathMasker.MaskText(logEntry.Exception.ToString()));
            if (current.IncludeScopes && scopeProvider is not null)
            {
                writer.WriteStartArray("Scopes");
                scopeProvider.ForEachScope((scope, state) =>
                {
                    if (scope is IReadOnlyCollection<KeyValuePair<string, object?>> kvps)
                    {
                        state.WriteStartObject();
                        foreach (var kvp in kvps)
                        {
                            var text = kvp.Value?.ToString();
                            if (text is null) state.WriteNull(kvp.Key);
                            else state.WriteString(kvp.Key, HostingPathMasker.MaskText(text));
                        }
                        state.WriteEndObject();
                    }
                    else
                    {
                        state.WriteStringValue(HostingPathMasker.MaskText(scope?.ToString()));
                    }
                }, writer);
                writer.WriteEndArray();
            }
            writer.WriteEndObject();
        }
        textWriter.WriteLine(Encoding.UTF8.GetString(stream.ToArray()));
    }
}
