using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using RecipeApi.Dto;
using RecipeApi.Services;

namespace RecipeApi.Infrastructure.Errors;

/// <summary>Maps hosting domain exceptions to <see cref="HostingErrorDto"/> responses.</summary>
public sealed class HostingExceptionFilterAttribute : ExceptionFilterAttribute
{
    public override void OnException(ExceptionContext context)
    {
        var error = context.Exception switch
        {
            HostingValidationException ex => new HostingErrorDto(StatusCodes.Status400BadRequest, ex.Code, ex.Message),
            HostingForbiddenException ex => new HostingErrorDto(StatusCodes.Status403Forbidden, ex.Code, ex.Message),
            HostingNotFoundException ex => new HostingErrorDto(StatusCodes.Status404NotFound, ex.Code, ex.Message),
            HostingConflictException ex => new HostingErrorDto(
                StatusCodes.Status409Conflict, ex.Code, ex.Message, ex.CurrentStatus, ex.OccasionId, ex.OccasionTitle),
            HostingGoneException ex => new HostingErrorDto(StatusCodes.Status410Gone, ex.Code, ex.Message),
            HostingTooManyRequestsException ex => new HostingErrorDto(StatusCodes.Status429TooManyRequests, ex.Code, ex.Message),
            HostingSecretUnavailableException ex => new HostingErrorDto(
                StatusCodes.Status503ServiceUnavailable, "SECRET_NOT_CONFIGURED", ex.Message),
            _ => null
        };
        if (error is null) return;

        if (context.Exception is HostingTooManyRequestsException limited)
            context.HttpContext.Response.Headers.RetryAfter = limited.RetryAfterSeconds.ToString(CultureInfo.InvariantCulture);

        context.Result = new ObjectResult(error) { StatusCode = error.Status };
        context.ExceptionHandled = true;
    }
}
