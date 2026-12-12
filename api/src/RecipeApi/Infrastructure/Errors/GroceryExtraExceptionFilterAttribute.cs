using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using RecipeApi.Dto;
using RecipeApi.Services;

namespace RecipeApi.Infrastructure.Errors;

/// <summary>Maps grocery extra domain exceptions to their responses.</summary>
public sealed class GroceryExtraExceptionFilterAttribute : ExceptionFilterAttribute
{
    public override void OnException(ExceptionContext context)
    {
        IActionResult? result = context.Exception switch
        {
            GroceryExtraValidationException ex => new BadRequestObjectResult(new { message = ex.Message }),
            GroceryExtraNotFoundException => new NotFoundResult(),
            GroceryExtraConflictException ex => new ConflictObjectResult(
                new GroceryExtraConflictResponse(ex.Message, ex.Current is null, ex.Current)),
            _ => null
        };
        if (result is null) return;

        context.Result = result;
        context.ExceptionHandled = true;
    }
}
