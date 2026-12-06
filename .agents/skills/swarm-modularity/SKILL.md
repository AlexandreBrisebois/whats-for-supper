---
name: swarm-modularity
description: Audit Single Responsibility (SRP) violations, reduce multi-agent file contention, and decompose overloaded files safely across WFS seams for parallel agent teams.
---

# Swarm Modularity & SRP Decomposition

Follow [AGENT.md](../../../AGENT.md), [context loading](../../core/context-loading.md),
and [mission](../../core/mission.md). Load
[Swarm Clean Code reference](references/swarm-clean-code.md) for multi-agent
design rules, candidate scoring formulas, and WFS seam decomposition patterns.

Review and planning requests end in ranked findings and bounded remediation
plans; they do not authorize edits. Only decompose code when explicitly
authorized by the user or an accepted OpenSpec task, keeping unrelated dirty
work untouched.

## 1. Identify and Rank Candidates Deterministically

Never rank SRP candidates by raw line count alone. Run the harness audit first:

- Repository top offenders: `task agent:modularity`
- Scoped to a feature/domain: `task agent:modularity -- --area <keyword>`
- Specific files or diff candidates: `task agent:modularity -- --paths <path...>`
- Include catch-all test monoliths: `task agent:modularity -- --include-tests`
- Machine-readable output: `task agent:modularity -- --format json`

Then check verification blast radius on top candidates with:

- `task verify:plan -- <candidate-path>`
- `task agent:slice -- <api-route>` (when controller/API routes are involved)

Apply the [modularity review prompt](../../prompts/modularity-review.md) to
separate **High-Impact Swarm Choke Points (`YES`)**, **Scope-Gated Candidates
(`CONDITIONAL`)**, and **Low-Churn Leaf Traps (`NO / DEFER`)**.

## 2. Decompose Safely for Parallel Agent Teams

When an authorized task extracts responsibilities from an overloaded file:

1. **Preserve Behavioral & Contract Seams First:**
   - Keep external OpenAPI paths, wire shapes, and error codes unchanged unless
     a contract change is explicitly in scope (see [openapi-expert](../openapi-expert/SKILL.md)).
   - Run focused baseline tests (`task test:api -- --filter ...` or
     `task test:unit -- <test-file>`) before structural extraction.
2. **Choose Real Ownership Boundaries Over Cosmetic Splits:**
   - **Backend DI & Persistence:** Prefer domain `IServiceCollection` extension
     methods over growing `Program.cs`, and `IEntityTypeConfiguration<T>` files
     over growing `RecipeDbContext.OnModelCreating` (see [dotnet-dev](../dotnet-dev/SKILL.md)
     and [database](../database/SKILL.md)).
   - **Backend Services & Processors:** Extract cohesive vertical services or
     single-purpose `IWorkflowProcessor` implementations with honest required
     constructors (<=5–6 dependencies; no `= null` service workarounds) instead
     of adding more `partial class` files to a shared constructor.
   - **Frontend Components, Hooks & Overlays:** Split cross-feature overlay
     switchboards and multi-journey modals by capability slice, and extract
     cohesive state-machine hooks out of route `page.tsx` files (see
     [nextjs-dev](../nextjs-dev/SKILL.md)).
   - **Tests & Mocks:** Split >1,500-LOC catch-all `*.test.*` files along the
     same domain/route seams as the production or mock modules they verify so
     parallel teams stop colliding at EOF.
3. **Keep Harness Impact Maps Synchronized:**
   - When splitting C# controllers (e.g., `[Route("api/recipes")]` sub-controllers)
     or isolating PWA feature directories, inspect `scripts/agent/test_ops.py`
     and `scripts/ci/select-e2e.cjs` so extracted files preserve or narrow E2E
     impact selection rather than falling back to `unknown` / `all`.
   - Run `task check:contracts` when controller files move or split so static
     route discovery (`api_tools.py` / `route_map.py`) confirms zero drift.

## 3. Verify Within Scope

Follow [execution harness](../../core/execution-harness.md):

1. Inspect `git status --short` and review diffs for scope discipline.
2. Run `task prepare -- <complete-task-paths>` when application/contract files
   need formatting.
3. Run `task verify -- <complete-task-paths>` and reconcile the recorded result
   in `.task/agent-finish/runs/<id>.json`.
4. Optionally self-check the diff with `.agents/prompts/code-review.md` and
   `.agents/prompts/slop-review.md`.
