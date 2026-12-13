using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace RecipeApi.Infrastructure;

public class FamilyMemberIdModelBinder : IModelBinder
{
    public Task BindModelAsync(ModelBindingContext bindingContext)
    {
        if (bindingContext == null)
        {
            throw new ArgumentNullException(nameof(bindingContext));
        }

        var headerValue = bindingContext.HttpContext.Request.Headers["X-Family-Member-Id"].FirstOrDefault();
        if (!string.IsNullOrEmpty(headerValue) && Guid.TryParse(headerValue, out var headerGuid))
        {
            bindingContext.Result = ModelBindingResult.Success(headerGuid);
            return Task.CompletedTask;
        }

        if (bindingContext.HttpContext.Request.Cookies.TryGetValue("x-family-member-id", out var cookieValue) &&
            !string.IsNullOrEmpty(cookieValue) &&
            Guid.TryParse(cookieValue, out var cookieGuid))
        {
            bindingContext.Result = ModelBindingResult.Success(cookieGuid);
            return Task.CompletedTask;
        }

        return Task.CompletedTask;
    }
}

public class FamilyMemberIdModelBinderProvider : IModelBinderProvider
{
    public IModelBinder? GetBinder(ModelBinderProviderContext context)
    {
        if (context == null)
        {
            throw new ArgumentNullException(nameof(context));
        }

        var name = context.Metadata.Name ?? context.Metadata.ParameterName;
        if ((context.Metadata.ModelType == typeof(Guid) || context.Metadata.ModelType == typeof(Guid?)) &&
            string.Equals(name, "familyMemberId", StringComparison.OrdinalIgnoreCase))
        {
            return new FamilyMemberIdModelBinder();
        }

        return null;
    }
}
