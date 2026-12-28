using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RecipeApi.Data;
using RecipeApi.Middleware;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

[Collection("Retired integration host")]
public class StructuredLoggingSliceTests
{
    [Fact]
    public async Task Program_EmitsJsonConsoleWithTraceId_RedactsGuestToken_SuppressesHealthyAccessLogs_AndHasNoSerilogOrOtel()
    {
        var directory = Path.Combine(Path.GetTempPath(), "wfs-structured-logging-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var originalOut = Console.Out;
        var stdoutWriter = new StringWriter();
        const string traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
        const string traceParent = $"00-{traceId}-00f067aa0ba902b7-01";
        const string guestToken = "t_SuperSecretSliceGuestToken98765";
        string[] registrations = [];
        using var provider = new ScopeCapturingLoggerProvider();

        try
        {
            Console.SetOut(stdoutWriter);
            await using var baseFactory = new WebApplicationFactory<Program>();
            await using (var factory = baseFactory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Testing");
                builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["DataRoot"] = directory,
                    ["HEARTH_SECRET"] = "synthetic-test-secret",
                    ["Logging:LogLevel:Default"] = "Information",
                    ["Logging:LogLevel:Microsoft.AspNetCore.HttpLogging.HttpLoggingMiddleware"] = "Information"
                }));
                builder.ConfigureServices(services =>
                {
                    var businessWorkers = new HashSet<string>
                    {
                        "RecoveryReconciler", "DreamingWorkflowSeederHostedService", "RecipeSearchFilterBackfillHostedService",
                        "DemoWorkflowSeederHostedService", "WorkflowWorker"
                    };
                    foreach (var descriptor in services.Where(d => d.ServiceType == typeof(IHostedService)
                        && businessWorkers.Contains(d.ImplementationType?.Name ?? "")).ToArray()) services.Remove(descriptor);
                    registrations = services.Select(d => (d.ServiceType.FullName ?? "") + " " + (d.ImplementationType?.FullName ?? "")).ToArray();
                    services.RemoveAll<RecipeDbContext>();
                    services.RemoveAll<DbContextOptions<RecipeDbContext>>();
                    services.RemoveAll<IDbContextOptionsConfiguration<RecipeDbContext>>();
                    services.AddDbContext<RecipeDbContext>(options => options.UseTestDatabase("structured-logging-" + Guid.NewGuid()));
                    services.AddSingleton<ILoggerProvider>(provider);
                });
            }))
            {
                using var client = factory.CreateClient();
                using (var scope = factory.Services.CreateScope())
                {
                    await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().Database.EnsureCreatedAsync();
                }

                using var healthResp = await client.GetAsync("/api/health");
                Assert.Equal(HttpStatusCode.OK, healthResp.StatusCode);

                using var guestReq = new HttpRequestMessage(HttpMethod.Get, $"/api/hosting/guest/{guestToken}");
                guestReq.Headers.TryAddWithoutValidation("traceparent", traceParent);
                using var guestResp = await client.SendAsync(guestReq);
                Assert.True((int)guestResp.StatusCode < 500);

                var handler = factory.Services.GetRequiredService<Microsoft.AspNetCore.Diagnostics.IExceptionHandler>();
                Assert.IsType<ApiExceptionHandler>(handler);

                var ctx = new DefaultHttpContext();
                ctx.Request.Method = "GET";
                ctx.Request.Path = $"/api/hosting/guest/{guestToken}/boom";
                ctx.Response.Body = new MemoryStream();
                using (var activity = new Activity("boom"))
                {
                    activity.SetIdFormat(ActivityIdFormat.W3C);
                    activity.SetParentId(traceParent);
                    activity.Start();
                    await handler.TryHandleAsync(ctx, new InvalidOperationException("Simulated boom"), CancellationToken.None);
                }

                Assert.Equal(500, ctx.Response.StatusCode);
                Assert.Equal(traceId, ctx.Response.Headers["X-Trace-Id"].ToString());
                ctx.Response.Body.Position = 0;
                using var errorDoc = await JsonDocument.ParseAsync(ctx.Response.Body);
                Assert.Equal(500, errorDoc.RootElement.GetProperty("status").GetInt32());
                Assert.Equal("An unexpected error occurred.", errorDoc.RootElement.GetProperty("message").GetString());
            }

            var jsonLines = stdoutWriter.ToString()
                .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
                .ToList();
            Assert.NotEmpty(jsonLines);
            var parsed = jsonLines.Select(line => JsonDocument.Parse(line)).ToList();
            try
            {
                Assert.All(parsed, doc => Assert.Equal(JsonValueKind.Object, doc.RootElement.ValueKind));
                Assert.Contains(parsed, doc =>
                    doc.RootElement.TryGetProperty("Scopes", out var scopes) &&
                    scopes.EnumerateArray().Any(s =>
                        s.ValueKind == JsonValueKind.Object &&
                        s.TryGetProperty("TraceId", out var tid) &&
                        tid.GetString() == traceId));
            }
            finally
            {
                foreach (var doc in parsed) doc.Dispose();
            }

            var rawOutput = stdoutWriter.ToString();
            Assert.DoesNotContain(guestToken, rawOutput, StringComparison.Ordinal);
            Assert.Contains("[redacted]", rawOutput, StringComparison.Ordinal);
            Assert.DoesNotContain(provider.Entries, e => e.Category.Contains("HttpLoggingMiddleware", StringComparison.Ordinal) && e.Message.Contains("/api/health", StringComparison.Ordinal));
            Assert.False(Directory.Exists(Path.Combine(directory, "logs")));
            Assert.DoesNotContain(registrations, value => value.Contains("Serilog", StringComparison.Ordinal) || value.Contains("OpenTelemetry", StringComparison.Ordinal) || value.Contains("RecipeApi.Telemetry", StringComparison.Ordinal));
        }
        finally
        {
            Console.SetOut(originalOut);
            stdoutWriter.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    private sealed record CapturedEntry(string Category, LogLevel Level, string Message);

    private sealed class ScopeCapturingLoggerProvider : ILoggerProvider
    {
        public ConcurrentQueue<CapturedEntry> Entries { get; } = new();
        public ILogger CreateLogger(string categoryName) => new ScopeCapturingLogger(categoryName, Entries);
        public void Dispose() { }
    }

    private sealed class ScopeCapturingLogger(string category, ConcurrentQueue<CapturedEntry> entries) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            entries.Enqueue(new CapturedEntry(category, logLevel, formatter(state, exception)));
    }
}
