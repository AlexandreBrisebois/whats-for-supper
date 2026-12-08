using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Services;
using Xunit;
using PostgresTheory = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresTheoryAttribute;

namespace RecipeApi.Tests.Integration;

public sealed partial class GroceryCheckConcurrencyPostgresTests
{
    [PostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MeasuredIncreaseAndLateCheckUseCoordinatedDemand_ThenRecheckSurvivesRetry(bool recomputeFirst)
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var barrier = new WeeklyPlanReadBarrier();
            await using var factory = await Factory(settings.ConnectionString,
                services => services.AddDbContext<RecipeDbContext>(options => options.AddInterceptors(barrier)));
            var recipeId = Guid.NewGuid();
            async Task SetAmount(int amount)
            {
                using var scope = factory.Services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var recipe = await db.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId);
                if (recipe is null)
                {
                    recipe = new() { Id = recipeId, Name = "Measured race" };
                    db.Recipes.Add(recipe);
                    db.CalendarEvents.Add(new() { Date = Monday, Dishes = SupperDishTestHelpers.SingleDish(recipeId) });
                }
                recipe.Ingredients = "[\"pasta\",\"sauce\"]";
                recipe.RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "pasta", "sauce" }, supply = new[] { new { name = "pasta", quantity = amount, unitText = "g" }, new { name = "sauce", quantity = 100, unitText = "ml" } } });
                recipe.StructuredContent = BuildCanonicalContent([("pasta", amount.ToString(), "g"), ("sauce", "100", "ml")], recipe.Servings, recipe.StructuredContent);
                await db.SaveChangesAsync();
            }
            async Task Recompute()
            {
                using var scope = factory.Services.CreateScope();
                await scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(Monday, default);
            }
            using var client = factory.CreateAuthenticatedClient();
            async Task<JsonElement> Snapshot() => Data(await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0"));
            Task<HttpResponseMessage> Check(JsonElement row) => client.PatchAsJsonAsync("/api/schedule/0/grocery/item", new
            {
                rowId = row.GetProperty("rowId").GetString(), weekStartDate = Monday.ToString("yyyy-MM-dd"),
                expectedRowVersion = row.GetProperty("rowVersion").GetString(), @checked = true, clientMutationId = Guid.NewGuid()
            });
            await SetAmount(400);
            await Recompute();
            var initial = (await Snapshot()).GetProperty("groceryItems").EnumerateArray().ToArray();
            var pasta = initial.Single(row => row.GetProperty("normalizedKey").GetString() == "pasta");
            var sauce = initial.Single(row => row.GetProperty("normalizedKey").GetString() == "sauce");
            Assert.Equal(HttpStatusCode.OK, (await Check(sauce)).StatusCode);
            await SetAmount(600);
            barrier.Enabled = true;
            Task first = recomputeFirst ? Recompute() : Check(pasta);
            Task<HttpResponseMessage>? item = first as Task<HttpResponseMessage>;
            Task? second = null;
            try
            {
                await barrier.FirstRead.Task.WaitAsync(TimeSpan.FromSeconds(15));
                if (recomputeFirst) second = item = Check(pasta);
                else second = Recompute();
                Assert.False(second.IsCompleted);
            }
            finally { barrier.Release.TrySetResult(); }
            await first.WaitAsync(TimeSpan.FromSeconds(15));
            await second!.WaitAsync(TimeSpan.FromSeconds(15));
            Assert.Equal(recomputeFirst ? HttpStatusCode.Conflict : HttpStatusCode.OK, (await item!).StatusCode);
            var after = await Snapshot();
            var pastaId = pasta.GetProperty("rowId").GetString()!;
            var sauceId = sauce.GetProperty("rowId").GetString()!;
            Assert.False(after.GetProperty("groceryState").GetProperty(pastaId).GetBoolean());
            Assert.True(after.GetProperty("groceryState").GetProperty(sauceId).GetBoolean());
            var current = after.GetProperty("groceryItems").EnumerateArray().Single(row => row.GetProperty("rowId").GetString() == pastaId);
            Assert.Equal("600", current.GetProperty("quantity").GetProperty("value").GetProperty("n").GetString());
            Assert.Equal(HttpStatusCode.OK, (await Check(current)).StatusCode);
            await Recompute();
            Assert.True((await Snapshot()).GetProperty("groceryState").GetProperty(pastaId).GetBoolean());
        });
    }
}
