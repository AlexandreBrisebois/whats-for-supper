using System.Text.RegularExpressions;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepClauseParser;
using static RecipeApi.Services.CookingStepRelationshipModels;

namespace RecipeApi.Services;

// A bounded write-time inlet. Neither provider labels nor the projector establish
// ingredient-use semantics. Unsupported language remains ordinary readable text.
public static class CookingStepRelationshipProducer
{
    public static StructuredRecipeContent Discover(StructuredRecipeContent content, StructuredRecipeContent? previous = null)
        => DiscoverWithIdentities(content, previous, _ => Guid.NewGuid());

    // Called at the fresh-publication fence. Independently derive every expected
    // relationship from captured facts; supplied IDs/status/evidence are not proof.
    public static void ValidateFresh(StructuredRecipeContent content)
        => CookingStepRelationshipValidator.ValidateFresh(content);

    internal static StructuredRecipeContent DiscoverRecorded(StructuredRecipeContent content, StructuredRecipeContent previous,
        StructuredRecipeContent recorded)
        => CookingStepRelationshipValidator.DiscoverRecorded(content, previous, recorded);

    internal static StructuredRecipeContent DiscoverWithIdentities(StructuredRecipeContent content, StructuredRecipeContent? previous,
        Func<CreationKey, Guid> createIdentity)
    {
        try { return DiscoverBounded(content, previous, createIdentity); }
        catch (RegexMatchTimeoutException)
        {
            return content with
            {
                InstructionSections = content.InstructionSections.Select(section => section with
                { Steps = section.Steps.Select(step => step with { Bindings = step.Bindings.Where(x => !Owned(x)).ToArray() }).ToArray() }).ToArray()
            };
        }
    }

    private static StructuredRecipeContent DiscoverBounded(StructuredRecipeContent content, StructuredRecipeContent? previous, Func<CreationKey, Guid> createIdentity)
    {
        var steps = content.InstructionSections.SelectMany(x => x.Steps).ToArray();
        var remainders = CookingStepRemainderDiscovery.DiscoverRemainders(content, previous, steps, createIdentity);
        return content with
        {
            InstructionSections = content.InstructionSections.Select(section => section with
            {
                Steps = section.Steps.Select(step =>
                {
                    var foreign = step.Bindings.Where(x => !Owned(x)).ToArray();
                    // Never reinterpret or overlap another role's proof, including
                    // retained uncertain proof owned by the existing projector.
                    if (foreign.Length != 0) return step with { Bindings = foreign };
                    var perItem = CookingStepPerItemDiscovery.DiscoverPerItem(content, previous, steps, step, createIdentity);
                    if (perItem is not null) return step with { Bindings = perItem };
                    if (step.Bindings.Count > 1) return step with { Bindings = [] };
                    if (remainders.TryGetValue(step.Id, out var remainder)) return step with { Bindings = [remainder] };
                    var candidates = content.IngredientLines
                        .Select(row => (Row: row, Clause: Parse(step.Text, row)))
                        .Where(x => x.Clause is not null && Unambiguous(content, steps, x.Row, previous))
                        .ToArray();
                    if (candidates.Length != 1) return step with { Bindings = [] };
                    var (row, clause) = candidates[0];
                    // A corrected total below its explicit use is contradictory;
                    // retain the wording without redistribution or numeric proof.
                    if (clause!.Role == "absolute" && QuantityMath.SubtractScalar(row.Amount, clause.Amount) is null)
                        return step with { Bindings = [] };
                    var prior = Carry(previous, content, step, row, clause);
                    if (prior is not null)
                        return step with { Bindings = [Write(prior with { ValidatedContentRevision = content.ContentRevision })] };
                    if (clause!.Role switch
                    {
                        "whole" => clause.Amount != row.Amount,
                        "fraction" => !HalfAmount(row, clause.Amount),
                        "fixed" => !FixedAmount(row, clause.Amount),
                        _ => !PartialAmount(row, clause.Amount)
                    })
                        return step with { Bindings = [] };
                    var existing = step.Bindings.Select(Read).SingleOrDefault(binding =>
                        binding is not null && Matches(binding, content, step, row, clause));
                    var binding = new Binding(existing?.Id ?? createIdentity(new(step.Id, row.Id, clause.Role, clause.Span.Start, clause.Span.End)), row.Id, step.Id, content.ContentRevision,
                        step.TextRevision, clause.Span, clause.Role,
                        new(new(1, Rule(clause.Role), content.SourceRevision, clause.Amount),
                            clause.Role is "absolute" or "fixed" ? clause.Amount : null, clause.Role is "absolute" or "fixed" ? row.Unit : null,
                            clause.Role == "fraction" ? HalfFraction : null, clause.AnnotationSpan), "validated");
                    return step with { Bindings = [Write(binding)] };
                }).ToArray()
            }).ToArray()
        };
    }

