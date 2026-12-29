using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpLogging;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Console;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Middleware;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Authorization;
using Microsoft.Extensions.Options;

if (args.Length > 0 && args[0] == "--render-pdf")
{
    return PdfNativeWorker.Run(args);
}

if (args.Length > 0 && args[0] == "--healthcheck")
{
    return await HealthCheckCli.RunAsync(args);
}

try
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Logging.ClearProviders();
    builder.Logging.AddConsole(options => options.FormatterName = RedactingJsonConsoleFormatter.FormatterName);
    builder.Logging.AddConsoleFormatter<RedactingJsonConsoleFormatter, JsonConsoleFormatterOptions>(options =>
    {
        options.IncludeScopes = true;
        options.TimestampFormat = "O";
        options.UseUtcTimestamp = true;
        options.JsonWriterOptions = new JsonWriterOptions { Indented = false };
    });
    builder.Logging.Configure(options =>
    {
        options.ActivityTrackingOptions =
            ActivityTrackingOptions.TraceId |
            ActivityTrackingOptions.SpanId |
            ActivityTrackingOptions.ParentId;
    });

    builder.Services.AddHttpLogging(options =>
    {
        options.CombineLogs = true;
        options.LoggingFields = HttpLoggingFields.Duration | HttpLoggingFields.ResponseStatusCode;
    });
    builder.Services.AddHttpLoggingInterceptor<HostingPathLoggingInterceptor>();
    builder.Services.AddExceptionHandler<ApiExceptionHandler>();

    builder.Services.AddControllers(options =>
        {
            options.Filters.Add<SuccessWrappingFilter>();
            options.ModelBinderProviders.Insert(0, new FamilyMemberIdModelBinderProvider());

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

    builder.Services
        .AddRecoveryAndStorageServices()
        .AddRecipeServices(builder.Configuration)
        .AddScheduleAndGroceryServices()
        .AddSearchServices(builder.Configuration)
        .AddWorkflowServices(builder.Configuration)
        .AddAiServices(builder.Configuration)
        .AddWfsMcpServices();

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
        serviceProvider.GetRequiredService<ILoggerFactory>()
            .CreateLogger("RecipeApi.Database")
            .LogInformation("Using database connection: {ConnectionString}", masked);

        var connectionString = ConnectionStringHelper.NormalizeForNpgsql(raw);
        options.UseNpgsql(connectionString);
    });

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

    var hearthSecret = builder.Configuration["HEARTH_SECRET"];

    builder.Services.AddAuthentication(HearthAuthenticationOptions.DefaultScheme)
        .AddScheme<HearthAuthenticationOptions, HearthAuthenticationHandler>(
            HearthAuthenticationOptions.DefaultScheme,
            options =>
            {
                options.Secret = hearthSecret ?? "";
            });

    builder.Services.AddAuthorization();

    builder.Services.Configure<ForwardedHeadersOptions>(options =>
    {
        options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
    });

    var app = builder.Build();
    var geminiOptions = app.Services.GetRequiredService<IOptions<GeminiOptions>>().Value;
    _ = app.Services.GetRequiredService<DeploymentCalendar>();
    _ = app.Services.GetRequiredService<RecipeRotationOptions>();
    _ = app.Services.GetRequiredService<HistoricalInterestOptions>();

    if (string.IsNullOrWhiteSpace(hearthSecret))
    {
        app.Logger.LogWarning("HEARTH_SECRET is not set. API protection will be degraded or disabled.");
    }
    if (string.IsNullOrWhiteSpace(geminiOptions.ApiKey))
    {
        app.Logger.LogWarning("GEMINI_API_KEY is not set. AI features will start unconfigured.");
    }

    app.Logger.LogInformation("AI configured: Endpoint={Endpoint}, Model={Model}, LiteModel={LiteModel}, HeroModel={HeroModel}, EmbeddingModel={EmbeddingModel} ({Dimensions}d)",
        geminiOptions.Endpoint, geminiOptions.ModelId, geminiOptions.LiteModelId, geminiOptions.ImageModelId, geminiOptions.EmbeddingModelId, geminiOptions.EmbeddingDimensions);
    app.Logger.LogInformation("DataRoot: {DataRoot}", app.Services.GetRequiredService<DataRootResolver>().Root.ToString());
    app.Logger.LogInformation("RecipesRoot: {RecipesRoot}", app.Services.GetRequiredService<RecipesRootResolver>().Root.ToString());
    app.Logger.LogInformation("WorkflowRoot: {WorkflowRoot}", app.Services.GetRequiredService<WorkflowRootResolver>().Root.ToString());

    var recipesResolver = app.Services.GetRequiredService<RecipesRootResolver>();
    var recipesDir = recipesResolver.Root;
    Directory.CreateDirectory(recipesDir);
    app.Logger.LogInformation("Ensured recipes directory exists at {RecipesDir}", recipesDir);

    app.UseForwardedHeaders();

    if (app.Environment.IsDevelopment())
    {
        app.MapOpenApi();
    }

    app.UseHttpLogging();
    app.UseExceptionHandler(_ => { });

    app.UseCors();
    app.UseAuthentication();
    app.UseAuthorization();
    app.UseMiddleware<RecoveryBoundaryMiddleware>();
    app.MapControllers();
    app.MapWfsMcpEndpoint(requireAuthorization: true);

    await using (var scope = app.Services.CreateAsyncScope())
    {
        var services = scope.ServiceProvider;
        await services.GetRequiredService<RecoverySnapshotService>().ResumeIfInterruptedAsync(CancellationToken.None);
        await services.GetRequiredService<FoodVocabularySeeder>().EnsureSeededAsync(CancellationToken.None);
        await services.GetRequiredService<SupperProjectionInvalidation>().ReconcileActivationAsync(
            services.GetRequiredService<RecoveryBoundary>(), services.GetRequiredService<RecoverySnapshotService>(), CancellationToken.None);
    }
    await app.RunAsync();
}
catch (Exception ex) when (ex is not OperationCanceledException && ex.GetType().Name != "StopTheHostException")
{
    using var fallbackFactory = LoggerFactory.Create(logging => logging.AddJsonConsole(options =>
    {
        options.TimestampFormat = "O";
        options.UseUtcTimestamp = true;
        options.JsonWriterOptions = new JsonWriterOptions { Indented = false };
    }));
    fallbackFactory.CreateLogger("RecipeApi.Host").LogCritical(ex, "Application terminated unexpectedly");
    return 1;
}

return 0;

public partial class Program { }
