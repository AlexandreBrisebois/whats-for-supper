---
name: dotnet-dev
description: Implement or fix WFS C# backend behavior, including controllers, services and persistence integration. Use for backend code changes, not frontend-only or specification-only work.
---

# WFS backend development

Follow [contract/testing](../../core/contract-testing.md) for contract order,
test-first slices, and acceptance, and the
[execution harness](../../core/execution-harness.md) for completion. WFS targets
**.NET 11** (`global.json`, [Directory.Build.props](../../../api/Directory.Build.props),
`api/RecipeApi.csproj`) with `RestorePackagesWithLockFile=true` across both NuGet lock
files (`api/packages.lock.json` and `api/src/RecipeApi.Tests/packages.lock.json`).
Check `api/Dockerfile` and official documentation matching the discovered release
before using prerelease APIs.

Start at the affected controller or service and its existing tests. Load specialist
detail only for the selected decision:

| Work                                                                                  | Reference                                                        |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Designing an interface, async flow, coordinator, or dependency lifetime               | [Architecture](architecture-guidelines.md)                       |
| Choosing a test seam, `TestWebApplicationFactory`, or PostgreSQL fixture              | [Testing and mocking](testing-and-mocking.md)                    |
| Changing an API contract, generated client, or mocks                                  | [OpenAPI procedure](../openapi-expert/SKILL.md)                  |
| Changing PostgreSQL SQL, EF mappings, indexes, migrations, or persistence concurrency | [Database procedure](../database/SKILL.md)                       |
| Creating a new YAML workflow wired into `WorkflowOrchestrator`                        | [Workflow procedure](../workflow-author/SKILL.md)                |
| Checking file placement/hotspots before writing a multi-file slice                    | [Modularity placement check](../../prompts/modularity-review.md) |

## Ratcheted boundaries & build-time modularity

Mechanical rules (zero new controller `RecipeDbContext`, zero new `= null` service ctors) are enforced by `task agent:boundaries` (see [execution harness](../../core/execution-harness.md)). Judgment rules:

1. **Vertical services & DI:** Delegate business/persistence work to vertical services under `api/src/RecipeApi/Services/<Domain>/`; keep constructors `<= 5–6` required dependencies (run `task agent:modularity -- --paths <files>` before expanding a large service). Register services in `api/src/RecipeApi/Infrastructure/DependencyInjection/*ServiceCollectionExtensions.cs` (shared by [Program.cs](../../../api/src/RecipeApi/Program.cs) and [TestHostServiceRegistration.cs](../../../api/src/RecipeApi.Tests/Infrastructure/TestHostServiceRegistration.cs)) and EF mappings in `api/src/RecipeApi/Data/Configurations/*Configurations.cs` (`IEntityTypeConfiguration<T>`).
2. **Roslyn & code-style hygiene:** [Directory.Build.props](../../../api/Directory.Build.props) enforces `EnableNETAnalyzers=true` and `EnforceCodeStyleInBuild=true` (`IDE0005`). Keep file-scoped namespaces, target-typed collection expressions, and clean formatting (`task lint:api` / `task prepare`).

## WFS HTTP pipeline & domain invariants

- **Response wrapping:** `SuccessWrappingFilter` wraps 2xx JSON controller responses
  automatically (`[SkipWrapping]` opts out for raw streams, files, and SSE)—never
  double-wrap DTOs manually.
- **Identity, Demo Mode & recovery:** Global `HearthAuthenticationHandler`
  (`HEARTH_SECRET`), `FamilyMemberIdModelBinder` (`X-Family-Member-Id`),
  `[DemoAiAction]` / `[DemoManagementAction]` + `DemoGenerationProtocol` (`412` header),
  and `RecoveryBoundaryMiddleware` govern request admission; keep secrets out of logs
  and test evidence.
- **Civil calendar & coordinators:** Inject `IClock` and `DeploymentCalendar` for all
  household civil dates (`today`, week offsets, cooldowns, hosting expiry)—never
  `DateTime.Now`/`Today` or raw UTC midnight. Route concurrent mutations on shared
  aggregates through established coordinators (`GroceryCheckCoordinator`,
  `HostingWriteCoordinator`, `VotingBoundary`, `RecoveryBoundary`, `ScheduleRevisionClock`).

## Testing & focused verification

- **Fast loop:** `task test:api -- --filter <FullyQualifiedName>` runs unit,
  contract parity ([OpenApiDocumentParityTests.cs](../../../api/src/RecipeApi.Tests/Contracts/OpenApiDocumentParityTests.cs),
  [SchemaParityTests.cs](../../../api/src/RecipeApi.Tests/Contracts/SchemaParityTests.cs),
  [SseEventContractTests.cs](../../../api/src/RecipeApi.Tests/Contracts/SseEventContractTests.cs)),
  and `TestWebApplicationFactory` suites against real PostgreSQL (Docker required). Environment-gated PostgreSQL tests skip
  when `WFS_TEST_POSTGRES_CONNECTION` is unset—inspect executed/skipped counts rather
  than assuming relational coverage.
- **PostgreSQL parity:** Run `task test:database` whenever acceptance depends on
  PostgreSQL constraints, SQL, JSONB, pgvector, or concurrent transactions.
- **Slice-scoped test files:** Place new suites in focused `Services/<Domain>/*Tests.cs`
  or `Integration/<Feature>PostgresTests.<Aspect>.cs` files instead of appending to
  multi-thousand-LOC monoliths.
