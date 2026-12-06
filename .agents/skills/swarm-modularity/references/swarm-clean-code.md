# Clean Code Adapted for Agent Swarms

Grounded in [mission](../../../core/mission.md),
[context loading](../../../core/context-loading.md), and
[execution harness](../../../core/execution-harness.md).

## 1. Why Human Clean Code Needs Adaptation for Agent Teams

Classic *Clean Code* optimizes for human visual scanning and working memory.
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
4. **Harness Blast-Radius Amplification:** Editing shared unmapped hubs (`Program.cs`,
   cross-domain overlays, catch-all mocks/tests) forces `task verify` into
   full-inventory Playwright E2E and database gates across concurrent runs.

## 2. Core Principles for Swarm-Ready Code

| Principle | Swarm Rule of Thumb | Anti-Pattern to Reject |
| :--- | :--- | :--- |
| **Vertical Single Responsibility** | One file owns **one capability seam** (one reason to change, one owning team at a time). | Horizontal catch-alls (`PlannerOverlays.tsx` importing 16 dialogs across 5 features). |
| **Bounded File Budgets** | Aim for **<350 LOC** (soft cap **500 LOC**) for production code; **<600 LOC** for test suites. | 900-LOC services/pages or 3,000–4,500-LOC append-only `.test.ts(x)` files. |
| **Constructor & Prop Honesty** | Max **5–6 injected services**; max **10–12 component props**. Every dependency is real and required. | Nullable `Service? x = null` constructor hacks or `x ?? new Service(...)` inline fallbacks added to avoid updating unit tests. |
| **Open/Closed Composition Roots** | Register features via domain modules (`AddHostingServices()`, `IEntityTypeConfiguration<T>`). | Central append lists (`Program.cs`, `OnModelCreating`, giant `switch (ProcessorName)` dispatchers). |
| **True Decomposition Over `partial`** | Split classes by **state and interface ownership** once workflows diverge. | Splitting a 2,400-LOC class into 14 `partial class` files that still share one 14-dependency constructor and one test fixture. |
| **Blast-Radius Alignment** | Co-locate slice tests and keep `test_ops.py` / `select-e2e.cjs` mappings aligned with module boundaries. | Moving routes/components into unmapped paths that silently widen E2E selection to `all`. |

## 3. Candidate Scoring & Detection Heuristics

Prioritize refactoring by **Swarm Friction**, never raw LOC alone:

`Swarm Friction = Context Cost (LOC + Partial Cluster) × Contention (Recent Churn + Co-Change Peers) × Structural Coupling × Blast Radius`

### High-Signal Smells

1. **Cross-Domain Co-Change Hubs:** >15 recent commits and >50 co-changed peer
   files across multiple capabilities.
2. **Constructor Optional-Default Accretion:** >=7 constructor dependencies or
   any nullable service parameter defaulted to `= null`.
3. **Disguised `partial class` Clusters:** Summed `<Class>.*.cs` LOC >800
   sharing a single constructor and mock surface.
4. **Multi-Journey Union Modals / Switchers:** Single components or processors
   branching across >=8 action kinds or >=3 workflow processor names.
5. **Route-Page State Machines:** `page.tsx` or single custom hooks managing
   >=20 React state/effect/ref hooks across network sync, turn locks, and UI.
6. **Append-Only Test Monoliths:** Test files >1,500 LOC where unrelated slices
   append `describe` blocks at EOF.

### Mandatory False-Positive Filter (`NO / DEFER` Rule)

Do **not** recommend standalone refactoring when:

- **Low-Churn Leaf File:** A file is large (500–1,000 LOC) but has `<= 3`
  commits in recent history and narrow fan-in within a single leaf feature.
  Defer decomposition until an OpenSpec change actively modifies that feature.
- **Tightly Coupled Concurrency Core:** A module encapsulates delicate locking,
  timeout cancellation, or crash-recovery state with low recent churn and heavy
  integration coverage. Prefer extracting only pure calculation helpers when
  that behavior is actively in scope.
