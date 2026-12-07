using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Serves configured and materialized search filter discovery metadata.
/// </summary>
public sealed class RecipeSearchFilterService(
    RecipeDbContext db,
    RecipeSearchFilterOptions filterOptions)
{
    private static readonly JsonSerializerOptions CaseInsensitiveJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    public async Task<RecipeSearchFilterDiscoveryDto> GetDiscoveryFiltersAsync(CancellationToken ct = default)
    {
        var state = await db.RecipeSearchFilterStates
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == RecipeSearchFilterState.SingletonId, ct);
        if (state is null)
            return RecipeSearchFilterDiscoveryDto.CreateFallback(filterOptions);

        try
        {
            var cuisines = JsonSerializer.Deserialize<MaterializedCuisinePayload>(
                state.CuisinePayload,
                CaseInsensitiveJsonOptions);
            if (cuisines is null)
                return RecipeSearchFilterDiscoveryDto.CreateFallback(filterOptions);

            return new RecipeSearchFilterDiscoveryDto
            {
                GeneratedAt = state.GeneratedAt,
                Main = filterOptions.Main.Select(definition => new RecipeSearchMainDefinitionDto
                {
                    Id = definition.Id,
                    Concept = definition.Concept,
                    Label = definition.Label,
                }).ToList(),
                MealTypes = [.. RecipeSearchFilterDiscoveryDto.FixedMealTypes],
                Cuisines = new RecipeSearchCuisineOptionsDto
                {
                    Promoted = cuisines.Promoted ?? [],
                    All = cuisines.All ?? [],
                },
            };
        }
        catch (JsonException)
        {
            return RecipeSearchFilterDiscoveryDto.CreateFallback(filterOptions);
        }
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record MaterializedCuisinePayload(List<string>? Promoted, List<string>? All);
}
