using System.Text.Json;
using System.Text.Json.Nodes;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class StructuredRecipeVocabularyHistory
{
    private sealed record OriginalRequestV2(int Version, Guid RecipeId, Guid OperationId, string Kind,
        string CallerInputHash, string? Input, bool HasServings, RecipePublicationFields Baseline, string BaselineHash,
        FoodMappingObservation PriorEvidence, string PriorEvidenceHash, FoodVocabularyAuthority FoodAuthority);

    private sealed record StructuredResultV2(int Version, StructuredRecipeWriteResult Result, FoodMappingObservation Evidence,
        RecipeFoodNameDecision[] Decisions);

    internal static StructuredRecipeWriteResult ReadValidatedRetainedResult(StructuredRecipeOperation operation)
    {
        StructuredRecipeOperationHistory.ValidateOriginalOperation(operation);
        return IsV2(operation)
            ? StructuredRecipeOperationHistory.ReadOriginal<StructuredResultV2>(operation.Result).Result
            : StructuredRecipeOperationHistory.ReadOriginal<StructuredRecipeWriteResult>(operation.Result);
    }

    internal static FoodVocabularyReference[] VocabularyReferences(StructuredRecipeOperation operation)
    {
        StructuredRecipeOperationHistory.ValidateOriginalOperation(operation);
        if (IsV2(operation))
        {
            var request = StructuredRecipeOperationHistory.ReadOriginal<OriginalRequestV2>(operation.OriginalRequest!);
            return request.FoodAuthority.Captures.Select(x => x.Reference).Distinct().ToArray();
        }
        var historical = StructuredRecipeOperationHistory.ReadOriginal<StructuredRecipeWriteResult>(operation.Result);
        StructuredRecipeOperationHistory.RequireOriginal(
            historical.Content.IngredientLines.All(x => x.Shopping.FoodId is null && x.Shopping.MappingRevision is null));
        return [];
    }

    internal static string? EvidenceValue(Recipe recipe) =>
        recipe.FoodMappingEvidence is null ? null : StructuredRecipeFormatting.NormalizeJson(recipe.FoodMappingEvidence);

    internal static bool IsV2(StructuredRecipeOperation operation)
    {
        if (operation.OriginalRequest is null) return false;
        using var doc = JsonDocument.Parse(operation.OriginalRequest);
        return doc.RootElement.TryGetProperty("version", out var version) && version.GetInt32() == 2;
    }

    internal static StructuredRecipeOperation CreateV2(Recipe recipe, Guid operationId, string kind, string callerInputHash,
        RecipePublicationFields baseline, string? priorEvidence, FoodVocabularyAuthority authority, UpdateRecipeDto? input,
        StructuredRecipeWriteResult result, string? evidence, DateTimeOffset recordedAt)
    {
        authority.Validate();
        FoodMappingQualification.Validate(result.Content, evidence, authority, recipe.Id);
        var observation = new FoodMappingObservation(priorEvidence);
        var request = new OriginalRequestV2(2, recipe.Id, operationId, kind, callerInputHash,
            input is null ? null : JsonSerializer.Serialize(input, StructuredRecipeFormatting.Json), input?.HasServings ?? false,
            baseline, StructuredRecipeFormatting.Hash(baseline), observation, StructuredRecipeFormatting.Hash(observation), authority);
        var decisions = evidence is null ? [] : FoodVocabularyDefinitions.ReadStrict<RecipeFoodMappingEvidence>(evidence).NameDecisions;
        return new()
        {
            RecipeId = recipe.Id,
            OperationId = operationId,
            InputHash = StructuredRecipeFormatting.Hash(request),
            OriginalRequest = JsonSerializer.Serialize(request, StructuredRecipeFormatting.Json),
            Result = JsonSerializer.Serialize(new StructuredResultV2(2, result, new(evidence), decisions), StructuredRecipeFormatting.Json),
            CreatedAt = recordedAt
        };
    }

    internal static StructuredRecipeWriteResult ReplayV2(StructuredRecipeOperation operation, string callerHash, Recipe recipe)
    {
        ValidateOriginalOperationV2(operation);
        var request = StructuredRecipeOperationHistory.ReadOriginal<OriginalRequestV2>(operation.OriginalRequest!);
        if (request.CallerInputHash != callerHash)
            throw new RecipeContentConflictException(StructuredRecipeFormatting.InspectContentRevision(recipe), false);
        return StructuredRecipeOperationHistory.ReadOriginal<StructuredResultV2>(operation.Result).Result;
    }

    internal static bool ValidateOriginalOperationV2(StructuredRecipeOperation operation)
    {
        try
        {
            var request = StructuredRecipeOperationHistory.ReadOriginal<OriginalRequestV2>(operation.OriginalRequest!);
            StructuredRecipeOperationHistory.RequireOriginal(request.Version == 2 && request.RecipeId == operation.RecipeId && request.OperationId == operation.OperationId
                && operation.OperationId != Guid.Empty && operation.RecipeId != Guid.Empty && StructuredRecipeFormatting.Hash(request) == operation.InputHash
                && request.Baseline is not null && request.Baseline.Id == operation.RecipeId && StructuredRecipeFormatting.Hash(request.Baseline) == request.BaselineHash
                && request.PriorEvidence is not null && StructuredRecipeFormatting.Hash(request.PriorEvidence) == request.PriorEvidenceHash && request.FoodAuthority is not null);
            request.FoodAuthority.Validate();
            var recipe = StructuredRecipeOperationHistory.RestoreObservation(request.Baseline);
            recipe.FoodMappingEvidence = request.PriorEvidence.Value;
            var current = StructuredRecipeFormatting.Read(recipe);
            if (current is not null)
            {
                SchemaOrgRecipeMapper.ValidateContent(current, retainedHistory: true, rawMetadata: recipe.RawMetadata);
                FoodMappingQualification.Validate(current, recipe.FoodMappingEvidence, request.FoodAuthority, recipe.Id);
            }
            else StructuredRecipeOperationHistory.RequireOriginal(recipe.FoodMappingEvidence is null);
            var saved = StructuredRecipeOperationHistory.ReadOriginal<StructuredResultV2>(operation.Result);
            StructuredRecipeOperationHistory.RequireOriginal(saved.Version == 2 && saved.Result is not null && saved.Evidence is not null && saved.Decisions is not null);
            var result = saved.Result;
            SchemaOrgRecipeMapper.ValidateContent(result.Content, retainedHistory: true);
            StructuredRecipeWriteResult prepared;
            UpdateRecipeDto? input = null;
            string callerHash;
            if (request.Kind == "convert")
            {
                StructuredRecipeOperationHistory.RequireOriginal(request.Input is null && !request.HasServings);
                var expectedContentRevision = StructuredRecipeFormatting.InspectContentRevision(recipe, request.Baseline.Ingredients);
                var expectedSourceRevision = StructuredRecipeFormatting.InspectSourceRevision(recipe);
                callerHash = StructuredRecipeFormatting.Hash(new { Kind = "convert", expectedContentRevision, expectedSourceRevision });
                if (current is not null) prepared = new(current, new Dictionary<string, Guid>());
                else
                {
                    var lineIds = new Queue<Guid>(result.Content.IngredientLines.Select(x => x.Id));
                    var sectionIds = new Queue<Guid>(result.Content.InstructionSections.Select(x => x.Id));
                    var steps = result.Content.InstructionSections.SelectMany(x => x.Steps).ToArray();
                    var stepIds = new Queue<Guid>(steps.Select(x => x.Id));
                    var revisions = new Queue<string>(steps.Select(x => x.TextRevision));
                    prepared = new(new(2, result.Content.ContentRevision, expectedSourceRevision, recipe.Servings,
                        StructuredRecipeSourceConversion.ConvertLines(recipe, () => lineIds.Dequeue(), request.Baseline.Ingredients),
                        StructuredRecipeSourceConversion.ConvertInstructions(recipe.RawMetadata,
                            () => sectionIds.Dequeue(), () => stepIds.Dequeue(), () => revisions.Dequeue())), new Dictionary<string, Guid>());
                    StructuredRecipeOperationHistory.RequireOriginal(lineIds.Count == 0 && sectionIds.Count == 0 && stepIds.Count == 0 && revisions.Count == 0
                        && result.Content.ContentRevision != expectedContentRevision);
                }
            }
            else if (request.Kind == "edit")
            {
                StructuredRecipeOperationHistory.RequireOriginal(current is not null && request.Input is not null);
                var raw = StructuredRecipeOperationHistory.ReadOriginal<JsonElement>(request.Input!);
                input = raw.Deserialize<UpdateRecipeDto>(StructuredRecipeOperationHistory.OriginalJson)
                    ?? throw new InvalidDataException("Original edit is absent.");
                if (!request.HasServings)
                {
                    StructuredRecipeOperationHistory.RequireOriginal(input.Servings is null);
                    var node = JsonNode.Parse(request.Input!)!.AsObject();
                    node.Remove("servings");
                    input = node.Deserialize<UpdateRecipeDto>(StructuredRecipeOperationHistory.OriginalJson)!;
                }
                StructuredRecipeEditPlanner.ValidateEditInput(input);
                StructuredRecipeOperationHistory.RequireOriginal(input.ExpectedContentRevision == current!.ContentRevision && result.Content.SourceRevision == current.SourceRevision);
                var expectedSourceRevision = current.SourceRevision;
                callerHash = StructuredRecipeFormatting.Hash(new { Kind = "edit", expectedSourceRevision, Input = raw });
                var oldIds = current.IngredientLines.Select(x => x.Id).Concat(current.InstructionSections.Select(x => x.Id))
                    .Concat(current.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id)).ToHashSet();
                var ids = new Queue<Guid>(result.Content.IngredientLines.Select(x => x.Id)
                    .Concat(result.Content.InstructionSections.SelectMany(x => new[] { x.Id }.Concat(x.Steps.Select(step => step.Id))))
                    .Where(x => !oldIds.Contains(x)));
                var oldSteps = current.InstructionSections.SelectMany(x => x.Steps).ToDictionary(x => x.Id);
                StructuredRecipeOperationHistory.RequireOriginal(result.Content.InstructionSections.SelectMany(x => x.Steps)
                    .All(x => !oldSteps.TryGetValue(x.Id, out var old) || old.Text == x.Text || old.TextRevision != x.TextRevision));
                var revisions = new Queue<string>(result.Content.InstructionSections.SelectMany(x => x.Steps)
                    .Where(x => !oldSteps.TryGetValue(x.Id, out var old) || old.Text != x.Text).Select(x => x.TextRevision)
                    .Append(result.Content.ContentRevision));
                StructuredRecipeOperationHistory.RequireOriginal(current.ContentRevision != result.Content.ContentRevision);
                prepared = StructuredRecipeEditPlanner.PrepareEditV2(current, input, () => ids.Dequeue(), () => revisions.Dequeue());
                StructuredRecipeOperationHistory.RequireOriginal(ids.Count == 0 && revisions.Count == 0);
            }
            else throw new InvalidDataException("Unsupported structured V2 operation.");
            StructuredRecipeOperationHistory.RequireOriginal(callerHash == request.CallerInputHash);
            FoodMappingPreparation expected;
            if (request.Kind == "convert" && current is not null)
                expected = new(new(recipe.Id, prepared.Content, recipe.RawMetadata), request.PriorEvidence.Value,
                    request.PriorEvidence.Value is null ? [] : FoodVocabularyDefinitions.ReadStrict<RecipeFoodMappingEvidence>(request.PriorEvidence.Value).NameDecisions);
            else expected = FoodMappingQualification.Prepare(new(recipe.Id, prepared.Content, recipe.RawMetadata), request.FoodAuthority,
                operation.OperationId, request.Kind == "edit" ? current : null, request.Kind == "edit" ? request.PriorEvidence.Value : null);
            var expectedResult = new StructuredResultV2(2, prepared with { Content = expected.Export.Content }, new(expected.Evidence), expected.Decisions);
            StructuredRecipeOperationHistory.RequireOriginal(
                StructuredRecipeFormatting.NormalizeJson(JsonSerializer.Serialize(expectedResult, StructuredRecipeFormatting.Json))
                    == StructuredRecipeFormatting.NormalizeJson(operation.Result));
            FoodMappingQualification.Validate(result.Content, saved.Evidence.Value, request.FoodAuthority, recipe.Id);
            return true;
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or RecipeContentConflictException)
        {
            throw new InvalidDataException("Original V2 structured operation is inconsistent.", error);
        }
    }
}
