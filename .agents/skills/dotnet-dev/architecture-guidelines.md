# Backend interfaces, pipelines, and execution boundaries

Load this reference for a selected interface, async-flow, coordinator, or lifetime
decision. Preserve controller/service/data boundaries and single-source DI modules;
an abstraction should remove caller knowledge or coordination needed by the change.
Refactor after Green only within the selected behavior; method length or similar syntax
alone does not justify a new layer or adjacent cleanup.

## Async work, cancellation, and lifetimes

Follow the affected request or worker's `CancellationToken` through I/O and awaited
work. Distinguish caller cancellation from a provider timeout or retryable failure using
the selected contract and regression assertions; do not turn every cancellation into a
fallback or retry (`RecipeLexicalSearchPostgresTests.cs` already separates semantic
timeout fallback from propagated caller cancellation).

Inspect DI ownership in [Program.cs](../../../api/src/RecipeApi/Program.cs) and
`api/src/RecipeApi/Infrastructure/DependencyInjection/`. Never capture a scoped
`RecipeDbContext` in a singleton or share one context across concurrent operations;
await its operations and dispose owned scopes explicitly.
[GroceryCheckCoordinator.cs](../../../api/src/RecipeApi/Services/Grocery/GroceryCheckCoordinator.cs)
creates a fresh async scope per processed operation, and
[WorkflowWorker.cs](../../../api/src/RecipeApi/Services/Workflow/WorkflowWorker.cs) creates
separate execution scopes for parallel background tasks.

Reuse registered `IHttpClientFactory` clients (`Program.cs`) and inspect handler
lifetime and response disposal when changing outbound I/O. Do not add a client pool,
context pool, or retry policy merely because an example uses one. PostgreSQL
transactions, isolation, and locking remain in [database](../database/SKILL.md).

## WFS pipeline, time, and write-coordinator seams

- **HTTP pipeline:** [SuccessWrappingFilter.cs](../../../api/src/RecipeApi/Infrastructure/SuccessWrappingFilter.cs)
  wraps 2xx JSON responses (`[SkipWrapping]` for streams/SSE),
  [HearthAuthenticationHandler.cs](../../../api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs)
  enforces `HEARTH_SECRET`, [FamilyMemberIdModelBinder.cs](../../../api/src/RecipeApi/Infrastructure/FamilyMemberIdModelBinder.cs)
  binds `X-Family-Member-Id`, and [DemoAiActionAttribute.cs](../../../api/src/RecipeApi/Infrastructure/DemoAiActionAttribute.cs)
  / [DemoManagementActionAttribute.cs](../../../api/src/RecipeApi/Infrastructure/DemoManagementActionAttribute.cs)
  enforce Demo Mode boundaries (`412` on stale generation).
- **Civil calendar:** Use `IClock` + [DeploymentCalendar.cs](../../../api/src/RecipeApi/Services/Infrastructure/DeploymentCalendar.cs)
  for deployment-local dates, week boundaries, and expiry checks.
- **Write coordinators & post-commit SSE:** Route concurrent aggregate mutations
  through [GroceryCheckCoordinator.cs](../../../api/src/RecipeApi/Services/Grocery/GroceryCheckCoordinator.cs),
  [HostingWriteCoordinator.cs](../../../api/src/RecipeApi/Services/Hosting/HostingWriteCoordinator.cs),
  `VotingBoundary`, `RecoveryBoundary`, and `ScheduleRevisionClock`. Publish SSE
  projections (`IScheduleEventPublisher` / `SupperProjectionPublisher`) after commit
  rather than spawning unawaited background work that touches request-scoped services.

For discovered versions, consult official
[EF context lifetime and concurrency guidance](https://learn.microsoft.com/en-us/ef/core/dbcontext-configuration/)
and [HttpClient lifetime guidance](https://learn.microsoft.com/en-us/dotnet/fundamentals/networking/http/httpclient-guidelines)
without replacing approved WFS behavior with generic framework defaults.
