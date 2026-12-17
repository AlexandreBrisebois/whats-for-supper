using System.Globalization;
using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services.Management;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public sealed class CorpusRebuildCoordinatorProcessor(
    DemoModeOptions demoMode,
    RecipeCorpusRebuildService rebuildService,
    IWorkflowOrchestrator orchestrator) : IWorkflowProcessor
{
    public string ProcessorName => "CorpusRebuildCoordinator";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        demoMode.EnsureManagementAvailable();
        var options = ParseOptions(task.Payload);
        return await rebuildService.ExecuteBatchAsync(options, orchestrator, ct);
    }

    private static CorpusRebuildBatchOptions ParseOptions(string? payload)
    {
        if (string.IsNullOrWhiteSpace(payload))
        {
            return new CorpusRebuildBatchOptions();
        }

        using var doc = JsonDocument.Parse(payload);
        var root = doc.RootElement;

        var mode = ReadString(root, "mode") ?? "upgrade";
        var force = ReadBool(root, "force", defaultValue: false);
        var regenerateHero = ReadBool(root, "regenerateHero", defaultValue: false);
        var includeSynthesized = ReadBool(root, "includeSynthesized", defaultValue: true);
        var syncToDisk = ReadBool(root, "syncToDisk", defaultValue: false);
        var cursorText = ReadString(root, "cursor");
        Guid? cursor = Guid.TryParse(cursorText, out var parsedCursor) ? parsedCursor : null;
        var batchSize = ReadInt(root, "batchSize", defaultValue: 15);

        var executionTier = RecipeCorpusRebuildService.ResolveExecutionTier(ReadString(root, CapturePace.ExecutionTierParameter));

        return new CorpusRebuildBatchOptions(mode, force, regenerateHero, includeSynthesized, syncToDisk, cursor, batchSize, executionTier);
    }

    private static string? ReadString(JsonElement root, string name) =>
        root.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(prop.GetString())
            ? prop.GetString()!.Trim()
            : null;

    private static bool ReadBool(JsonElement root, string name, bool defaultValue)
    {
        if (!root.TryGetProperty(name, out var prop)) return defaultValue;
        if (prop.ValueKind is JsonValueKind.True or JsonValueKind.False) return prop.GetBoolean();
        if (prop.ValueKind == JsonValueKind.String && bool.TryParse(prop.GetString(), out var parsed)) return parsed;
        return defaultValue;
    }

    private static int ReadInt(JsonElement root, string name, int defaultValue)
    {
        if (!root.TryGetProperty(name, out var prop)) return defaultValue;
        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt32(out var num)) return num;
        if (prop.ValueKind == JsonValueKind.String && int.TryParse(prop.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)) return parsed;
        return defaultValue;
    }
}
