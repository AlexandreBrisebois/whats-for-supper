using System.Text.RegularExpressions;
using RecipeApi.Models;
using YamlDotNet.Serialization;
using YamlDotNet.Serialization.NamingConventions;
using TaskStatus = RecipeApi.Models.TaskStatus;
using WorkflowStatus = RecipeApi.Models.WorkflowStatus;

namespace RecipeApi.Services;

internal sealed class WorkflowDefinitionValidator
{
    private readonly IDeserializer _deserializer = new DeserializerBuilder()
        .WithNamingConvention(UnderscoredNamingConvention.Instance)
        .Build();

    internal WorkflowDefinition DeserializeAndValidate(string workflowId, string yaml)
    {
        var definition = _deserializer.Deserialize<WorkflowDefinition>(yaml);

        if (definition == null)
        {
            throw new InvalidWorkflowException($"Workflow definition {workflowId}.yaml is empty or invalid.");
        }

        ValidateDefinition(definition);

        return definition;
    }

    internal static WorkflowInstance ConstructInstance(string workflowId, WorkflowDefinition definition,
        Dictionary<string, string> parameters, DateTimeOffset now, DateTimeOffset? scheduledAt = null)
    {
        // Validate that all required parameters are provided.
        foreach (var param in definition.Parameters)
        {
            if (!IsOptionalParameter(param) && !parameters.ContainsKey(ParameterName(param)))
            {
                throw new InvalidWorkflowException($"Missing required parameter: {ParameterName(param)}");
            }
        }

        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = workflowId,
            Status = WorkflowStatus.Pending,
            Parameters = System.Text.Json.JsonSerializer.Serialize(parameters),
            CreatedAt = now,
            UpdatedAt = now
        };

        AddTasks(instance, definition, parameters, now, scheduledAt);

        return instance;
    }

    private static void AddTasks(WorkflowInstance instance, WorkflowDefinition definition,
        Dictionary<string, string> parameters, DateTimeOffset now, DateTimeOffset? scheduledAt)
    {
        foreach (var taskDef in definition.Tasks)
        {
            var task = new WorkflowTask
            {
                CreatedAt = now,
                UpdatedAt = now,
                TaskId = Guid.NewGuid(),
                InstanceId = instance.Id,
                TaskName = taskDef.Name,
                ProcessorName = taskDef.Processor,
                Status = taskDef.DependsOn.Any() ? TaskStatus.Waiting : TaskStatus.Pending,
                ScheduledAt = !taskDef.DependsOn.Any() ? scheduledAt : null,
                DependsOn = taskDef.DependsOn.ToArray(),
                Payload = SubstituteVariables(taskDef.Payload, parameters, definition.Parameters)
            };
            instance.Tasks.Add(task);
        }
    }

    private static string SubstituteVariables(
        Dictionary<string, object> payload,
        Dictionary<string, string> parameters,
        List<string> definitionParameters)
    {
        var substitutedPayload = new Dictionary<string, object>();
        var regex = new Regex(@"\{\{(.*?)\}\}");
        var optionalParameters = definitionParameters
            .Where(IsOptionalParameter)
            .Select(ParameterName)
            .ToHashSet(StringComparer.Ordinal);

        foreach (var entry in payload)
        {
            if (entry.Value is string value)
            {
                var matches = regex.Matches(value);
                if (matches.Any(match =>
                    optionalParameters.Contains(match.Groups[1].Value.Trim())
                    && !parameters.ContainsKey(match.Groups[1].Value.Trim())))
                {
                    continue;
                }

                var substitutedValue = regex.Replace(value, match =>
                {
                    var paramName = match.Groups[1].Value.Trim();
                    return parameters.GetValueOrDefault(paramName, match.Value);
                });

                if (bool.TryParse(substitutedValue, out var b))
                    substitutedPayload[entry.Key] = b;
                else if (long.TryParse(substitutedValue, out var n))
                    substitutedPayload[entry.Key] = n;
                else
                    substitutedPayload[entry.Key] = substitutedValue;
            }
            else
            {
                substitutedPayload[entry.Key] = entry.Value;
            }
        }

        return System.Text.Json.JsonSerializer.Serialize(substitutedPayload);
    }

    private static bool IsOptionalParameter(string parameter) => parameter.EndsWith('?', StringComparison.Ordinal);

    private static string ParameterName(string parameter) => parameter.TrimEnd('?');

    private static void ValidateDefinition(WorkflowDefinition definition)
    {
        var taskNames = definition.Tasks.Select(t => t.Name).ToHashSet();

        foreach (var task in definition.Tasks)
        {
            // 1. All depends_on IDs exist
            foreach (var dependency in task.DependsOn)
            {
                if (!taskNames.Contains(dependency))
                {
                    throw new InvalidWorkflowException($"Task '{task.Name}' depends on non-existent task '{dependency}'");
                }
            }

            // 2. All parameters used in {{variables}} are defined
            ValidateParameters(task, definition.Parameters);
        }

        // 3. No Circular Dependencies
        DetectCycles(definition);
    }

    private static void ValidateParameters(WorkflowTaskDefinition task, List<string> definedParameters)
    {
        var regex = new Regex(@"\{\{(.*?)\}\}");
        var definedParamsSet = definedParameters.Select(ParameterName).ToHashSet();

        foreach (var entry in task.Payload)
        {
            if (entry.Value is string value)
            {
                var matches = regex.Matches(value);
                foreach (Match match in matches)
                {
                    var paramName = match.Groups[1].Value.Trim();
                    if (!definedParamsSet.Contains(paramName))
                    {
                        throw new InvalidWorkflowException($"Task '{task.Name}' uses undefined parameter '{{{{{paramName}}}}}'");
                    }
                }
            }
        }
    }

    private static void DetectCycles(WorkflowDefinition definition)
    {
        var adj = definition.Tasks.ToDictionary(t => t.Name, t => t.DependsOn);
        var visited = new HashSet<string>();
        var stack = new HashSet<string>();

        foreach (var taskName in adj.Keys)
        {
            if (HasCycle(taskName, adj, visited, stack))
            {
                throw new InvalidWorkflowException("Circular dependency detected in workflow definition.");
            }
        }
    }

    private static bool HasCycle(string current, Dictionary<string, List<string>> adj, HashSet<string> visited, HashSet<string> stack)
    {
        if (stack.Contains(current)) return true;
        if (visited.Contains(current)) return false;

        visited.Add(current);
        stack.Add(current);

        foreach (var neighbor in adj[current])
        {
            if (HasCycle(neighbor, adj, visited, stack)) return true;
        }

        stack.Remove(current);
        return false;
    }
}
