using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using RecipeApi.Controllers;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Workflow;
using Xunit;

namespace RecipeApi.Tests.Contracts;

public class WorkflowDefinitionValidationTests
{
    private static readonly string[] ParameterizedManagementProcessorNames =
    [
        "SyncToDisk",
        "SyncFromDisk",
        "ExportRecipes",
        "ImportRecipes",
        "PruneWorkflows",
        "ProcessMaintenanceCommands",
        "PruneMaintenanceCommands",
        "GenerateDreamingReport",
        "CaptureDemoState",
        "RestoreDemoState",
    ];

    [Fact]
    public async Task AllProductionWorkflowYamlFiles_ParseAndSatisfyDagAndProcessorContracts()
    {
        var repoRoot = FindRepoRoot();
        var workflowsDir = Path.Combine(repoRoot, "api", "src", "RecipeApi", "Workflows");
        var workflowFiles = Directory.GetFiles(workflowsDir, "*.yaml")
            .OrderBy(static f => f, StringComparer.Ordinal)
            .ToArray();

        Assert.True(workflowFiles.Length >= 16, $"Expected at least 16 workflow YAML files, found {workflowFiles.Length}.");

        using var db = TestDbContextFactory.Create();
        var storage = new InMemoryStorageProvider();
        var repository = new WorkflowRepository(storage);
        var orchestrator = new WorkflowOrchestrator(new SystemClock(), repository, db);

        var registeredProcessors = DiscoverRegisteredProcessorNames(db, repoRoot);
        var workflowIds = new HashSet<string>(StringComparer.Ordinal);

        foreach (var filePath in workflowFiles)
        {
            var fileName = Path.GetFileName(filePath);
            var workflowId = Path.GetFileNameWithoutExtension(filePath);
            workflowIds.Add(workflowId);
            await storage.SaveAsync("workflows", fileName, await File.ReadAllTextAsync(filePath));
        }

        foreach (var workflowId in workflowIds.OrderBy(static id => id, StringComparer.Ordinal))
        {
            var definition = await orchestrator.GetDefinitionAsync(workflowId);
            Assert.Equal(workflowId, definition.Name);

            ValidateWorkflowGraphAndProcessors(definition, registeredProcessors, workflowIds);
        }

        Assert.DoesNotContain("classify-recipe-vegetarian", workflowIds);
        Assert.DoesNotContain("ClassifyRecipeVegetarian", registeredProcessors);
        Assert.DoesNotContain("VegetarianClassificationStatus", registeredProcessors);
    }

    [Fact]
    public async Task CorpusRebuildWorkflows_ExistAndDeclareExpectedParametersAndDag()
    {
        var repoRoot = FindRepoRoot();
        var workflowsDir = Path.Combine(repoRoot, "api", "src", "RecipeApi", "Workflows");
        using var db = TestDbContextFactory.Create();
        var storage = new InMemoryStorageProvider();
        var repository = new WorkflowRepository(storage);
        var orchestrator = new WorkflowOrchestrator(new SystemClock(), repository, db);
        var registeredProcessors = DiscoverRegisteredProcessorNames(db, repoRoot);

        foreach (var workflowId in new[] { "recipe-corpus-rebuild", "recipe-rebuild" })
        {
            var path = Path.Combine(workflowsDir, $"{workflowId}.yaml");
            Assert.True(File.Exists(path), $"Expected workflow YAML at {path}");
            await storage.SaveAsync("workflows", $"{workflowId}.yaml", await File.ReadAllTextAsync(path));
        }

        var coordinator = await orchestrator.GetDefinitionAsync("recipe-corpus-rebuild");
        Assert.Contains("mode?", coordinator.Parameters);
        Assert.Contains("force?", coordinator.Parameters);
        Assert.Contains("regenerateHero?", coordinator.Parameters);
        Assert.Contains("includeSynthesized?", coordinator.Parameters);
        Assert.Contains("syncToDisk?", coordinator.Parameters);
        Assert.Contains("cursor?", coordinator.Parameters);
        Assert.Contains("batchSize?", coordinator.Parameters);
        Assert.Contains(coordinator.Tasks, static t => t.Processor == "CorpusRebuildCoordinator");
        Assert.Contains("CorpusRebuildCoordinator", registeredProcessors);

        var rebuild = await orchestrator.GetDefinitionAsync("recipe-rebuild");
        Assert.Contains("recipeId", rebuild.Parameters);
        Assert.Contains("rebuildMode", rebuild.Parameters);
        Assert.Contains("regenerateHero?", rebuild.Parameters);
        Assert.Contains("executionTier?", rebuild.Parameters);
        Assert.Equal(
            [
                "convert_pdf",
                "extract_recipe",
                "upgrade_synthesized",
                "generate_hero",
                "sync_recipe",
                "categorize_ingredients",
                "categorize_recipe",
                "recipe_ready",
                "queue_search_index",
            ],
            rebuild.Tasks.Select(static t => t.Name).ToArray());
    }

