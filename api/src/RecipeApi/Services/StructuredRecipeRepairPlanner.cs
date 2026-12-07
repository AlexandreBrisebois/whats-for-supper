using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Pure repair planning for photo-ingredient and instruction-step repairs while preserving human-protected facts.
/// </summary>
internal static class StructuredRecipeRepairPlanner
{
    // Preserves human-protected and unknown ingredient facts while allowing source-owned
    // rows to be renamed, reordered, added, or removed during guided repair.
    internal static StructuredRecipeExport PreparePhotoIngredientRepair(RecipePublicationFields captured, string raw, string revision)
    {
        var current = StructuredRecipeContentStore.Read(new Recipe { Id = captured.Id, StructuredContent = captured.StructuredContent })
            ?? throw new InvalidDataException("Ingredient repair requires captured canonical content.");
        var generated = StructuredRecipeContentStore.PrepareFreshSource(captured.Id, raw, captured.SourceUrl);

        static bool IsProtected(RecipeIngredientLineDto line) =>
            line.Provenance.Origin != "source" || line.Provenance.ProtectedFields.Count != 0;

        var hasProtectedLines = current.IngredientLines.Any(IsProtected);
        var generatedCounts = generated.Content.IngredientLines
            .GroupBy(x => x.Description, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        var uniqueSourceByDescription = current.IngredientLines
            .Where(x => !IsProtected(x))
            .GroupBy(x => x.Description, StringComparer.Ordinal)
            .Where(g => g.Count() == 1 && generatedCounts.GetValueOrDefault(g.Key) == 1)
            .ToDictionary(g => g.Key, g => g.Single(), StringComparer.Ordinal);

        var reusedIds = new HashSet<Guid>();
        RecipeIngredientLineDto ReuseUnchangedSourceIdentity(RecipeIngredientLineDto next) =>
            uniqueSourceByDescription.TryGetValue(next.Description, out var saved)
            && saved.Shopping.Name == next.Shopping.Name
            && reusedIds.Add(saved.Id)
                ? next with { Id = saved.Id, Shopping = saved.Shopping }
                : next;

        RecipeIngredientLineDto[] lines;
        if (!hasProtectedLines)
        {
            lines = generated.Content.IngredientLines.Select(ReuseUnchangedSourceIdentity).ToArray();
        }
        else
        {
            StructuredRecipeContent? old = null;
            if (!string.IsNullOrWhiteSpace(captured.RawMetadata))
            {
                try
                {
                    old = StructuredRecipeContentStore.PrepareFreshSource(captured.Id, captured.RawMetadata, captured.SourceUrl).Content;
                }
                catch (Exception)
                {
                    old = null;
                }
            }

            var generatedLines = generated.Content.IngredientLines;
            var slots = new RecipeIngredientLineDto?[generatedLines.Count];
            var retainedProtected = new List<RecipeIngredientLineDto>();

            static int FindUnclaimedSlot(
                IReadOnlyList<RecipeIngredientLineDto> candidates,
                RecipeIngredientLineDto?[] allocated,
                Func<RecipeIngredientLineDto, bool> predicate)
            {
                for (var i = 0; i < candidates.Count; i++)
                {
                    if (allocated[i] is null && predicate(candidates[i]))
                        return i;
                }
                return -1;
            }

            for (var index = 0; index < current.IngredientLines.Count; index++)
            {
                var saved = current.IngredientLines[index];
                if (!IsProtected(saved)) continue;

                var originalDesc = old is not null && saved.Provenance.SourceRef == current.SourceRevision && index < old.IngredientLines.Count
                    ? old.IngredientLines[index].Description
                    : null;

                var slotIndex = -1;
                if (originalDesc is not null)
                {
                    slotIndex = FindUnclaimedSlot(generatedLines, slots, x => x.Description == originalDesc);
                    if (slotIndex < 0)
                        slotIndex = FindUnclaimedSlot(generatedLines, slots, x => string.Equals(x.Description, originalDesc, StringComparison.OrdinalIgnoreCase));
                }
                if (slotIndex < 0)
                    slotIndex = FindUnclaimedSlot(generatedLines, slots, x => x.Description == saved.Description);
                if (slotIndex < 0)
                    slotIndex = FindUnclaimedSlot(generatedLines, slots, x => string.Equals(x.Description, saved.Description, StringComparison.OrdinalIgnoreCase));

                if (slotIndex >= 0)
                    slots[slotIndex] = saved;
                else
                    retainedProtected.Add(saved);
            }

            for (var i = 0; i < slots.Length; i++)
            {
                slots[i] ??= ReuseUnchangedSourceIdentity(generatedLines[i]);
            }

            lines = [.. slots.OfType<RecipeIngredientLineDto>(), .. retainedProtected];
        }

        // This operation selects ingredient repair only. The current declared
        // basis (when human-protected rows exist), instruction IDs/text/bindings
        // and human fields remain owned by their existing editor.
        var merged = current with
        {
            ContentRevision = revision,
            SourceRevision = generated.Content.SourceRevision,
            Servings = hasProtectedLines ? current.Servings : generated.Content.Servings,
            IngredientLines = lines
        };
        return generated with { Content = CookingStepProjection.Revalidate(current, merged) };
    }

    internal static StructuredRecipeExport PrepareContentRepair(RecipePublicationFields captured, string raw,
        string[] reasons, StructuredRecipeContent? originalSteps, string revision, StructuredRecipeContent? recorded = null)
    {
        var current = StructuredRecipeContentStore.Read(new Recipe { Id = captured.Id, StructuredContent = captured.StructuredContent })
            ?? throw new InvalidDataException("Content repair requires captured canonical facts.");
        var prepared = reasons.Contains("ingredients") ? PreparePhotoIngredientRepair(captured, raw, revision)
            : new StructuredRecipeExport(captured.Id, current with { ContentRevision = revision }, captured.RawMetadata);
        var content = prepared.Content;
        if (reasons.Contains("steps") && originalSteps is not null && SameOriginalSteps(current, originalSteps))
        {
            // A complete source-owned sequence may be replaced. Partial/reordered
            // human sequences have no proven correspondence and remain untouched.
            var sections = new Queue<Guid>(recorded?.InstructionSections.Select(x => x.Id) ?? []);
            var stepIds = new Queue<Guid>(recorded?.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id) ?? []);
            var revisions = new Queue<string>(recorded?.InstructionSections.SelectMany(x => x.Steps).Select(x => x.TextRevision) ?? []);
            var generated = StructuredRecipeContentStore.ConvertInstructions(raw, () => recorded is null ? Guid.NewGuid() : sections.Dequeue(),
                () => recorded is null ? Guid.NewGuid() : stepIds.Dequeue(),
                () => recorded is null ? StructuredRecipeContentStore.NewRevision() : revisions.Dequeue());
            var oldSteps = current.InstructionSections.SelectMany(x => x.Steps).ToArray();
            var newSteps = generated.SelectMany(x => x.Steps).ToArray();
            content = content with
            {
                InstructionSections = generated.Select(section =>
                {
                    var matching = current.InstructionSections.Where(x => x.Name == section.Name).ToArray();
                    var reuseSection = matching.Length == 1 && generated.Count(x => x.Name == section.Name) == 1;
                    return section with
                    {
                        Id = reuseSection ? matching[0].Id : section.Id,
                        Steps = section.Steps.Select(step =>
                        {
                            var same = oldSteps.Where(x => x.Text == step.Text).ToArray();
                            return same.Length == 1 && newSteps.Count(x => x.Text == step.Text) == 1 ? same[0] : step;
                        }).ToArray()
                    };
                }).ToArray()
            };
            if (recorded is not null && (sections.Count != 0 || stepIds.Count != 0 || revisions.Count != 0))
                throw new InvalidDataException("Recorded instruction identities differ from selected source steps.");
        }
        content = CookingStepProjection.Revalidate(current, content);
        content = recorded is null ? CookingStepRelationshipProducer.Discover(content, current)
            : CookingStepRelationshipProducer.DiscoverRecorded(content, current, recorded);
        return prepared with { Content = content };
    }

    internal static bool SameOriginalSteps(StructuredRecipeContent current, StructuredRecipeContent original) =>
        JsonSerializer.Serialize(current.InstructionSections.Select(section => new
        { section.Id, section.Name, Steps = section.Steps.Select(step => new { step.Id, step.Text, step.TextRevision }) }), StructuredRecipeContentStore.Json)
        == JsonSerializer.Serialize(original.InstructionSections.Select(section => new
        { section.Id, section.Name, Steps = section.Steps.Select(step => new { step.Id, step.Text, step.TextRevision }) }), StructuredRecipeContentStore.Json);
}
