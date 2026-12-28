using RecipeApi.Tests.Infrastructure;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RecipeApi.Data;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

[CollectionDefinition("Retired integration host", DisableParallelization = true)]
public sealed class RetirementHostCollection { }

[Collection("Retired integration host")]
public class TelemetryRetirementTests
{
    [Fact]
    public async Task Program_IgnoresLegacyExportConfiguration_AndRetainsOrdinaryDiagnostics()
    {
        var directory = Path.Combine(Path.GetTempPath(), "wfs-retirement-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        using var endpoint = new HttpListener();
        using var port = new TcpListener(IPAddress.Loopback, 0);
        port.Start();
        var origin = $"http://127.0.0.1:{((IPEndPoint)port.LocalEndpoint).Port}/";
        port.Stop();
        endpoint.Prefixes.Add(origin);
        endpoint.Start();
        var received = 0;
        var drain = Task.Run(async () =>
        {
            try
            {
                while (true)
                {
                    var request = await endpoint.GetContextAsync();
                    if (request.Request.Url!.AbsolutePath != "/probe") Interlocked.Increment(ref received);
                    await request.Request.InputStream.CopyToAsync(Stream.Null);
                    request.Response.StatusCode = 200;
                    request.Response.Close();
                }
            }
            catch (Exception error) when (error is HttpListenerException or ObjectDisposedException) { }
        });
        using var provider = new CaptureLoggerProvider();
        string[] registrations = [];
        try
        {
            using (var probe = new HttpClient()) Assert.True((await probe.GetAsync(origin + "probe")).IsSuccessStatusCode);
            await using var baseFactory = new WebApplicationFactory<Program>();
            await using (var factory = baseFactory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Testing");
                builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["DataRoot"] = directory,
                    ["HEARTH_SECRET"] = "synthetic-test-secret",
                    ["WFS_TELEMETRY_ENABLED"] = "true",
                    ["SENTRAME_OTLP_BASE"] = origin,
                    ["SENTRAME_SERVER_TOKEN"] = "synthetic-server-token",
                    ["OpenTelemetry:Endpoint"] = origin,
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
                    services.AddDbContext<RecipeDbContext>(options => options.UseTestDatabase("retirement-" + Guid.NewGuid()));
                    services.AddSingleton<ILoggerProvider>(provider);
                });
            }))
            {
                using var client = factory.CreateClient();
                using (var scope = factory.Services.CreateScope())
                {
                    await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().Database.EnsureCreatedAsync();
                    var logger = scope.ServiceProvider.GetRequiredService<ILogger<TelemetryRetirementTests>>();
                    logger.LogInformation("Synthetic ordinary diagnostic {Category}", "retained");
                    logger.LogWarning("Synthetic ordinary warning");
                    logger.LogError("Synthetic ordinary error");
                    scope.ServiceProvider.GetRequiredService<ISearchTelemetry>().Emit("synthetic_search_diagnostic", new() { ["resultCount"] = 0 });
                }
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/health")).StatusCode);
            }
            Assert.Contains(provider.Entries, e => e.Message.Contains("Synthetic ordinary diagnostic"));
            Assert.Contains(provider.Entries, e => e.Level == LogLevel.Warning && e.Message.Contains("Synthetic ordinary warning"));
            Assert.Contains(provider.Entries, e => e.Level == LogLevel.Error && e.Message.Contains("Synthetic ordinary error"));
            Assert.Contains(provider.Entries, e => e.Message.Contains("synthetic_search_diagnostic"));
            Assert.DoesNotContain(provider.Entries, e => e.Category.Contains("HttpLoggingMiddleware", StringComparison.Ordinal));
            Assert.False(Directory.Exists(Path.Combine(directory, "logs")));
            Assert.DoesNotContain(registrations, value => value.Contains("OpenTelemetry", StringComparison.Ordinal) || value.Contains("RecipeApi.Telemetry", StringComparison.Ordinal) || value.Contains("Serilog", StringComparison.Ordinal));
            Assert.Equal(0, Volatile.Read(ref received));
        }
        finally
        {
            endpoint.Stop();
            await drain;
            Directory.Delete(directory, recursive: true);
        }
    }

    private sealed record LogEntry(string Category, LogLevel Level, string Message);

    private sealed class CaptureLoggerProvider : ILoggerProvider
    {
        public ConcurrentQueue<LogEntry> Entries { get; } = new();
        public ILogger CreateLogger(string categoryName) => new CaptureLogger(categoryName, Entries);
        public void Dispose() { }
    }

    private sealed class CaptureLogger(string category, ConcurrentQueue<LogEntry> entries) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            entries.Enqueue(new LogEntry(category, logLevel, formatter(state, exception)));
    }
}