    [Fact]
    public void ValidateWorkflowGraph_RejectsEmptyDuplicateDanglingCyclicAndUnknownProcessorDefinitions()
    {
        var knownProcessors = new HashSet<string>(StringComparer.Ordinal) { "ExtractRecipe", "SyncRecipe" };
        var knownWorkflows = new HashSet<string>(StringComparer.Ordinal) { "sample" };

        var empty = new WorkflowDefinition { Name = "sample", Tasks = [] };
        var emptyEx = Assert.Throws<InvalidWorkflowException>(() =>
            ValidateWorkflowGraphAndProcessors(empty, knownProcessors, knownWorkflows));
        Assert.Contains("no tasks", emptyEx.Message, StringComparison.OrdinalIgnoreCase);

        var duplicateSteps = new WorkflowDefinition
        {
            Name = "sample",
            Tasks =
            [
                new WorkflowTaskDefinition { Name = "step_a", Processor = "ExtractRecipe" },
                new WorkflowTaskDefinition { Name = "step_a", Processor = "SyncRecipe" },
            ],
        };
        var dupEx = Assert.Throws<InvalidWorkflowException>(() =>
            ValidateWorkflowGraphAndProcessors(duplicateSteps, knownProcessors, knownWorkflows));
        Assert.Contains("Duplicate task", dupEx.Message, StringComparison.OrdinalIgnoreCase);

        var dangling = new WorkflowDefinition
        {
            Name = "sample",
            Tasks =
            [
                new WorkflowTaskDefinition
                {
                    Name = "step_a",
                    Processor = "ExtractRecipe",
                    DependsOn = ["missing_step"],
                },
            ],
        };
        var danglingEx = Assert.Throws<InvalidWorkflowException>(() =>
            ValidateWorkflowGraphAndProcessors(dangling, knownProcessors, knownWorkflows));
        Assert.Contains("missing_step", danglingEx.Message, StringComparison.Ordinal);

        var cyclic = new WorkflowDefinition
        {
            Name = "sample",
            Tasks =
            [
                new WorkflowTaskDefinition { Name = "a", Processor = "ExtractRecipe", DependsOn = ["c"] },
                new WorkflowTaskDefinition { Name = "b", Processor = "SyncRecipe", DependsOn = ["a"] },
                new WorkflowTaskDefinition { Name = "c", Processor = "SyncRecipe", DependsOn = ["b"] },
            ],
        };
        var cycleEx = Assert.Throws<InvalidWorkflowException>(() =>
            ValidateWorkflowGraphAndProcessors(cyclic, knownProcessors, knownWorkflows));
        Assert.Contains("cycle", cycleEx.Message, StringComparison.OrdinalIgnoreCase);

        var unknownProcessor = new WorkflowDefinition
        {
            Name = "sample",
            Tasks =
            [
                new WorkflowTaskDefinition { Name = "step_a", Processor = "NonExistentProcessor" },
            ],
        };
        var procEx = Assert.Throws<InvalidWorkflowException>(() =>
            ValidateWorkflowGraphAndProcessors(unknownProcessor, knownProcessors, knownWorkflows));
        Assert.Contains("NonExistentProcessor", procEx.Message, StringComparison.Ordinal);
    }

