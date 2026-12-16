using System.Text.Json;
using RecipeApi.Dto;

namespace RecipeApi.Services;

internal static class CookingStepProjectionModels
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    internal sealed record Span(int Start, int End, string ExpectedText);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    internal sealed record Binding(Guid Id, Guid IngredientLineId, Guid StepId, string ValidatedContentRevision,
        string ValidatedTextRevision, Span Span, string Role, JsonElement Payload, string Status);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    internal sealed record AllocationGroup(Guid Id, bool Exhaustive, Guid[] BindingIds);

    internal static Binding? ReadBinding(JsonElement raw)
    {
        try { return raw.Deserialize<Binding>(Json); }
        catch (JsonException) { return null; }
    }

    internal static AllocationGroup? ReadGroup(Binding? binding)
    {
        try
        {
            return binding?.Payload.ValueKind == JsonValueKind.Object &&
                binding.Payload.TryGetProperty("allocationGroup", out var group)
                ? group.Deserialize<AllocationGroup>(Json)
                : null;
        }
        catch (JsonException) { return null; }
    }

    internal static Span? ReadAnnotation(Binding binding)
    {
        try
        {
            return binding.Role == "fraction" && binding.Payload.ValueKind == JsonValueKind.Object &&
                binding.Payload.TryGetProperty("annotationSpan", out var raw)
                ? raw.Deserialize<Span>(Json)
                : null;
        }
        catch (JsonException) { return null; }
    }

    internal static string? ReadCollectiveGroup(Binding? binding) =>
        binding?.Payload.ValueKind == JsonValueKind.Object &&
        binding.Payload.TryGetProperty("collectiveGroup", out var cg) &&
        cg.ValueKind == JsonValueKind.String
            ? cg.GetString()
            : null;

    internal static bool IsV3Role(string role) => role is
        "inline_quantity" or "dual_tier" or "equivalence" or "omitted_amount" or "pantry_dose" or "mention";

    internal static bool Boundary(string text, int offset) => offset >= 0 && offset <= text.Length &&
        !(offset > 0 && offset < text.Length && char.IsHighSurrogate(text[offset - 1]) && char.IsLowSurrogate(text[offset]));

    internal static bool SpanOverlap(Span first, Span second) => first.Start < second.End && second.Start < first.End;

    internal static bool Overlap(Binding binding, Binding? other)
    {
        if (other?.Span is not { } span) return false;

        var cg1 = ReadCollectiveGroup(binding);
        var cg2 = ReadCollectiveGroup(other);
        if (binding.Span.Start == span.Start && binding.Span.End == span.End
            && !string.IsNullOrWhiteSpace(cg1)
            && string.Equals(cg1, cg2, StringComparison.Ordinal))
        {
            return false;
        }

        var annotation = ReadAnnotation(binding);
        var otherAnnotation = ReadAnnotation(other);
        return SpanOverlap(binding.Span, span) ||
            (annotation is not null && SpanOverlap(annotation, span)) ||
            (otherAnnotation is not null && SpanOverlap(binding.Span, otherAnnotation)) ||
            (annotation is not null && otherAnnotation is not null && SpanOverlap(annotation, otherAnnotation));
    }

    internal static bool SameRowDependencies(RecipeIngredientLineDto before, RecipeIngredientLineDto after) =>
        before.Description == after.Description && before.Unit == after.Unit && before.Scaling == after.Scaling &&
        before.Package == after.Package && before.Shopping == after.Shopping;
}
