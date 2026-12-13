using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using RecipeApi.Dto;
using RecipeApi.Services;

namespace RecipeApi.Infrastructure.Errors;

/// <summary>
/// Maps schedule domain conflicts to 409 responses. Framework exceptions stay with their endpoints,
/// whose messages depend on the request.
/// </summary>
public sealed class ScheduleExceptionFilterAttribute : ExceptionFilterAttribute
{
    public override void OnException(ExceptionContext context)
    {
        object? payload = context.Exception switch
        {
            VotingConflictException
                or TomorrowMoveConflictException
                or DeferScheduleConflictException
                or AssignmentConflictException
                or PreparationConflictException
                or DishConflictException
                or RemovalConflictException
                or ServingConflictException => new { message = context.Exception.Message },
            NonCookingPlanConflictException ex => new { status = StatusCodes.Status409Conflict, message = ex.Message },
            GroceryMutationConflictException ex => GroceryPayload(ex),
            _ => null
        };
        if (payload is null) return;

        context.Result = new ConflictObjectResult(payload);
        context.ExceptionHandled = true;
    }

    private static Dictionary<string, object> GroceryPayload(GroceryMutationConflictException error)
    {
        var payload = new Dictionary<string, object> { ["code"] = error.Code };
        if (error.Current is not null) payload["current"] = error.Current;
        if (error.Absent) payload["absent"] = true;
        return payload;
    }
}
