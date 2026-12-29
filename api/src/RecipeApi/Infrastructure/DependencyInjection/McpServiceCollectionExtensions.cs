using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using RecipeApi.Mcp;
using RecipeApi.Mcp.Tools;

namespace RecipeApi.Infrastructure.DependencyInjection;

public static class McpServiceCollectionExtensions
{
    public const string EndpointPath = "/mcp";

    internal static readonly JsonSerializerOptions ToolJsonOptions = new(JsonDefaults.CamelCase)
    {
        TypeInfoResolver = new DefaultJsonTypeInfoResolver()
    };

    public static IServiceCollection AddWfsMcpServices(this IServiceCollection services)
    {
        services.AddHttpContextAccessor();
        services.AddScoped<McpAgentContext>();
        services
            .AddMcpServer()
            .WithHttpTransport(options =>
            {
                options.Stateless = true;
            })
            .WithTools<SuggestionMcpTools>(ToolJsonOptions)
            .WithTools<RecipeMcpTools>(ToolJsonOptions)
            .WithTools<MealPlanMcpTools>(ToolJsonOptions);
        return services;
    }

    public static void MapWfsMcpEndpoint(this WebApplication app, bool requireAuthorization = true)
    {
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments(EndpointPath, StringComparison.OrdinalIgnoreCase))
            {
                if (requireAuthorization && context.User?.Identity?.IsAuthenticated != true)
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    return;
                }

                if (!AgentIdResolver.TryResolve(context.Request.Headers, out var agentId))
                {
                    context.Response.StatusCode = StatusCodes.Status400BadRequest;
                    await context.Response.WriteAsJsonAsync(new
                    {
                        error = $"A valid {AgentIdResolver.HeaderName} header (1-{AgentIdResolver.MaxLength} ASCII identifier characters matching ^[A-Za-z0-9._-]+$) is required."
                    });
                    return;
                }

                context.Items[AgentIdResolver.HeaderName] = agentId;
            }

            await next();
        });

        var endpoint = app.MapMcp(EndpointPath).ExcludeFromDescription();
        if (requireAuthorization)
        {
            endpoint.RequireAuthorization();
        }
    }
}
