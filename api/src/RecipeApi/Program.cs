using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Serilog;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Middleware;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Authorization;
using Microsoft.Extensions.Options;

// Isolated native worker entrypoint: no web host, database, credentials or workflow bootstrap.
if (args.Length > 0 && args[0] == "--render-pdf")
{
    return PdfNativeWorker.Run(args);
}

if (args.Length > 0 && args[0] == "--healthcheck")
{
    return await HealthCheckCli.RunAsync(args);
}

// Bootstrap logger for startup errors before full Serilog is configured.
Log.Logger = new LoggerConfiguration()
    .WriteTo.Console()
    .CreateBootstrapLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);
    // ── Serilog ──────────────────────────────────────────────────────────────
    builder.Host.UseSerilog((ctx, services, config) =>
        config.ReadFrom.Configuration(ctx.Configuration)
              .ReadFrom.Services(services)
              .Enrich.FromLogContext());

    // ── Controllers / JSON ───────────────────────────────────────────────────
    builder.Services.AddControllers(options =>
        {
            options.Filters.Add<SuccessWrappingFilter>();
            options.ModelBinderProviders.Insert(0, new FamilyMemberIdModelBinderProvider());

            // Enforce HearthSecret authentication globally
            var policy = new AuthorizationPolicyBuilder()
                .RequireAuthenticatedUser()
                .Build();
            options.Filters.Add(new AuthorizeFilter(policy));
        })
        .AddJsonOptions(options =>
        {
            options.JsonSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
            options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
            options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
            options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
        });

    PdfCaptureOpenApi.AddServices(builder.Services);
    builder.Services.AddHttpClient("", client =>
    {
        client.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
        client.DefaultRequestHeaders.Add("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8");
        client.DefaultRequestHeaders.Add("Accept-Language", "en-US,en;q=0.9");
    });

    // ── Application services ─────────────────────────────────────────────────
    builder.Services
        .AddRecoveryAndStorageServices()
        .AddRecipeServices(builder.Configuration)
        .AddScheduleAndGroceryServices()
        .AddSearchServices(builder.Configuration)
        .AddWorkflowServices(builder.Configuration)
        .AddAiServices(builder.Configuration);

    // ── Database ─────────────────────────────────────────────────────────────
    // Resolve the connection string lazily (at first DbContext creation) so that
    // integration-test factories can replace this registration before it is used.
    builder.Services.AddDbContext<RecipeDbContext>((serviceProvider, options) =>
    {
        var configuration = serviceProvider.GetRequiredService<IConfiguration>();
        var postgresEnv = Environment.GetEnvironmentVariable("POSTGRES_CONNECTION_STRING");
        var defaultConn = configuration.GetConnectionString("DefaultConnection");

        var raw = !string.IsNullOrWhiteSpace(postgresEnv) ? postgresEnv
                : !string.IsNullOrWhiteSpace(defaultConn) ? defaultConn
                : null;

        if (raw == null)
        {
            throw new InvalidOperationException(
                "Database connection string not configured. " +
                "Please set the 'POSTGRES_CONNECTION_STRING' environment variable " +
                "or define 'ConnectionStrings:DefaultConnection' in appsettings.json.");
        }

        var masked = ConnectionStringHelper.MaskPassword(raw);
        Log.Information("Using database connection: {ConnectionString}", masked);

        // Npgsql requires ADO.NET keyword=value format; convert postgres:// URI if needed.
        var connectionString = ConnectionStringHelper.NormalizeForNpgsql(raw);
        options.UseNpgsql(connectionString);
    });

    // ── CORS ─────────────────────────────────────────────────────────────────
    // Support a single comma-separated string (CORS_ALLOWED_ORIGINS=http://a,http://b)
    var rawAllowedOrigins = builder.Configuration["Cors:AllowedOrigins"] ?? "";
    var allowedOrigins = rawAllowedOrigins.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    builder.Services.AddCors(options =>
        options.AddDefaultPolicy(policy =>
        {
            policy.WithOrigins(allowedOrigins)
                  .AllowAnyHeader()
                  .AllowAnyMethod()
                  .WithExposedHeaders(DemoGenerationProtocol.Header, "Retry-After");

            if (allowedOrigins.Any() && !allowedOrigins.Contains("*"))
            {
                policy.AllowCredentials();
            }
        }));

    // ── Authentication ───────────────────────────────────────────────────────
    var hearthSecret = builder.Configuration["HEARTH_SECRET"];
    if (string.IsNullOrWhiteSpace(hearthSecret))
    {
        Log.Warning("HEARTH_SECRET is not set. API protection will be degraded or disabled.");
    }

    builder.Services.AddAuthentication(HearthAuthenticationOptions.DefaultScheme)
        .AddScheme<HearthAuthenticationOptions, HearthAuthenticationHandler>(
            HearthAuthenticationOptions.DefaultScheme,
            options =>
            {
                options.Secret = hearthSecret ?? "";
            });

    builder.Services.AddAuthorization();

    // ── Forwarded Headers ─────────────────────────────────────────────────────
    builder.Services.Configure<ForwardedHeadersOptions>(options =>
    {
        options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        // Trust all networks/proxies in containerized environment behind Traefik
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
    });

    // ── Build ─────────────────────────────────────────────────────────────────
    var app = builder.Build();
    _ = app.Services.GetRequiredService<IOptions<GeminiOptions>>().Value;
    _ = app.Services.GetRequiredService<DeploymentCalendar>();
    _ = app.Services.GetRequiredService<RecipeRotationOptions>();
    _ = app.Services.GetRequiredService<HistoricalInterestOptions>();

    Log.Information("DataRoot: {DataRoot}", app.Services.GetRequiredService<DataRootResolver>().Root.ToString());
    Log.Information("RecipesRoot: {RecipesRoot}", app.Services.GetRequiredService<RecipesRootResolver>().Root.ToString());
    Log.Information("WorkflowRoot: {WorkflowRoot}", app.Services.GetRequiredService<WorkflowRootResolver>().Root.ToString());

    // ── Initialize data directories ─────────────────────────────────────────
    var recipesResolver = app.Services.GetRequiredService<RecipesRootResolver>();
    var recipesDir = recipesResolver.Root;
    Directory.CreateDirectory(recipesDir);
    Log.Information("Ensured recipes directory exists at {RecipesDir}", recipesDir);

    var workflowResolver = app.Services.GetRequiredService<WorkflowRootResolver>();
    var workflowsDir = workflowResolver.Root;
    WorkflowSeeder.SeedCoreWorkflows(workflowsDir, Log.Logger);

    // ── Middleware pipeline ───────────────────────────────────────────────────
    app.UseForwardedHeaders();

    if (app.Environment.IsDevelopment())
    {
        app.MapOpenApi();
    }

    app.UseMiddleware<ErrorHandlingMiddleware>();
    app.UseSerilogRequestLogging(opts =>
    {
        HostingPathMasker.ConfigureRequestLogging(opts);
    });

    app.UseCors();
    app.UseAuthentication();
    app.UseAuthorization();
    app.UseMiddleware<RecoveryBoundaryMiddleware>();
    app.MapControllers();

    // Seed baseline vocabulary, migrate legacy recipes, and reconcile derivation changes before HTTP traffic and hosted workers begin.
    await using (var scope = app.Services.CreateAsyncScope())
    {
        var services = scope.ServiceProvider;
        await services.GetRequiredService<RecoverySnapshotService>().ResumeIfInterruptedAsync(CancellationToken.None);
        await services.GetRequiredService<FoodVocabularySeeder>().EnsureSeededAsync(CancellationToken.None);
        await services.GetRequiredService<RecipeStartupMigrator>().MigrateAsync(CancellationToken.None);
        await services.GetRequiredService<SupperProjectionInvalidation>().ReconcileActivationAsync(
            services.GetRequiredService<RecoveryBoundary>(), services.GetRequiredService<RecoverySnapshotService>(), CancellationToken.None);
    }
    await app.RunAsync();
}
catch (Exception ex) when (ex is not OperationCanceledException && ex.GetType().Name != "StopTheHostException")
{
    Log.Fatal(ex, "Application terminated unexpectedly");
    return 1;
}
finally
{
    await Log.CloseAndFlushAsync();
}

return 0;

// Exposes the compiler-generated Program class to the test assembly.
public partial class Program { }
