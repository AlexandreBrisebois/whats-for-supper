using System.Text.Json;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepClauseParser;
using static RecipeApi.Services.CookingStepRelationshipModels;

namespace RecipeApi.Services;

internal static class CookingStepRemainderDiscovery
{
    private static readonly Regex NeutralRemainderStep = new(
        @"\A[ \t]*Simmer[ \t]+[1-9][0-9]*[ \t]+minutes[ \t]+at[ \t]+[1-9][0-9]*[ \t]+°C\.[ \t]*\z",
        Options, MatchTimeout);

    internal static Dictionary<Guid, JsonElement> DiscoverRemainders(StructuredRecipeContent content,
        StructuredRecipeContent? previous, RecipeInstructionStepDto[] steps, Func<CreationKey, Guid> createIdentity)
    {
        var result = new Dictionary<Guid, JsonElement>();
        foreach (var row in content.IngredientLines)
        {
            var sequence = Remainder(content, steps, row, previous);
            if (sequence is null) continue;
            var prior = CookingStepRelationshipProducer.Carry(previous, content, sequence.Prior, row, sequence.PriorClause, true) ??
                sequence.Prior.Bindings.Select(Read).SingleOrDefault(binding => binding is not null &&
                    CookingStepRelationshipProducer.Matches(binding, content, sequence.Prior, row, sequence.PriorClause, true));
            var priorId = prior?.Id ?? createIdentity(new(sequence.Prior.Id, row.Id, "absolute", sequence.PriorClause.Span.Start, sequence.PriorClause.Span.End));
            var priorGroup = prior?.Payload.AllocationGroup;
            var groupId = priorGroup is { Id: var id, BindingIds: { Length: 2 } members } && id != Guid.Empty && members[0] == priorId
                ? id : createIdentity(new(sequence.Prior.Id, row.Id, "allocationGroup", sequence.PriorClause.Span.Start, sequence.PriorClause.Span.End));
            var final = sequence.Final.Bindings.Select(Read).SingleOrDefault();
            var finalId = final?.Id ?? createIdentity(new(sequence.Final.Id, row.Id, "remainder", sequence.FinalSpan.Start, sequence.FinalSpan.End));
            var bindings = SequenceBindings(content, sequence, priorId, finalId, groupId);
            if (final is null || !JsonElement.DeepEquals(Write(final), bindings.Final))
                bindings = SequenceBindings(content, sequence, priorId, createIdentity(new(sequence.Final.Id, row.Id, "remainder", sequence.FinalSpan.Start, sequence.FinalSpan.End)), groupId);
            result[sequence.Prior.Id] = bindings.Prior;
            result[sequence.Final.Id] = bindings.Final;
        }
        return result;
    }

    private static (JsonElement Prior, JsonElement Final) SequenceBindings(StructuredRecipeContent content,
        RemainderSequence sequence, Guid priorId, Guid finalId, Guid groupId)
    {
        var group = new AllocationGroup(groupId, true, [priorId, finalId]);
        var prior = new Binding(priorId, sequence.Row.Id, sequence.Prior.Id, content.ContentRevision,
            sequence.Prior.TextRevision, sequence.PriorClause.Span, "absolute",
            new(new(1, AbsoluteRule, content.SourceRevision, sequence.PriorClause.Amount), sequence.PriorClause.Amount,
                sequence.Row.Unit, AllocationGroup: group), "validated");
        var final = new Binding(finalId, sequence.Row.Id, sequence.Final.Id, content.ContentRevision,
            sequence.Final.TextRevision, sequence.FinalSpan, "remainder",
            new(new(1, RemainderRule, content.SourceRevision, sequence.PriorClause.Amount),
                AllocationGroup: group, AllocationGroupId: groupId, Predecessors: [priorId]), "validated");
        return (Write(prior), Write(final));
    }

    // The literal final clause supplies exhaustive intent. Only its complete
    // source-bound two-step graph can introduce an allocation group.
    private static RemainderSequence? Remainder(StructuredRecipeContent content, RecipeInstructionStepDto[] steps,
        RecipeIngredientLineDto row, StructuredRecipeContent? previous)
    {
        if (!UsableRow(content, row) || PartialOrConditional.IsMatch(row.Description) ||
            row.Amount is not { Kind: "scalar" } || row.Unit is null ||
            GroceryUnit.Read(row.Unit.Text).Bucket is not ("g" or "ml" or "cup" or "tsp" or "tbsp") ||
            string.IsNullOrEmpty(content.SourceRevision) || string.IsNullOrEmpty(content.ContentRevision)) return null;
        if (steps.Count(step => step.Text.Contains(row.Description, StringComparison.OrdinalIgnoreCase)) < 2) return null;
        var mention = new Regex(@"(?<![\p{L}\p{N}])" + Regex.Escape(row.Description) + @"(?![\p{L}\p{N}])", Options, MatchTimeout);
        var mentions = steps.Where(step => mention.IsMatch(step.Text)).ToArray();
        if (mentions.Length != 2 || mentions.Any(step => mention.Matches(step.Text).Count != 1 || step.Id == Guid.Empty ||
            steps.Count(other => other.Id == step.Id) != 1 || string.IsNullOrEmpty(step.TextRevision) ||
            step.Bindings.Count > 1 || step.Bindings.Any(raw => !Owned(raw)))) return null;
        var prior = Parse(mentions[0].Text, row);
        var final = ParseFinalRemainder(mentions[1].Text, row);
        if (prior is not { Role: "absolute", Amount.Kind: "scalar", Amount.Value.N: not "0" } || final is null ||
            QuantityMath.SubtractScalar(row.Amount, prior.Amount) is null ||
            steps.Any(step => step.Id != mentions[0].Id && step.Id != mentions[1].Id &&
                !IndependentRemainderStep(content, row, step.Text, previous))) return null;
        return new(row, mentions[0], prior, mentions[1], final);
    }

    // Every additional clause must have a closed, independently understood
    // subject or the one bounded neutral procedure. Unknown prose cannot prove
    // the absence of a conditional branch in this exhaustive sequence.
    private static bool IndependentRemainderStep(StructuredRecipeContent content, RecipeIngredientLineDto selected, string text, StructuredRecipeContent? previous) =>
        NeutralRemainderStep.IsMatch(text) || CookingStepPerItemDiscovery.IndependentPerItemStep(content, selected, text, previous) || content.IngredientLines
            .Where(row => row.Id != selected.Id && row.Id != Guid.Empty && !string.IsNullOrWhiteSpace(row.Description) &&
                !PartialOrConditional.IsMatch(row.Description) && content.IngredientLines.Count(other => other.Id == row.Id) == 1 &&
                content.IngredientLines.Count(other => string.Equals(other.Description, row.Description, StringComparison.OrdinalIgnoreCase)) == 1)
            .Any(row => Parse(text, row) is not null || ParseFinalRemainder(text, row) is not null);
}
