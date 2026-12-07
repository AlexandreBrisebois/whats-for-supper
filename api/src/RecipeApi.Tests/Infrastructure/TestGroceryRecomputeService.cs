using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

internal static class TestGroceryRecomputeService
{
    public static GroceryRecomputeService Create(
        RecipeDbContext db,
        AisleMapper aisleMapper,
        IClock clock,
        DeploymentCalendar calendar,
        GroceryCheckCoordinator groceryChecks,
        IScheduleEventPublisher? publisher = null,
        FoodVocabularyStore? vocabulary = null)
    {
        var supplyCollector = new GroceryWeekSupplyCollector(
            aisleMapper,
            clock,
            calendar,
            NullLogger<GroceryWeekSupplyCollector>.Instance,
            vocabulary);
        var planReconciler = new GroceryWeekPlanReconciler(
            supplyCollector,
            clock,
            NullLogger<GroceryWeekPlanReconciler>.Instance);
        return new GroceryRecomputeService(
            db,
            clock,
            calendar,
            groceryChecks,
            planReconciler,
            publisher);
    }
}
