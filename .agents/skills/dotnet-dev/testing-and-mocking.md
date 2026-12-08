# Backend test seams and replacements

Load this reference when choosing a test seam, fixture, or dependency replacement.
Use isolated unit tests for pure behavior and real internal seams for integration
acceptance. Assert observable results and persisted side effects (rows, constraints,
ordering) without testing private methods or asserting incidental call counts.

## Select the fixture that exercises the requirement

[TestHostServiceRegistration.cs](../../../api/src/RecipeApi.Tests/Infrastructure/TestHostServiceRegistration.cs)
reuses the same `AddRecoveryAndStorageServices()`, `AddRecipeServices()`,
`AddScheduleAndGroceryServices()`, and `AddSearchServices()` modules from
`api/src/RecipeApi/Infrastructure/DependencyInjection/` as `Program.cs`, and swaps only
outer ports for [TestWebApplicationFactory.cs](../../../api/src/RecipeApi.Tests/Infrastructure/TestWebApplicationFactory.cs):

| Boundary        | Current fixture behavior and implication                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication  | `CreateAsync` disables auth; use `CreateWithAuthAsync` + `CreateAuthenticatedClient()` (`X-Hearth-Secret`) for auth assertions (`AuthEnforcementTests.cs`).                                                                                |
| Persistence     | Defaults to EF InMemory (ignoring transaction warnings) unless `Tests:PostgresConnectionString` is supplied. InMemory cannot prove PostgreSQL constraints, transactions, raw SQL, pgvector, or LINQ translation; use `task test:database`. |
| Recipe storage  | Defaults to `InMemoryRecipeStore` unless `Tests:LocalRecipeStore=true`.                                                                                                                                                                    |
| Orchestration   | Defaults to `TestWorkflowOrchestratorFactory` mock (persists workflow/task state needed by subsequent reads) unless `Tests:RealWorkflowOrchestrator=true`.                                                                                 |
| AI / Embeddings | Defaults to `StubChatClient` (or custom `IChatClient`) and a 1536-dim mocked `IEmbeddingProvider`. Stubs cannot qualify prompt quality or vector recall.                                                                                   |
| Civil time      | Pass an explicit `IClock` into `CreateAsync(clock)` / `CreateWithAuthAsync(clock: ...)` for deterministic `DeploymentCalendar` tests.                                                                                                      |

Raw `task test:api -- --filter <expr>` skips environment-gated PostgreSQL suites when
`WFS_TEST_POSTGRES_CONNECTION` is unset; inspect actual executed/skipped results and use
`task test:database` via the
[shared database runner guidance](../../core/execution-harness.md#effects-blockers-and-supporting-commands)
for relational checks. `SchemaIntegrityTests.cs` gives static/model evidence, not
migration execution (SQL/migration checks belong to [database](../database/SKILL.md)).

## Slice-scoped tests & deliberate doubles

- Place new tests in focused `Services/<Domain>/*Tests.cs` or
  `Integration/<Feature>PostgresTests.<Aspect>.cs` files (`GroceryCheckConcurrencyPostgresTests.cs`,
  `RecipeLexicalSearchPostgresTests.cs`, `OnlineRecoveryPostgresTests.cs`) instead of
  appending to multi-thousand-LOC catch-all suites.
- Replace only outer boundaries (external AI, clock, randomness, filesystem) while
  preserving persisted `WorkflowInstance` / `WorkflowTask` state transitions. Do not add
  wrapper interfaces or `= null` constructor parameters solely to mock an internal
  class. Generated client and HTTP mock parity belong to [OpenAPI](../openapi-expert/SKILL.md).

Microsoft's [EF testing guidance](https://learn.microsoft.com/en-us/ef/core/testing/choosing-a-testing-strategy)
discourages EF InMemory as a database substitute; retain existing InMemory tests for
their narrower API-contract assertions and add PostgreSQL tests where relational behavior
matters.
