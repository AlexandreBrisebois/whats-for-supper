using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace RecipeApi.Infrastructure;

public class SuccessWrappingFilter(ILogger<SuccessWrappingFilter> logger) : IAsyncResultFilter
{
    public async Task OnResultExecutionAsync(ResultExecutingContext context, ResultExecutionDelegate next)
    {
        if (context.Result is ObjectResult objectResult &&
            (objectResult.StatusCode ?? context.HttpContext.Response.StatusCode) is >= 200 and < 300)
        {
            var value = objectResult.Value;

            if (value != null)
            {
                var type = value.GetType();
                var shouldSkip = ShouldSkip(context, value);

                if (shouldSkip)
                {
                    logger.LogDebug("Skipping wrapping for type {TypeName}", type.Name);
                }
                else
                {
                    logger.LogDebug("Wrapping result for type {TypeName} in {{ data: ... }}", type.Name);
                    objectResult.Value = new { data = value };
                }
            }
        }

        await next();
    }

    private static bool ShouldSkip(ResultExecutingContext context, object value)
    {
        if (context.ActionDescriptor.EndpointMetadata.Any(m => m is SkipWrappingAttribute))
            return true;

        var type = value.GetType();

        if (type.Name.Contains("AnonymousType") && type.GetProperty("data") != null)
            return true;

        if (type.Name.EndsWith("ResponseDto") && !type.Name.StartsWith("WorkflowTrigger"))
            return true;

        if ((type.Name.EndsWith("Response") || type.Name.EndsWith("BundleDto")) && !type.Name.StartsWith("WorkflowTrigger"))
            return true;

        return false;
    }
}
