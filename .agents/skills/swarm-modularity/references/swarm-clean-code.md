# Clean Code & Architecture Adapted for Agent Swarms

Grounded in [mission](../../../core/mission.md),
[context loading](../../../core/context-loading.md), and
[execution harness](../../../core/execution-harness.md).

## 1. Why Human Clean Code Needs Adaptation for Agent Teams

Classic _Clean Code_ optimizes for human visual scanning and working memory.
Multi-agent swarms operating in parallel worktrees under WFS's
**one-writer-per-shared-file** rule face four stricter operational constraints:

1. **Write-Lock Serialization & Rebase Contention:** A shared file touched by
   $N$ capabilities forces $N$ parallel agent teams to serialize or suffer Git
   conflict cascades during branch integration.
2. **Context-Window Dilution & Patch Precision:** Files >600–1,000+ LOC dilute
   attention with unrelated state, increase re-read token spend, and cause
   brittle search/replace patch collisions.
3. **Mimicry & Accretion Drift:** Agents imitate nearby structure. If a class
   has 13 constructor parameters with `= null` optional defaults or inline
   `DbContext` queries in a controller, agents copy that pattern instead of
   creating a clean collaborator.
4. **Harness & Runtime Contention:** Editing shared unmapped hubs (`Program.cs`,
   cross-domain overlays, catch-all mocks/tests) forces `task verify` into
   full-inventory Playwright E2E and database gates, while shared checkouts and
   hardcoded port `3000` cause cross-agent aborts.

## 2. Core Principles for Swarm-Ready Code

| Principle                             | Swarm Rule of Thumb                                                                                                                          | Anti-Pattern to Reject                                                                                                         |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| **Vertical Single Responsibility**    | One file owns **one capability seam** (one reason to change, one owning team at a time).                                                     | Horizontal catch-alls (`PlannerOverlays.tsx` importing 16 dialogs across 5 features).                                          |
| **Bounded File Budgets**              | Aim for **<350 LOC** (soft cap **500 LOC**) for production code; **<600 LOC** for test suites.                                               | 900-LOC services/pages or 3,000–4,500-LOC append-only `.test.ts(x)` files.                                                     |
| **Constructor & Prop Honesty**        | Max **5–6 injected services**; max **10–12 component props**. Every dependency is real and required.                                         | Nullable `Service? x = null` constructor hacks or `x ?? new Service(...)` inline fallbacks added to avoid updating unit tests. |
| **Shared Composition Modules**        | Register features via domain modules (`AddHostingServices()`, `IEntityTypeConfiguration<T>`) shared by prod and `TestWebApplicationFactory`. | Hand-mirroring 60+ registrations separately in `Program.cs` and `TestWebApplicationFactory.cs`.                                |
| **Domain Events Over Fan-Out**        | Publish domain notifications/outbox intents so downstream slices react independently.                                                        | Injecting 8+ downstream services (Grocery, Interest, Search, SSE) directly into `ScheduleService`.                             |
| **True Decomposition Over `partial`** | Split classes by **state and interface ownership** once workflows diverge.                                                                   | Splitting a 2,400-LOC class into 14 `partial class` files that still share one 14-dependency constructor and one test fixture. |
| **Enforced Feature Boundaries**       | Keep route `_components` private to their route and keep `RecipeDbContext` out of controllers.                                               | Reaching across `app/(app)/<other>/_components/` or querying EF tables inline inside HTTP controllers.                         |
| **Worktree & Port Isolation**         | Run concurrent writers in `task agent:worktree` checkouts with dedicated `WFS_PWA_PORT` and `.task/handover.md`.                             | Running parallel agents in one dirty working tree or fighting over `127.0.0.1:3000` and global `HANDOVER.md`.                  |

## 3. Two-Phase Swarm Execution Protocol

```text
Phase 0 (Single Lead — Serialized Anchor)
  └─ Update specs/openapi/{paths,schemas}/<domain>.yaml
  └─ Run task gen:client + define shared C# interface/DTO/schema stubs
  └─ Commit anchor base

Phase 1 (Parallel Fan-Out — Separate Worktrees & Ports)
  ├─ Worker A (API): Services/<Domain>/* + API/DB tests
  ├─ Worker B (PWA): components/<domain>/* + store/hook + Vitest
  └─ Worker C (QA):  e2e/mock-api/routes/<domain>.ts + builders + Playwright spec (WFS_PWA_PORT=31xx)

Phase 2 (Single-Lane Integration Queue)
  └─ Rebase branch → regenerate bundled artifacts (openapi:bundle, gen:client, agent:map) → task verify
```

## 4. Candidate Scoring & Detection Heuristics

Prioritize refactoring by **Swarm Friction**, never raw LOC alone:

`Swarm Friction = Context Cost (LOC + Partial Cluster) × Contention (Recent Churn + Co-Change Peers) × Structural Coupling × Blast Radius`

### High-Signal Smells (`task agent:modularity` & `task agent:boundaries`)

1. **Cross-Domain Co-Change Hubs:** >15 recent commits and >50 co-changed peer
   files across multiple capabilities.
2. **Constructor Optional-Default Accretion:** >=7 constructor dependencies or
   any nullable service parameter defaulted to `= null` (ratcheted by `boundary_guard.py`).
3. **Disguised `partial class` Clusters:** Summed `<Class>.*.cs` LOC >800
   sharing a single constructor and mock surface.
4. **Controller Persistence Leaks:** Any controller injecting `RecipeDbContext`
   directly instead of delegating to a domain service (ratcheted by `boundary_guard.py`).
5. **Cross-Route Private UI Imports:** Importing `app/(app)/<routeB>/_components/*`
   from outside `<routeB>` (blocked by `boundary_guard.py`).
6. **Multi-Journey Union Modals / Route State Machines:** Single components or
   `page.tsx` files branching across >=8 action kinds or >=20 React hooks.
7. **Append-Only Test & Builder Monoliths:** Test files >1,500 LOC or single
   shared fixture/builder objects edited by every feature team.

### Mandatory False-Positive Filter (`NO / DEFER` Rule)

Do **not** recommend standalone refactoring when:

- **Low-Churn Leaf File:** A file is large (500–1,000 LOC) but has `<= 3`
  commits in recent history and narrow fan-in within a single leaf feature.
  Defer decomposition until an OpenSpec change actively modifies that feature.
- **Tightly Coupled Concurrency Core:** A module encapsulates delicate locking,
  timeout cancellation, or crash-recovery state with low recent churn and heavy
  integration coverage. Prefer extracting only pure calculation helpers when
  that behavior is actively in scope.
