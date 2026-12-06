using System.Net;
using System.Text.Json;
using RecipeApi.Infrastructure;

namespace RecipeApi.Middleware;

public class ErrorHandlingMiddleware(RequestDelegate next, ILogger<ErrorHandlingMiddleware> logger)
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (Exception ex)
        {
            var sanitizedMethod = (context.Request.Method ?? string.Empty).Replace("\r", string.Empty).Replace("\n", string.Empty);
            var maskedPath = HostingPathMasker.Mask(context.Request.Path);
            if (ex is KeyNotFoundException or ArgumentException or UnauthorizedAccessException)
            {
                logger.LogWarning("Request error for {Method} {Path}: {Message}", sanitizedMethod, maskedPath, ex.Message);
            }
            else
            {
                logger.LogError(ex, "Unhandled exception for {Method} {Path}", sanitizedMethod, maskedPath);
            }
            await HandleExceptionAsync(context, ex);
        }
    }

    private static async Task HandleExceptionAsync(HttpContext context, Exception exception)
    {
        context.Response.ContentType = "application/json";
        context.Response.StatusCode = exception switch
        {
            KeyNotFoundException => (int)HttpStatusCode.NotFound,
            ArgumentException => (int)HttpStatusCode.BadRequest,
            UnauthorizedAccessException => (int)HttpStatusCode.Unauthorized,
            _ => (int)HttpStatusCode.InternalServerError
        };

        var response = new
        {
            status = context.Response.StatusCode,
            message = context.Response.StatusCode == (int)HttpStatusCode.InternalServerError
                ? "An unexpected error occurred."
                : exception.Message
        };

        await context.Response.WriteAsync(JsonSerializer.Serialize(response, JsonOptions));
    }
}
