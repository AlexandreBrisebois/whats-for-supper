using System.Diagnostics;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using RecipeApi.Infrastructure;
using RecipeApi.Middleware;
using Xunit;

namespace RecipeApi.Tests.Infrastructure;

public class HostingPathMaskerTests
{
    [Theory]
    [InlineData("/api/hosting/guest/secret-token", "/api/hosting/guest/[redacted]")]
    [InlineData("/api/hosting/guest/secret-token/vote", "/api/hosting/guest/[redacted]/vote")]
    [InlineData("/hosting/secret-token", "/hosting/[redacted]")]
    [InlineData("/hosting/secret-token/menu", "/hosting/[redacted]/menu")]
    [InlineData("/api/recipes/123", "/api/recipes/123")]
    [InlineData("", "")]
    public void Mask_RedactsHostingTokensAndPreservesOtherPaths(string path, string expected)
    {
        var result = HostingPathMasker.Mask(new PathString(path));

        Assert.Equal(expected, result);
    }

    [Theory]
    [InlineData("/api/recipes/123\r\nForged: log", "/api/recipes/123Forged: log")]
    [InlineData("/api/hosting/guest/secret-token/vote\r\ninjected", "/api/hosting/guest/[redacted]/voteinjected")]
    [InlineData("/hosting/secret-token/\r\nmenu", "/hosting/[redacted]/menu")]
    public void Mask_StripsCarriageReturnAndLineFeedCharacters(string path, string expected)
    {
        var result = HostingPathMasker.Mask(new PathString(path));

        Assert.Equal(expected, result);
        Assert.DoesNotContain("\r", result);
        Assert.DoesNotContain("\n", result);
    }

    [Fact]
    public async Task ApiExceptionHandler_LogsWarningWithoutCrLfAndWithRedactedToken()
    {
        var logger = new RecordingLogger<ApiExceptionHandler>();
        var handler = new ApiExceptionHandler(logger);

        var context = new DefaultHttpContext();
        context.Request.Method = "GET\r\nFAKE";
        context.Request.Path = new PathString("/api/hosting/guest/secret-token/vote\r\nFORGED");
        context.Response.Body = new MemoryStream();

        var handled = await handler.TryHandleAsync(context, new ArgumentException("Invalid input"), CancellationToken.None);

        Assert.True(handled);
        Assert.Equal(400, context.Response.StatusCode);
        var entry = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.DoesNotContain("\r", entry.Message);
        Assert.DoesNotContain("\n", entry.Message);
        Assert.DoesNotContain("secret-token", entry.Message);
        Assert.Contains("GETFAKE", entry.Message);
        Assert.Contains("/api/hosting/guest/[redacted]/voteFORGED", entry.Message);
    }

    [Fact]
    public async Task ApiExceptionHandler_LogsErrorWithoutCrLfAndSetsTraceHeader()
    {
        var logger = new RecordingLogger<ApiExceptionHandler>();
        var handler = new ApiExceptionHandler(logger);

        var context = new DefaultHttpContext();
        context.Request.Method = "POST\nINJECTED";
        context.Request.Path = new PathString("/hosting/secret-token\r\n/extra");
        context.Response.Body = new MemoryStream();

        using var activity = new Activity("test-request");
        activity.SetIdFormat(ActivityIdFormat.W3C);
        activity.SetParentId("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
        activity.Start();

        var handled = await handler.TryHandleAsync(context, new InvalidOperationException("Boom"), CancellationToken.None);

        Assert.True(handled);
        Assert.Equal(500, context.Response.StatusCode);
        Assert.Equal("4bf92f3577b34da6a3ce929d0e0e4736", context.Response.Headers["X-Trace-Id"].ToString());

        context.Response.Body.Position = 0;
        using var doc = await JsonDocument.ParseAsync(context.Response.Body);
        Assert.Equal(500, doc.RootElement.GetProperty("status").GetInt32());
        Assert.Equal("An unexpected error occurred.", doc.RootElement.GetProperty("message").GetString());

        var entry = Assert.Single(logger.Entries);
        Assert.Equal(LogLevel.Error, entry.Level);
        Assert.DoesNotContain("\r", entry.Message);
        Assert.DoesNotContain("\n", entry.Message);
        Assert.DoesNotContain("secret-token", entry.Message);
        Assert.Contains("POSTINJECTED", entry.Message);
        Assert.Contains("/hosting/[redacted]/extra", entry.Message);
    }

    private sealed class RecordingLogger<T> : ILogger<T>
    {
        public List<(LogLevel Level, string Message)> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            Entries.Add((logLevel, formatter(state, exception)));
        }
    }
}
