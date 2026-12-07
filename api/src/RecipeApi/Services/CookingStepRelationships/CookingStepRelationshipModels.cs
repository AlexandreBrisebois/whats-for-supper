using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using RecipeApi.Dto;

namespace RecipeApi.Services;

internal static class CookingStepRelationshipModels
{
    internal const string WholeRule = "explicit-whole-clause";
    internal const string AbsoluteRule = "explicit-absolute-clause";
    internal const string HalfRule = "explicit-half-annotation-clause";
    internal const string FixedRule = "explicit-fixed-portions-clause";
    internal const string RemainderRule = "explicit-final-all-remaining-clause";
    internal const string PerItemRule = "explicit-per-item-clause";

    internal static readonly GroceryRational HalfFraction = new("1", "2");
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal const RegexOptions Options = RegexOptions.CultureInvariant | RegexOptions.IgnoreCase;
    internal static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(100);
    internal static readonly Regex PartialOrConditional = new(
        @"(?<![\p{L}\p{N}])(half|remaining|remainder|rest|reserve|reserved|except|unless|some|part|divided|each|per|alternatively|or|if|not|never|moitié|reste|restant|restante|réserver|réservez|sauf|chaque|par|ou|si|pas|jamais)(?![\p{L}\p{N}])",
        Options, MatchTimeout);

    internal sealed record Span(int Start, int End, string ExpectedText);
    internal sealed record Evidence(int Version, string Rule, string SourceRevision, GroceryQuantity OriginalAmount);
    internal sealed record AllocationGroup(Guid Id, bool Exhaustive, Guid[] BindingIds);
    internal sealed record Dose(GroceryQuantity Amount, RecipeUnitDto Unit);
    internal sealed record Payload(Evidence RelationshipEvidence,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] GroceryQuantity? Amount = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] RecipeUnitDto? Unit = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] GroceryRational? Fraction = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Span? AnnotationSpan = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AllocationGroup? AllocationGroup = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? AllocationGroupId = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid[]? Predecessors = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Dose? Dose = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? CountBindingId = null);
    internal sealed record Binding(Guid Id, Guid IngredientLineId, Guid StepId, string ValidatedContentRevision,
        string ValidatedTextRevision, Span Span, string Role, Payload Payload, string Status);
    internal sealed record Clause(Span Span, GroceryQuantity Amount, string Role, Span? AnnotationSpan = null);
    internal sealed record RemainderSequence(RecipeIngredientLineDto Row, RecipeInstructionStepDto Prior,
        Clause PriorClause, RecipeInstructionStepDto Final, Span FinalSpan);
    internal sealed record PerItemClause(RecipeIngredientLineDto Count, RecipeIngredientLineDto Ingredient,
        Clause CountClause, Clause DoseClause, RecipeUnitDto DoseUnit);
    internal sealed record CreationKey(Guid StepId, Guid IngredientLineId, string Kind, int Start, int End);

    // A closed affirmative measured-use clause establishes an absolute role,
    // never a whole role from numeric equality. Initial partial proof is bounded
    // to a positive scalar use below a known scalar total with the saved unit.
    internal static string Rule(string role) => role switch
    {
        "whole" => WholeRule,
        "fraction" => HalfRule,
        "fixed" => FixedRule,
        _ => AbsoluteRule
    };

    internal static bool Owned(JsonElement raw) => raw.ValueKind == JsonValueKind.Object &&
        raw.TryGetProperty("payload", out var payload) && payload.ValueKind == JsonValueKind.Object &&
        payload.TryGetProperty("relationshipEvidence", out _);

    internal static Binding? Read(JsonElement raw)
    {
        try { return raw.Deserialize<Binding>(Json); }
        catch (JsonException) { return null; }
    }

    internal static JsonElement Write(Binding binding) => JsonSerializer.SerializeToElement(binding, Json);
}
