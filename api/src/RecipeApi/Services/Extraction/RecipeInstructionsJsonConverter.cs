using System.Text.Json;
using System.Text.Json.Serialization;
using RecipeApi.Models;

namespace RecipeApi.Services.Extraction;

internal sealed class RecipeInstructionsJsonConverter : JsonConverter<List<HowToSection>>
{
    public override List<HowToSection> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        using var document = JsonDocument.ParseValue(ref reader);
        if (document.RootElement.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var sections = new List<HowToSection>();
        var looseSteps = new List<HowToStep>();

        foreach (var instruction in document.RootElement.EnumerateArray())
        {
            if (instruction.ValueKind == JsonValueKind.String)
            {
                AddStep(looseSteps, instruction);
                continue;
            }

            if (instruction.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            if (IsSection(instruction))
            {
                FlushLooseSteps(sections, looseSteps);
                var section = ReadSection(instruction);
                if (section.ItemListElement is { Count: > 0 })
                {
                    sections.Add(section);
                }

                continue;
            }

            if (instruction.TryGetPropertyIgnoreCase("text", out var text))
            {
                AddStep(looseSteps, text);
            }
        }

        FlushLooseSteps(sections, looseSteps);
        return sections;
    }

    public override void Write(Utf8JsonWriter writer, List<HowToSection> value, JsonSerializerOptions options) =>
        throw new NotSupportedException("Recipe extraction instructions are read-only at this boundary.");

    private static bool IsSection(JsonElement instruction) =>
        instruction.TryGetPropertyIgnoreCase("itemListElement", out _) ||
        instruction.TryGetPropertyIgnoreCase("@type", out var type) &&
        type.ValueKind == JsonValueKind.String &&
        string.Equals(type.GetString(), "HowToSection", StringComparison.OrdinalIgnoreCase);

    private static HowToSection ReadSection(JsonElement element)
    {
        var section = new HowToSection
        {
            Name = element.TryGetPropertyIgnoreCase("name", out var name) && name.ValueKind == JsonValueKind.String
                ? name.GetString()
                : null,
            ItemListElement = []
        };

        if (element.TryGetPropertyIgnoreCase("itemListElement", out var steps) && steps.ValueKind == JsonValueKind.Array)
        {
            foreach (var step in steps.EnumerateArray())
            {
                if (step.ValueKind == JsonValueKind.String)
                {
                    AddStep(section.ItemListElement, step);
                }
                else if (step.ValueKind == JsonValueKind.Object && step.TryGetPropertyIgnoreCase("text", out var text))
                {
                    AddStep(section.ItemListElement, text);
                }
            }
        }

        return section;
    }

    private static void AddStep(List<HowToStep> steps, JsonElement text)
    {
        if (text.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(text.GetString()))
        {
            steps.Add(new HowToStep { Text = text.GetString() });
        }
    }

    private static void FlushLooseSteps(List<HowToSection> sections, List<HowToStep> looseSteps)
    {
        if (looseSteps.Count == 0)
        {
            return;
        }

        sections.Add(new HowToSection { Name = null, ItemListElement = [.. looseSteps] });
        looseSteps.Clear();
    }
}
