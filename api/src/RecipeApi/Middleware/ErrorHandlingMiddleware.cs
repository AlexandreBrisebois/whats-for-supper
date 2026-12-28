using System.Diagnostics;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Diagnostics;
using RecipeApi.Infrastructure;

namespace RecipeApi.Middleware;

public sealed class ApiExceptionHandler(ILogger<ApiExceptionHandler> logger) : IExceptionHandler
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        var sanitizedMethod = HostingPathMasker.SanitizeForLog(httpContext.Request.Method);
        var maskedPath = HostingPathMasker.Mask(httpContext.Request.Path);
        if (exception is KeyNotFoundException or ArgumentException or UnauthorizedAccessException)
        {
            logger.LogWarning("Request error for {Method} {Path}: {Message}", sanitizedMethod, maskedPath, exception.Message);
        }
        else
        {
            logger.LogError(exception, "Unhandled exception for {Method} {Path}", sanitizedMethod, maskedPath);
        }

        var statusCode = exception switch
        {
            KeyNotFoundException => (int)HttpStatusCode.NotFound,
            ArgumentException => (int)HttpStatusCode.BadRequest,
            UnauthorizedAccessException => (int)HttpStatusCode.Unauthorized,
            _ => (int)HttpStatusCode.InternalServerError
        };

        var traceId = Activity.Current is { } activity && activity.TraceId != default
            ? activity.TraceId.ToString()
            : httpContext.TraceIdentifier;
        if (!string.IsNullOrEmpty(traceId))
        {
            httpContext.Response.Headers["X-Trace-Id"] = traceId;
        }

        httpContext.Response.ContentType = "application/json";
        httpContext.Response.StatusCode = statusCode;

        var response = new
        {
            status = statusCode,
            message = statusCode == (int)HttpStatusCode.InternalServerError
                ? "An unexpected error occurred."
                : exception.Message
        };

        await httpContext.Response.WriteAsync(JsonSerializer.Serialize(response, JsonOptions), cancellationToken);
        return true;
    }
}
