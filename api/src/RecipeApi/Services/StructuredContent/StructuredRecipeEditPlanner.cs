using System.Text.Json;
using RecipeApi.Dto;

namespace RecipeApi.Services;

internal static class StructuredRecipeEditPlanner
{
    internal static void ValidateEditInput(UpdateRecipeDto input)
    {
        RecipeContentInput.Validate(input);
        if (input.Ingredients is not null || input.RecipeInstructions is not null ||
            input.HasServings && input.Servings is not > 0)
            throw new ArgumentException("Unsupported internal canonical edit fields.");
    }

    internal static StructuredRecipeWriteResult PrepareEdit(
        StructuredRecipeContent current,
        UpdateRecipeDto input,
        Func<Guid> newId,
        Func<string> newRevision) =>
        PrepareCore(current, input, newId, newRevision, allowUnmappedShoppingClear: false, recordedResult: null);

    internal static StructuredRecipeWriteResult PrepareEditV2(
        StructuredRecipeContent current,
        UpdateRecipeDto input,
        Func<Guid> newId,
        Func<string> newRevision,
        StructuredRecipeContent? recordedResult = null) =>
        PrepareCore(current, input, newId, newRevision, allowUnmappedShoppingClear: true, recordedResult);

    private static StructuredRecipeWriteResult PrepareCore(
        StructuredRecipeContent current,
        UpdateRecipeDto input,
        Func<Guid> newId,
        Func<string> newRevision,
        bool allowUnmappedShoppingClear,
        StructuredRecipeContent? recordedResult)
    {
        var created = new Dictionary<string, Guid>(StringComparer.Ordinal);
        var lines = input.IngredientLines.ValueKind == JsonValueKind.Undefined ? current.IngredientLines
            : input.IngredientLines.EnumerateArray().Select(raw =>
            {
                var row = raw.Deserialize<RecipeIngredientLineInput>(StructuredRecipeFormatting.Json)!;
                var old = row.Id is { } saved ? current.IngredientLines.SingleOrDefault(x => x.Id == saved)
                    ?? throw new ArgumentException("Ingredient does not belong to this recipe.") : null;
                var shoppingChanged = old is not null
                    && (!allowUnmappedShoppingClear || row.Shopping.FoodId is not null)
                    && (row.Shopping.FoodId != old.Shopping.FoodId || row.Shopping.MappingRevision != old.Shopping.MappingRevision);
                if (shoppingChanged)
                    throw new ArgumentException("Shopping association changes require qualified mapping validation.");
                if (old is null && row.Shopping.FoodId is not null)
                    throw new ArgumentException("New food mappings require qualified mapping validation.");
                // Literal package facts need no registry. A declared definition
                // may only retain its exact previously saved unit at that path.
                if (row.Unit?.DefinitionId is not null && row.Unit != old?.Unit ||
                    row.Package?.CountUnit.DefinitionId is not null && row.Package.CountUnit != old?.Package?.CountUnit ||
                    row.Package?.Capacity.Unit.DefinitionId is not null && row.Package.Capacity.Unit != old?.Package?.Capacity.Unit)
                    throw new ArgumentException("New unit/package definitions require qualified definition validation.");
                var savedId = old?.Id ?? newId();
                if (row.ClientId is { } clientId) created.Add(clientId, savedId);
                return new RecipeIngredientLineDto
                {
                    Id = savedId,
                    Description = row.Description,
                    Amount = row.Amount,
                    AmountText = row.AmountText,
                    Unit = row.Unit,
                    Scaling = row.Scaling,
                    Package = row.Package,
                    Shopping = row.Shopping,
                    Provenance = old is not null && SameFacts(old, row) ? old.Provenance
                        : new("human", old?.Provenance.SourceRef, StructuredRecipeFormatting.ProtectedFacts)
                };
            }).ToArray();
        var sections = input.InstructionSections.ValueKind == JsonValueKind.Undefined
            ? current.InstructionSections
            : EditSections(current, input.InstructionSections, created, newId, newRevision);
        var content = current with
        {
            ContentRevision = newRevision(),
            Servings = input.HasServings ? input.Servings : current.Servings,
            IngredientLines = lines,
            InstructionSections = sections
        };
        var revalidated = CookingStepProjection.Revalidate(current, content);
        return new StructuredRecipeWriteResult(recordedResult is null
            ? CookingStepRelationshipProducer.Discover(revalidated, current)
            : CookingStepRelationshipProducer.DiscoverRecorded(revalidated, current, recordedResult), created);
    }

    private static bool SameFacts(RecipeIngredientLineDto saved, RecipeIngredientLineInput input) =>
        saved.Description == input.Description && saved.Amount == input.Amount && saved.AmountText == input.AmountText &&
        saved.Unit == input.Unit && saved.Scaling == input.Scaling && saved.Package == input.Package && saved.Shopping == input.Shopping;

    private static IReadOnlyList<RecipeInstructionSectionDto> EditSections(
        StructuredRecipeContent current,
        JsonElement input,
        Dictionary<string, Guid> created,
        Func<Guid> newId,
        Func<string> newRevision) => input.EnumerateArray().Select(section =>
    {
        var old = section.TryGetProperty("id", out var saved) ? current.InstructionSections.SingleOrDefault(x => x.Id == saved.GetGuid())
            ?? throw new ArgumentException("Section does not belong to this recipe.") : null;
        var id = old?.Id ?? newId();
        if (old is null) created.Add(section.GetProperty("clientId").GetString()!, id);
        var steps = section.GetProperty("steps").EnumerateArray().Select(step =>
        {
            var prior = step.TryGetProperty("id", out var stepId) ? current.InstructionSections.SelectMany(x => x.Steps)
                .SingleOrDefault(x => x.Id == stepId.GetGuid()) ?? throw new ArgumentException("Step does not belong to this recipe.") : null;
            var nextId = prior?.Id ?? newId();
            if (prior is null) created.Add(step.GetProperty("clientId").GetString()!, nextId);
            var text = step.GetProperty("text").GetString()!;
            return new RecipeInstructionStepDto(nextId, text, prior?.Text == text ? prior.TextRevision : newRevision(), prior?.Bindings ?? []);
        }).ToArray();
        return new RecipeInstructionSectionDto(id, section.GetProperty("name").GetString(), steps);
    }).ToArray();
}
