using Microsoft.AspNetCore.Mvc.Filters;

namespace RecipeApi.Infrastructure;

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public class SkipWrappingAttribute : Attribute, IFilterMetadata
{
}