    private static void ValidateWorkflowGraphAndProcessors(
        WorkflowDefinition definition,
        IReadOnlySet<string> registeredProcessors,
        IReadOnlySet<string> knownWorkflowIds)
    {
        if (string.IsNullOrWhiteSpace(definition.Name))
        {
            throw new InvalidWorkflowException("Workflow definition name cannot be empty.");
        }

        if (definition.Tasks.Count == 0)
        {
            throw new InvalidWorkflowException($"Workflow '{definition.Name}' contains no tasks.");
        }

        var declaredParameters = new HashSet<string>(StringComparer.Ordinal);
        foreach (var rawParam in definition.Parameters)
        {
            var normalized = rawParam.TrimEnd('?');
            if (string.IsNullOrWhiteSpace(normalized) || !declaredParameters.Add(normalized))
            {
                throw new InvalidWorkflowException($"Workflow '{definition.Name}' has invalid or duplicate parameter '{rawParam}'.");
            }
        }

        var taskNames = new HashSet<string>(StringComparer.Ordinal);
        foreach (var task in definition.Tasks)
        {
            if (string.IsNullOrWhiteSpace(task.Name))
            {
                throw new InvalidWorkflowException($"Workflow '{definition.Name}' contains a task with an empty name.");
            }

            if (!taskNames.Add(task.Name))
            {
                throw new InvalidWorkflowException($"Duplicate task name '{task.Name}' in workflow '{definition.Name}'.");
            }

            if (string.IsNullOrWhiteSpace(task.Processor) || !registeredProcessors.Contains(task.Processor))
            {
                throw new InvalidWorkflowException(
                    $"Workflow '{definition.Name}' task '{task.Name}' references unregistered processor '{task.Processor}'.");
            }

            if (task.Processor == "StartWorkflow"
                && task.Payload.TryGetValue("workflowId", out var rawTarget)
                && rawTarget is string targetWorkflowId
                && !targetWorkflowId.Contains("{{", StringComparison.Ordinal)
                && !knownWorkflowIds.Contains(targetWorkflowId))
            {
                throw new InvalidWorkflowException(
                    $"Workflow '{definition.Name}' task '{task.Name}' dispatches unknown child workflow '{targetWorkflowId}'.");
            }
        }

        var inDegree = taskNames.ToDictionary(static n => n, static _ => 0, StringComparer.Ordinal);
        var dependents = taskNames.ToDictionary(static n => n, static _ => new List<string>(), StringComparer.Ordinal);

        foreach (var task in definition.Tasks)
        {
            var seenDeps = new HashSet<string>(StringComparer.Ordinal);
            foreach (var dep in task.DependsOn)
            {
                if (string.IsNullOrWhiteSpace(dep) || !taskNames.Contains(dep))
                {
                    throw new InvalidWorkflowException(
                        $"Workflow '{definition.Name}' task '{task.Name}' depends on non-existent task '{dep}'.");
                }

                if (dep == task.Name)
                {
                    throw new InvalidWorkflowException(
                        $"Workflow '{definition.Name}' task '{task.Name}' has a self-dependency cycle.");
                }

                if (seenDeps.Add(dep))
                {
                    inDegree[task.Name]++;
                    dependents[dep].Add(task.Name);
                }
            }
        }

        var ready = new Queue<string>(inDegree.Where(static kv => kv.Value == 0).Select(static kv => kv.Key));
        var visitedCount = 0;

        while (ready.Count > 0)
        {
            var current = ready.Dequeue();
            visitedCount++;

            foreach (var next in dependents[current])
            {
                inDegree[next]--;
                if (inDegree[next] == 0)
                {
                    ready.Enqueue(next);
                }
            }
        }

        if (visitedCount != definition.Tasks.Count)
        {
            throw new InvalidWorkflowException($"Workflow '{definition.Name}' contains a dependency cycle.");
        }
    }