    internal static Binding? Carry(StructuredRecipeContent? previous, StructuredRecipeContent content,
        RecipeInstructionStepDto step, RecipeIngredientLineDto row, Clause clause, bool allocation = false)
    {
        if (previous is null || previous.SourceRevision != content.SourceRevision) return null;
        var oldStep = previous.InstructionSections.SelectMany(x => x.Steps).SingleOrDefault(x => x.Id == step.Id);
        var oldRow = previous.IngredientLines.SingleOrDefault(x => x.Id == row.Id);
        if (oldStep is null || oldRow is null || oldStep.Text != step.Text || oldStep.TextRevision != step.TextRevision ||
            oldRow.Description != row.Description || oldRow.Unit != row.Unit || oldRow.Scaling != row.Scaling ||
            oldRow.Package != row.Package || oldRow.Shopping != row.Shopping) return null;
        // The only authority for carrying the original proof is the previously
        // persisted canonical snapshot passed by the guarded store, never an inlet.
        var prior = oldStep.Bindings.Select(Read).Where(binding => binding is not null &&
            Matches(binding, previous, oldStep, oldRow, clause, allocation)).ToArray();
        if (prior.Length != 1 || !step.Bindings.Select(Read).Any(binding => binding is not null && binding.Id == prior[0]!.Id &&
            Matches(binding, content, step, row, clause, allocation))) return null;
        return prior[0];
    }

    internal static bool Matches(Binding binding, StructuredRecipeContent content, RecipeInstructionStepDto step,
        RecipeIngredientLineDto row, Clause clause, bool allocation = false) => binding.Id != Guid.Empty && binding.IngredientLineId == row.Id &&
        binding.StepId == step.Id && binding.ValidatedContentRevision == content.ContentRevision && binding.ValidatedTextRevision == step.TextRevision &&
        binding.Span == clause.Span && binding.Role == clause.Role && binding.Status == "validated" &&
        binding.Payload?.RelationshipEvidence is { Version: 1 } evidence &&
        evidence.Rule == Rule(clause.Role) &&
        evidence.SourceRevision == content.SourceRevision && evidence.OriginalAmount == clause.Amount &&
        binding.Payload.Dose is null && binding.Payload.CountBindingId is null &&
        (allocation || binding.Payload.AllocationGroup is null && binding.Payload.AllocationGroupId is null && binding.Payload.Predecessors is null) &&
        (clause.Role switch
        {
            "whole" => binding.Payload.Amount is null && binding.Payload.Unit is null && binding.Payload.Fraction is null && binding.Payload.AnnotationSpan is null,
            "fraction" => binding.Payload.Amount is null && binding.Payload.Unit is null && binding.Payload.Fraction == HalfFraction && binding.Payload.AnnotationSpan == clause.AnnotationSpan,
            _ => binding.Payload.Amount == clause.Amount && binding.Payload.Unit == row.Unit && binding.Payload.Fraction is null && binding.Payload.AnnotationSpan is null
        });
}
