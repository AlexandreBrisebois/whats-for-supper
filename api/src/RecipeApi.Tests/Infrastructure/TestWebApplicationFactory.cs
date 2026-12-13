using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Middleware;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>
/// Builds a real <see cref="WebApplication"/> backed by <see cref="TestServer"/>,
/// wiring up the same services and middleware as Program.cs but using an
/// in-memory EF Core database and in-memory storage implementations.
///
/// Use <see cref="CreateAsync(ISearchTelemetry?)"/> to start the server, then <see cref="CreateClient"/>
/// to get an HttpClient wired to it.  Implements <see cref="IAsyncDisposable"/> —
/// wrap in <c>await using</c> or use xUnit's <c>IAsyncLifetime</c> interface.
/// </summary>
public sealed class TestWebApplicationFactory : IAsyncDisposable
{
    /// <summary>Fixed secret used by <see cref="CreateWithAuthAsync"/> and auth-aware test clients.</summary>
    public const string TestSecret = "test-hearth-secret";

    public Guid DefaultFamilyMemberId { get; private set; }
    public Mock<IWorkflowOrchestrator> WorkflowOrchestratorMock { get; private set; } = null!;

    private WebApplication? _app;
    private readonly string _dbName = $"TestDb_{Guid.NewGuid():N}";
    private readonly string _dataRoot = Path.Combine(Path.GetTempPath(), $"wfs-test-{Guid.NewGuid():N}");
    private readonly bool _enableAuth;
    private readonly IChatClient? _chatClient;
    private readonly IClock? _clock;
    private readonly Action<WebApplication>? _configureApplication;
    private readonly Action<IServiceCollection>? _configureServices;
    private readonly Dictionary<string, string?> _configurationOverrides = [];

    private ISearchTelemetry? _telemetry;

    private TestWebApplicationFactory(
        bool enableAuth = false,
        Dictionary<string, string?>? configurationOverrides = null,
        IChatClient? chatClient = null,
        IClock? clock = null,
        Action<WebApplication>? configureApplication = null,
        Action<IServiceCollection>? configureServices = null)
    {
        _enableAuth = enableAuth;
        _chatClient = chatClient;
        _clock = clock;
        _configureApplication = configureApplication;
        _configureServices = configureServices;
        if (configurationOverrides is not null)
        {
            _configurationOverrides = configurationOverrides;
        }
    }

    /// <summary>Factory with auth disabled — for business-logic tests.</summary>
    public static async Task<TestWebApplicationFactory> CreateAsync(ISearchTelemetry? telemetry = null)
    {
        var factory = new TestWebApplicationFactory(enableAuth: false) { _telemetry = telemetry };
        await factory.StartAsync();
        return factory;
    }

    public static async Task<TestWebApplicationFactory> CreateAsync(Dictionary<string, string?> configurationOverrides)
    {
        var factory = new TestWebApplicationFactory(enableAuth: false, configurationOverrides);
        await factory.StartAsync();
        return factory;
    }

    public static async Task<TestWebApplicationFactory> CreateAsync(IChatClient chatClient)
    {
        var factory = new TestWebApplicationFactory(enableAuth: false, chatClient: chatClient);
        await factory.StartAsync();
        return factory;
    }

    /// <summary>Factory with a deterministic application clock for calendar-sensitive integration tests.</summary>
    public static async Task<TestWebApplicationFactory> CreateAsync(IClock clock)
    {
        var factory = new TestWebApplicationFactory(enableAuth: false, clock: clock);
        await factory.StartAsync();
        return factory;
    }

    /// <summary>
    /// Factory with full HearthSecret auth enforcement enabled — for auth contract tests.
    /// Use <see cref="CreateAuthenticatedClient"/> to get a pre-credentialed client,
    /// or <see cref="CreateClient"/> for an unauthenticated one.
    /// </summary>
    public static async Task<TestWebApplicationFactory> CreateWithAuthAsync(
        IClock? clock = null,
        Dictionary<string, string?>? configurationOverrides = null,
        Action<WebApplication>? configureApplication = null,
        Action<IServiceCollection>? configureServices = null)
    {
        var factory = new TestWebApplicationFactory(
            enableAuth: true,
            configurationOverrides,
            clock: clock,
            configureApplication: configureApplication,
            configureServices: configureServices);
        await factory.StartAsync();
        return factory;
    }

    private async Task StartAsync()
    {
        var builder = WebApplication.CreateBuilder();
        var options = new TestHostOptions(
            DataRoot: _dataRoot,
            DbName: _dbName,
            TestSecret: TestSecret,
            EnableAuth: _enableAuth,
            ChatClient: _chatClient,
            Clock: _clock,
            Telemetry: _telemetry,
            ConfigurationOverrides: _configurationOverrides,
            GetServices: () => _app!.Services);

        try
        {
            TestHostServiceRegistration.ConfigureConfiguration(builder, options);
            WorkflowOrchestratorMock = TestHostServiceRegistration.ConfigureServices(builder, options);

            _configureServices?.Invoke(builder.Services);
            _app = builder.Build();
            _ = _app.Services.GetRequiredService<DeploymentCalendar>();

            DefaultFamilyMemberId = await TestHostServiceRegistration.EnsureDatabaseSeededAsync(_app.Services);

            // ── Middleware & routing (mirrors Program.cs) ─────────────────────────
            _app.UseMiddleware<ErrorHandlingMiddleware>();
            if (_enableAuth)
            {
                _app.UseAuthentication();
                _app.UseAuthorization();
            }
            _app.UseMiddleware<RecoveryBoundaryMiddleware>();
            _app.MapControllers();
            _configureApplication?.Invoke(_app);
            _app.MapOpenApi();

            await _app.StartAsync();
        }
        catch
        {
            await DisposeAsync();
            throw;
        }
    }

    public string HttpAddress => _app!.Services.GetRequiredService<IServer>()
        .Features.Get<IServerAddressesFeature>()!.Addresses.Single();

    /// <summary>Returns an unauthenticated HttpClient connected to the test server.</summary>
    public HttpClient CreateClient()
    {
        var client = _configurationOverrides.GetValueOrDefault("Tests:HttpUrl") is not null
            ? new HttpClient { BaseAddress = new Uri(HttpAddress) }
            : _app?.GetTestClient()
                ?? throw new InvalidOperationException("Factory not started — call CreateAsync() first.");

        // Demo mutations must state the generation they observed; a fresh database is still on the first one.
        if (_configurationOverrides.GetValueOrDefault("DEMO_MODE") == "true"
            && !_configurationOverrides.ContainsKey("Tests:PostgresConnectionString"))
        {
            client.DefaultRequestHeaders.Add(DemoGenerationProtocol.Header, Guid.Empty.ToString());
        }

        return client;
    }

    /// <summary>
    /// Returns an HttpClient pre-credentialed with <see cref="TestSecret"/> via
    /// <c>X-Hearth-Secret</c>. Only meaningful when the factory was created via
    /// <see cref="CreateWithAuthAsync"/>.
    /// </summary>
    public HttpClient CreateAuthenticatedClient()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add("X-Hearth-Secret", TestSecret);
        return client;
    }

    /// <summary>Convenience accessor for the service provider.</summary>
    public IServiceProvider Services =>
        _app?.Services
        ?? throw new InvalidOperationException("Factory not started — call CreateAsync() first.");

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            await _app.DisposeAsync();
        }

        PostgresTestDatabase.Release(_dbName);

        if (Directory.Exists(_dataRoot))
        {
            Directory.Delete(_dataRoot, recursive: true);
        }
    }
}
