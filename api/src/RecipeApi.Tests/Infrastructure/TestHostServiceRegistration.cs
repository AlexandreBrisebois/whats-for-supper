using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Authorization;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Middleware;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Workflow;

namespace RecipeApi.Tests.Infrastructure;

internal sealed record TestHostOptions(
    string DataRoot,
    string DbName,
    string TestSecret,
    bool EnableAuth,
    IChatClient? ChatClient,
    IClock? Clock,
    ISearchTelemetry? Telemetry,
    IReadOnlyDictionary<string, string?> ConfigurationOverrides,
    Func<IServiceProvider> GetServices);

internal static class TestHostServiceRegistration
{
    public static void ConfigureConfiguration(WebApplicationBuilder builder, TestHostOptions options)
    {
        Directory.CreateDirectory(options.DataRoot);

        var configuration = new Dictionary<string, string?>
        {
            ["Logging:LogLevel:Default"] = "Warning",
            ["Logging:LogLevel:Microsoft.AspNetCore"] = "Warning",
            ["DataRoot"] = options.DataRoot,
            ["HEARTH_SECRET"] = options.TestSecret,
        };
        foreach (var (key, value) in options.ConfigurationOverrides)
        {
            configuration[key] = value;
        }

        builder.Configuration.AddInMemoryCollection(configuration);
    }

    public static Mock<IWorkflowOrchestrator> ConfigureServices(WebApplicationBuilder builder, TestHostOptions options)
    {
        if (options.EnableAuth)
        {
            builder.Services
                .AddAuthentication(HearthAuthenticationOptions.DefaultScheme)
                .AddScheme<HearthAuthenticationOptions, HearthAuthenticationHandler>(
                    HearthAuthenticationOptions.DefaultScheme,
                    opts => opts.Secret = options.TestSecret);
            builder.Services.AddAuthorization();
        }

        builder.Services
            .AddControllers(mvcOptions =>
            {
                mvcOptions.Filters.Add<SuccessWrappingFilter>();
                mvcOptions.ModelBinderProviders.Insert(0, new FamilyMemberIdModelBinderProvider());
                if (options.EnableAuth)
                {
                    var policy = new AuthorizationPolicyBuilder()
                        .RequireAuthenticatedUser()
                        .Build();
                    mvcOptions.Filters.Add(new AuthorizeFilter(policy));
                }
            })
            .AddApplicationPart(typeof(RecipeApi.Controllers.HealthController).Assembly)
            .AddJsonOptions(opts =>
            {
                opts.JsonSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
                opts.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
                opts.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
                opts.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
            });

        PdfCaptureOpenApi.AddServices(builder.Services);
        builder.Services.AddExceptionHandler<ApiExceptionHandler>();
        builder.Services
            .AddRecoveryAndStorageServices()
            .AddRecipeServices(builder.Configuration)
            .AddScheduleAndGroceryServices()
            .AddSearchServices(
                builder.Configuration)
            .AddWfsMcpServices();

        builder.Services.TryAddSingleton(TimeProvider.System);
        builder.Services.TryAddSingleton<AiExceptionHandler>();
        builder.Services.TryAddSingleton<IPdfPageRenderer, PdfProcessRenderer>();
        builder.Services.TryAddSingleton<IAiCapabilityService>(_ =>
        {
            var aiCapability = new Mock<IAiCapabilityService>();
            aiCapability.SetupGet(x => x.Status).Returns(AiCapabilityStatus.Active);
            aiCapability.SetupGet(x => x.IsActive).Returns(true);
            aiCapability.Setup(x => x.CheckAgainAsync(It.IsAny<CancellationToken>()))
                .ReturnsAsync(AiCapabilityStatus.Active);
            aiCapability.Setup(x => x.RecordExceptionAsync(It.IsAny<Exception>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(false);
            return aiCapability.Object;
        });

        var mockEmbedding = new Mock<IEmbeddingProvider>();
        mockEmbedding.Setup(e => e.GenerateAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new float[1536]);
        builder.Services.AddSingleton<IEmbeddingProvider>(mockEmbedding.Object);

        builder.Services.AddSingleton(new RecipeSearchRolloutOptions
        {
            Semantic = new RecipeSemanticSearchOptions
            {
                Enabled = builder.Configuration.GetValue<bool?>("WFS_ENABLE_SEMANTIC_RETRIEVAL")
                    ?? builder.Configuration["Tests:PostgresConnectionString"] is not null
            }
        });

        if (options.ChatClient is not null)
        {
            builder.Services.AddSingleton(options.ChatClient);
        }
        else
        {
            builder.Services.AddSingleton<IChatClient>(_ => new StubChatClient(null));
        }
        builder.Services.AddKeyedSingleton<IChatClient>(AiChatClients.Lite, (sp, _) => sp.GetRequiredService<IChatClient>());

        if (options.Clock is not null)
        {
            builder.Services.AddSingleton(options.Clock);
        }

        if (options.Telemetry is not null)
        {
            builder.Services.AddSingleton(options.Telemetry);
        }

        var orchestratorMock = TestWorkflowOrchestratorFactory.Create(
            options.GetServices,
            options.ConfigurationOverrides);
        builder.Services.AddSingleton<IWorkflowOrchestrator>(orchestratorMock.Object);
        builder.Services.AddScoped<WorkflowResumeService>();
        if (options.ConfigurationOverrides.GetValueOrDefault("Tests:RealWorkflowOrchestrator") == "true")
        {
            builder.Services.AddScoped<WorkflowRepository>();
            builder.Services.AddScoped<IWorkflowOrchestrator, WorkflowOrchestrator>();
        }

        if (options.ConfigurationOverrides.GetValueOrDefault("Tests:LocalRecipeStore") == "true")
        {
            builder.Services.AddSingleton<IRecipeStore, LocalRecipeStore>();
        }
        else
        {
            builder.Services.AddSingleton<IRecipeStore, InMemoryRecipeStore>();
        }

        builder.Services.AddDbContext<RecipeDbContext>(opts =>
        {
            var postgres = options.ConfigurationOverrides.GetValueOrDefault("Tests:PostgresConnectionString");
            if (postgres is not null)
            {
                opts.UseNpgsql(postgres);
            }
            else
            {
                opts.UseTestDatabase(options.DbName);
            }
        });

        if (options.ConfigurationOverrides.GetValueOrDefault("Tests:HttpUrl") is { } httpUrl)
        {
            builder.WebHost.UseKestrel().UseUrls(httpUrl);
        }
        else
        {
            builder.WebHost.UseTestServer();
        }

        return orchestratorMock;
    }

    public static async Task<Guid> EnsureDatabaseSeededAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        await db.Database.EnsureCreatedAsync();

        var seededAt = scope.ServiceProvider.GetRequiredService<IClock>().UtcNow;
        var member = await db.FamilyMembers.FirstOrDefaultAsync(m => m.Name == "CI Test User");
        if (member is null)
        {
            member = new FamilyMember
            {
                Name = "CI Test User",
                CreatedAt = seededAt,
                UpdatedAt = seededAt
            };
            db.FamilyMembers.Add(member);
            await db.SaveChangesAsync();
        }

        return member.Id;
    }
}
