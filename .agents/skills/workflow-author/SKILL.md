---
name: workflow-author
description: Repeatable pattern for creating YAML-defined workflows and wiring them into the API via the WorkflowOrchestrator.
---

# Skill: Workflow Author

Follow [contract/testing](../../core/contract-testing.md): approve affected API or
workflow intent, write regression tests, then implement. Bundled YAML definitions live in `api/src/RecipeApi/Workflows/` (see
[recipe-import.yaml](../../../api/src/RecipeApi/Workflows/recipe-import.yaml)
and [dreaming.yaml](../../../api/src/RecipeApi/Workflows/dreaming.yaml)); `api/RecipeApi.csproj`
packages them under `Workflows/` in the build/publish output, and
`WorkflowRootResolver` defaults to `Path.Combine(AppContext.BaseDirectory, "Workflows")`
(honoring explicit `WORKFLOWS_ROOT` / `WorkflowsRoot` overrides) so
`WorkflowRepository` reads them directly without startup copying into
`DATA_ROOT/workflows/`. `WorkflowOrchestrator` validates parameters and
persists `WorkflowInstance` + `WorkflowTask` rows transactionally, and
`WorkflowWorker` dispatches processors. These are runtime entities, not agent
tasks or Taskfile commands.

## 1. YAML Schema & Chained Schedules

| Field                | Required | Notes                                                                                                                              |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `name`               | ✅       | Definition name; matches bundled filename convention                                                                               |
| `parameters`         | ✅       | Required names, optional `?`-suffixed names (e.g. `repairReasons?` in `recipe-import.yaml`), or `parameters: []` (`dreaming.yaml`) |
| `tasks[].name`       | ✅       | Unique within the workflow                                                                                                         |
| `tasks[].processor`  | ✅       | Registered `IWorkflowProcessor.ProcessorName` (including `StartWorkflow` for chained workflows)                                    |
| `tasks[].depends_on` | ❌       | Task names that must complete before this task runs                                                                                |
| `tasks[].payload`    | ❌       | Key/value pairs interpolated with `{{ paramName }}`                                                                                |

Cron-scheduled workflows (`DreamingWorkflowSeeder` / `dreaming.yaml`) and `StartWorkflow`
chains follow the same schema. Preserve `WorkflowProcessorHistory` replay records when
retiring or reshaping processors/workflows.

## 2. Processors & DI Registration

1. Implement `IWorkflowProcessor` (`ProcessorName` + `ExecuteAsync(WorkflowTask, CancellationToken)`)
   and vertical domain logic under `api/src/RecipeApi/Services/<Domain>/` or `Services/Processors/`.
2. Register the processor in [WorkflowServiceCollectionExtensions.cs](../../../api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs)
   (shared by `Program.cs` and `TestHostServiceRegistration`).
3. Classify any AI or management processor in `DemoBypassProcessorNames` or
   `ManagementProcessorNames` inside `WorkflowServiceCollectionExtensions.cs` so Demo
   Mode bypasses and `[DemoManagementAction]` boundaries stay enforced.

## 3. Endpoints, Examples & Verification

- Reuse `POST /api/workflows/{workflowId}/trigger` when the standard authorization boundary
  fits. New trigger/bulk endpoints require an approved OpenAPI partial first, typed DTOs
  under `Services/<Domain>/` honoring `SuccessWrappingFilter` (never double-wrap), and
  `[DemoAiAction]` or `[DemoManagementAction]` where applicable.
- Update affected REST examples (e.g., [07-workflow.rest](../../../api/src/RestClient/07-workflow.rest))
  and run `task gen:client` + `task typecheck` when API contracts change.
- Validate YAML definitions, parameter schemas, and registered processor names mechanically
  via `task test:api -- --filter WorkflowDefinitionValidationTests`, alongside behavioral
  tests for persisted instances/tasks, dependency ordering, retries, and completion. Preserve
  side-effectful orchestration fakes in integration factories; never trigger bulk, reset, or
  restore operations against live data without authorization.
