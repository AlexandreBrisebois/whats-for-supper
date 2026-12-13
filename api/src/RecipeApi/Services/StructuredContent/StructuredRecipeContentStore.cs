using RecipeApi.Services.Recipes;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services;

// Canonical facts own reads and guarded edits after explicit forward conversion.
// Legacy reads and ordinary edits never trigger conversion implicitly.
public sealed record StructuredRecipeContent(
    int ContentSchemaVersion, string ContentRevision, string SourceRevision, int? Servings,
    IReadOnlyList<RecipeIngredientLineDto> IngredientLines,
    IReadOnlyList<RecipeInstructionSectionDto> InstructionSections);

public sealed record StructuredRecipeExport(Guid RecipeId, StructuredRecipeContent Content, string? RawMetadata);

public sealed record StructuredRecipeWriteResult(StructuredRecipeContent Content, IReadOnlyDictionary<string, Guid> CreatedIds);

public sealed class StructuredRecipeContentStore(
    RecipeDbContext db,
    IClock clock,
    SupperProjectionInvalidation invalidation,
    FoodVocabularyStore vocabulary,
    IValidationService validation,
    IOptions<GeminiOptions>? geminiOptions = null)
{
    internal static readonly JsonSerializerOptions Json = StructuredRecipeFormatting.Json;
    internal static readonly string[] ProtectedFacts = StructuredRecipeFormatting.ProtectedFacts;
    private readonly GeminiOptions _geminiOptions = geminiOptions?.Value ?? GeminiOptions.FromConfiguration();

    internal static void RejectRetiredRecipeWrapper(JsonElement root) =>
        SchemaOrgRecipeMapper.RejectRetiredRecipeWrapper(root);

    public static void ValidateContent(StructuredRecipeContent content, bool retainedHistory = false, string? rawMetadata = null) =>
        SchemaOrgRecipeMapper.ValidateContent(content, retainedHistory, rawMetadata);

    public static (StructuredRecipeContent Content, string? Evidence) FromSchemaOrg(
        Guid recipeId,
        string schemaOrgJson,
        string? sourceUrl = null,
        FoodVocabularyAuthority? authority = null,
        Guid? operationId = null,
        string origin = "source",
        int? explicitServings = null,
        IReadOnlyList<string>? overrideIngredientTexts = null) =>
        SchemaOrgRecipeMapper.FromSchemaOrg(recipeId, schemaOrgJson, sourceUrl, authority, operationId, origin, explicitServings, overrideIngredientTexts);

    public static string ToSchemaOrgJson(
        StructuredRecipeContent content,
        string? existingRawMetadata = null,
        string? name = null,
        string? description = null,
        string? sourceName = null,
        bool syncTotalTime = false,
        string? totalTime = null) =>
        SchemaOrgRecipeMapper.ToSchemaOrgJson(content, existingRawMetadata, name, description, sourceName, syncTotalTime, totalTime);

    internal static RecipeIngredientLineDto ParseTolerantIngredientLine(
        string rawText,
        string? sourceRef,
        string origin,
        string[] protectedFields,
        string? supplyNameHint,
        Func<Guid> newId) =>
        SchemaOrgRecipeMapper.ParseTolerantIngredientLine(rawText, sourceRef, origin, protectedFields, supplyNameHint, newId);

    internal static StructuredRecipeExport PreparePhotoIngredientRepair(RecipePublicationFields captured, string raw, string revision) =>
        StructuredRecipeRepairPlanner.PreparePhotoIngredientRepair(captured, raw, revision);

    internal static StructuredRecipeExport PrepareContentRepair(RecipePublicationFields captured, string raw,
        string[] reasons, StructuredRecipeContent? originalSteps, string revision, StructuredRecipeContent? recorded = null) =>
        StructuredRecipeRepairPlanner.PrepareContentRepair(captured, raw, reasons, originalSteps, revision, recorded);

    internal static bool SameOriginalSteps(StructuredRecipeContent current, StructuredRecipeContent original) =>
        StructuredRecipeRepairPlanner.SameOriginalSteps(current, original);

    public static string InspectContentRevision(Recipe recipe) => StructuredRecipeFormatting.InspectContentRevision(recipe);
    public static string InspectSourceRevision(Recipe recipe) => StructuredRecipeFormatting.InspectSourceRevision(recipe);
    public static StructuredRecipeContent? Read(Recipe recipe) => StructuredRecipeFormatting.Read(recipe);
    public static string Render(RecipeIngredientLineDto row) => StructuredRecipeFormatting.Render(row);
    internal static string? Format(GroceryQuantity? value, string? unitText = null) => StructuredRecipeFormatting.Format(value, unitText);
    internal static string? FormatRaw(GroceryQuantity? value) => StructuredRecipeFormatting.FormatRaw(value);
    internal static string NewRevision() => StructuredRecipeFormatting.NewRevision();
    internal static JsonDocument? Metadata(string? raw) => StructuredRecipeFormatting.Metadata(raw);
    internal static string? Text(JsonElement item, string key) => StructuredRecipeFormatting.Text(item, key);
    internal static string NormalizeJson(string? value) => StructuredRecipeFormatting.NormalizeJson(value);

    internal static StructuredRecipeExport PrepareFreshSource(Guid id, string normalizedJson, string? sourceUrl) =>
        StructuredRecipeSourceConversion.PrepareFreshSource(id, normalizedJson, sourceUrl);

    internal static StructuredRecipeExport PrepareReviewedSource(RecipePublicationFields saved) =>
        StructuredRecipeSourceConversion.PrepareReviewedSource(saved);

    internal static StructuredRecipeExport PrepareSharedSource(Guid id, string rawMetadata, string? sourceUrl) =>
        StructuredRecipeSourceConversion.PrepareSharedSource(id, rawMetadata, sourceUrl);

    internal static StructuredRecipeExport PrepareSynthesizedSource(Guid id, string normalizedJson) =>
        StructuredRecipeSourceConversion.PrepareSynthesizedSource(id, normalizedJson);

    internal static Dictionary<int, JsonElement> BindSupplies(List<string> ingredients, JsonElement supply) =>
        StructuredRecipeSourceConversion.BindSupplies(ingredients, supply);

    internal static IReadOnlyList<RecipeInstructionSectionDto> ConvertInstructions(
        string? raw, Func<Guid> sectionId, Func<Guid> stepId, Func<string> textRevision) =>
        StructuredRecipeSourceConversion.ConvertInstructions(raw, sectionId, stepId, textRevision);

    internal static RecipePublicationFields Observe(Recipe recipe) => StructuredRecipeOperationHistory.Observe(recipe);
    internal static Recipe RestoreObservation(RecipePublicationFields value) => StructuredRecipeOperationHistory.RestoreObservation(value);
    internal static bool ValidateOriginalOperation(StructuredRecipeOperation operation) =>
        StructuredRecipeOperationHistory.ValidateOriginalOperation(operation);

    internal static StructuredRecipeWriteResult ReadValidatedRetainedResult(StructuredRecipeOperation operation) =>
        StructuredRecipeVocabularyHistory.ReadValidatedRetainedResult(operation);

    public static FoodVocabularyReference[] VocabularyReferences(StructuredRecipeOperation operation) =>
        StructuredRecipeVocabularyHistory.VocabularyReferences(operation);

    public async Task<StructuredRecipeWriteResult> EditAsync(Guid id, string expectedSourceRevision, Guid operationId,
        UpdateRecipeDto input, CancellationToken ct = default)
    {
        if (operationId == Guid.Empty) throw new ArgumentException("Operation ID is required.");
        StructuredRecipeEditPlanner.ValidateEditInput(input);
        var hash = StructuredRecipeFormatting.Hash(new { Kind = "edit", expectedSourceRevision, Input = input });
        var before = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct) ?? throw new KeyNotFoundException();
        if (await Replay(id, operationId, hash, before, ct) is { } historical) return historical;
        var authority = await vocabulary.CaptureAuthorityAsync(before.FoodMappingEvidence, ct);
        await using var transaction = await RecipeRotation.LockAsync(db, id, ct, lockSupperInputs: true);
        var recipe = await db.Recipes.SingleOrDefaultAsync(x => x.Id == id, ct) ?? throw new KeyNotFoundException();
        if (await Replay(id, operationId, hash, recipe, ct) is { } replay) return replay;
        Guard(recipe, input.ExpectedContentRevision, expectedSourceRevision);
        if (StructuredRecipeVocabularyHistory.EvidenceValue(recipe) != StructuredRecipeVocabularyHistory.EvidenceValue(before))
            throw Conflict(recipe);
        await vocabulary.ValidateLiveAuthorityAsync(authority, ct);
        var baseline = Observe(recipe);
        var priorEvidence = StructuredRecipeVocabularyHistory.EvidenceValue(recipe);
        var current = Read(recipe) ?? throw Conflict(recipe);
        var prepared = StructuredRecipeEditPlanner.PrepareEditV2(current, input, Guid.NewGuid, NewRevision);
        var mapped = FoodMappingQualification.Prepare(new(id, prepared.Content, recipe.RawMetadata), authority, operationId, current, priorEvidence);
        var result = prepared with { Content = mapped.Export.Content };
        var content = result.Content;
        // No tracked mutation occurs above this point; invalid membership/guards cannot partially save.
        RecipeMutationService.ApplyEditableDetailFields(recipe, input, validation);
        recipe.FoodMappingEvidence = mapped.Evidence;
        recipe.StructuredContent = JsonSerializer.Serialize(content, Json);
        recipe.Ingredients = JsonSerializer.Serialize(content.IngredientLines.Select(Render));
        recipe.Servings = content.Servings;
        recipe.UpdatedAt = clock.UtcNow;
        db.StructuredRecipeOperations.Add(StructuredRecipeVocabularyHistory.CreateV2(
            recipe, operationId, "edit", hash, baseline, priorEvidence, authority, input, result, recipe.FoodMappingEvidence, clock.UtcNow));
        await Invalidate(recipe, ct);
        if (transaction is not null) await transaction.CommitAsync(ct);
        return result;
    }

    private static RecipeContentConflictException Conflict(Recipe recipe) => new(InspectContentRevision(recipe), false);

    private static void Guard(Recipe recipe, string? content, string source)
    {
        if (content != InspectContentRevision(recipe) || source != InspectSourceRevision(recipe)) throw Conflict(recipe);
    }

    private async Task<StructuredRecipeWriteResult?> Replay(Guid id, Guid operation, string hash, Recipe recipe, CancellationToken ct)
    {
        var previous = await db.StructuredRecipeOperations.AsNoTracking().SingleOrDefaultAsync(x => x.RecipeId == id && x.OperationId == operation, ct);
        if (previous is null) return null;
        if (StructuredRecipeVocabularyHistory.IsV2(previous))
            return StructuredRecipeVocabularyHistory.ReplayV2(previous, hash, recipe);
        if (previous.InputHash != hash) throw Conflict(recipe);
        ValidateOriginalOperation(previous);
        return JsonSerializer.Deserialize<StructuredRecipeWriteResult>(previous.Result, Json)
            ?? throw new InvalidDataException("Invalid canonical replay.");
    }

    private async Task Invalidate(Recipe recipe, CancellationToken ct, bool deferGroceryRefresh = false)
    {
        var sidecar = await db.RecipeSearchDocuments.FindAsync([recipe.Id], ct);
        if (sidecar is null) db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = "",
            SearchMetadata = "{}",
            IndexStatus = "pending",
            EmbeddingStatus = "pending",
            EmbeddingModel = _geminiOptions.EmbeddingModelId,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });
        else { sidecar.IndexStatus = "pending"; sidecar.EmbeddingStatus = "pending"; sidecar.EmbeddingFingerprint = null; }
        await db.SaveChangesAsync(ct);
        if (!deferGroceryRefresh) await invalidation.EnlistRecipeAsync(recipe.Id, ct);
    }
}