    private static HashSet<string> DiscoverRegisteredProcessorNames(RecipeDbContext db, string repoRoot)
    {
        var diDir = Path.Combine(repoRoot, "api", "src", "RecipeApi", "Infrastructure", "DependencyInjection");
        var registrationFiles = new[] { Path.Combine(repoRoot, "api", "src", "RecipeApi", "Program.cs") }
            .Concat(Directory.Exists(diDir) ? Directory.GetFiles(diDir, "*.cs") : []);
        var programCs = string.Join("\n", registrationFiles.Select(File.ReadAllText));
        var processorTypes = typeof(IWorkflowProcessor).Assembly.GetTypes()
            .Where(static t => typeof(IWorkflowProcessor).IsAssignableFrom(t) && t is { IsClass: true, IsAbstract: false })
            .ToArray();

        var names = new HashSet<string>(StringComparer.Ordinal);
        var parameterizedTypes = new HashSet<Type>
        {
            typeof(ManagementProcessor),
            typeof(DemoModeBypassProcessor),
        };

        foreach (var type in processorTypes)
        {
            if (parameterizedTypes.Contains(type))
            {
                continue;
            }

            var instance = (IWorkflowProcessor)RuntimeHelpers.GetUninitializedObject(type);
            Assert.False(
                string.IsNullOrWhiteSpace(instance.ProcessorName),
                $"IWorkflowProcessor implementation '{type.Name}' requires explicit parameterized registration handling.");
            Assert.True(
                Regex.IsMatch(programCs, $@"\b{Regex.Escape(type.Name)}\b"),
                $"IWorkflowProcessor implementation '{type.Name}' is not registered in Program.cs.");
            names.Add(instance.ProcessorName);
        }

        foreach (var managementProcessorName in ParameterizedManagementProcessorNames)
        {
            Assert.Contains($"\"{managementProcessorName}\"", programCs, StringComparison.Ordinal);
            var processor = new ManagementProcessor(null!, db, managementProcessorName);
            names.Add(processor.ProcessorName);
        }

        return names;
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "specs", "openapi.yaml")))
            {
                return dir.FullName;
            }

            dir = dir.Parent;
        }

        throw new FileNotFoundException("Could not locate repository root containing specs/openapi.yaml.");
    }

    [Fact]
    public async Task WorkflowControllerTrigger_DefaultsRecipeRebuildExecutionTierToEconomy()
    {
        var orchestrator = new RecordingWorkflowOrchestrator();
        var controller = new WorkflowController(
            new SystemClock(),
            orchestrator,
            null!,
            new DemoModeOptions(new ConfigurationBuilder().Build()));

        await controller.Trigger("recipe-rebuild", new WorkflowTriggerRequestDto
        {
            Parameters = new Dictionary<string, string>
            {
                ["recipeId"] = Guid.NewGuid().ToString(),
                ["rebuildMode"] = "force-rebuild"
            }
        });
        Assert.Equal("economy", orchestrator.LastParameters!["executionTier"]);

        await controller.Trigger("recipe-rebuild", new WorkflowTriggerRequestDto
        {
            Parameters = new Dictionary<string, string>
            {
                ["recipeId"] = Guid.NewGuid().ToString(),
                ["rebuildMode"] = "force-rebuild",
                ["executionTier"] = "fast"
            }
        });
        Assert.Equal("fast", orchestrator.LastParameters!["executionTier"]);

        await controller.Trigger("dreaming", new WorkflowTriggerRequestDto
        {
            Parameters = new Dictionary<string, string>()
        });
        Assert.False(orchestrator.LastParameters!.ContainsKey("executionTier"));
    }

    private sealed class RecordingWorkflowOrchestrator : IWorkflowOrchestrator
    {
        public Dictionary<string, string>? LastParameters { get; private set; }

        public Task<WorkflowInstance> TriggerAsync(
            string workflowId,
            Dictionary<string, string> parameters,
            DateTimeOffset? scheduledAt = null)
        {
            LastParameters = new Dictionary<string, string>(parameters, StringComparer.Ordinal);
            return Task.FromResult(new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = workflowId });
        }

        public Task<WorkflowInstance> TriggerImportAsync(Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters) =>
            throw new NotSupportedException();

        public Task<WorkflowInstance> TriggerReportAsync(Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters) =>
            throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeUrlCaptureAsync(Guid instanceId, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeRecipeFollowupAsync(Guid instanceId, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<WorkflowDefinition> GetDefinitionAsync(string workflowId) =>
            throw new NotSupportedException();
    }
}
