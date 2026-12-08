---
name: modularity-review
description: Pre-edit placement check for OpenSpec design/implementation (preventing accretion while building) and read-only audit of Single Responsibility (SRP) violations, multi-agent contention bottlenecks, and harness blast-radius amplifiers.
---

# Multi-Agent Modularity & SRP Review

Follow [AGENT.md](../../AGENT.md) and its conditional loading rules. Load
[shared review context](review-context.md) when reviewing a branch or working-tree
diff.

This prompt is strictly read-only: produce placement plans or ranked findings
without editing files, staging changes, or authorizing unrelated refactors.

## Choose Your Mode

- **Mode A — Pre-Edit / OpenSpec Design Placement Check (While Building):** Use when
  authoring OpenSpec `design.md` / `tasks.md` or starting a multi-file feature slice
  so new behavior lands in clean vertical seams instead of compounding hotspots.
- **Mode B — Diff / Area / Repository Contention Audit (Post-Hoc / Backlog):** Use when
  auditing an existing diff, feature area, or repository backlog for SRP violations
  and parallel-agent contention.

---

## Mode A — Pre-Edit / OpenSpec Design Placement Check

Before writing code, run deterministic checks on your planned touch targets:

- `task agent:modularity -- --paths <planned-files>`
- `task verify:plan -- <planned-files>`
- `task agent:boundaries`

Answer three concrete placement decisions:

1. **Hotspot Diversion & First-Principles Seams:** If a planned target already exceeds
   `~350–500 LOC`, has `>= 6` constructor dependencies / `> 12` props or hooks, flags
   `CRAP risk` (`>= 35` branches without a direct unit/integration test), or carries high
   co-change contention, do **not** bolt new boolean flags or modes onto the old design.
   Ask what seam you would have built if the requirement were native from day one,
   subtract dead complexity first, and divert new behavior into a focused vertical
   collaborator (`api/src/RecipeApi/Services/<Domain>/`, `pwa/src/components/<domain>/`,
   route `_components/` / `experience/` hook).
2. **Zero-Choke-Point Registration & Ratchets:**
   - .NET DI: register services in `api/src/RecipeApi/Infrastructure/DependencyInjection/*ServiceCollectionExtensions.cs`
     (shared by `Program.cs` and `TestHostServiceRegistration`); follow the ratcheted
     DI/controller boundaries in [execution-harness.md](../core/execution-harness.md).
   - EF mappings: add `IEntityTypeConfiguration<T>` classes in `api/src/RecipeApi/Data/Configurations/`.
   - PWA mocks & builders: edit `pwa/e2e/mock-api/routes/<domain>.ts` and
     `pwa/src/testing/builders/<domain>.ts` rather than bloating monolithic files.
   - Tests: write focused slice/aspect suites (`<Feature>.<Aspect>Tests.cs`,
     `*.<aspect>.test.tsx`, or domain `*.spec.ts`) instead of appending at EOF of
     catch-all suites.
3. **Parallel Task & Blast-Radius Isolation:** Partition OpenSpec `tasks.md` so
   concurrent writers own disjoint files and keep `task verify:plan` narrowed to the
   affected E2E/test suite instead of triggering full-repo union gates.

### Mode A Output: Placement & Ownership Table

| Capability / Slice | Planned Target File(s) | Choke Point / Hotspot Avoided | `verify:plan` Scope | Parallel-Safe? |
| :----------------- | :--------------------- | :---------------------------- | :------------------ | :------------- |

When 2+ disjoint slices are marked parallel-safe and justify multi-agent fan-out,
execute them using [swarm-modularity](../skills/swarm-modularity/SKILL.md) (Phase 0
anchor → Phase 1 isolated worktrees/ports → Phase 2 deterministic regen).

---

## Mode B — Diff / Area / Repository Contention Audit

### 1. Gather Quantitative Evidence First

Run `task agent:modularity` (or `-- --area <kw>`, `-- --paths <file...>`,
`-- --include-tests`), `task agent:boundaries`, and `task verify:plan -- <path>`
before loading full source files (excludes generated SDKs, coverage, lockfiles,
migrations, fixtures, bundled `specs/openapi.yaml`, and archives). Rank candidates
by `Swarm Friction = Context Cost (LOC + Partial Cluster) × Contention (Recent Churn + Co-Change Peers) × Structural Coupling × CRAP Change Risk (Branch Density × Missing Direct Unit/Integration Test) × Blast Radius`,
never raw LOC alone:

1. **Size & Partial-Class Aggregation:** Inspect file LOC and summed C#
   `partial class` clusters (`<Type>.*.cs`) so disguised god-classes are evaluated as
   one coupling unit.
2. **Contention & Co-Change Breadth:** Inspect recent Git commit frequency and
   distinct co-changed peer counts to separate hot bottlenecks from quiet leaf files.
3. **CRAP Change Risk (`branches` × `has_direct_test`):** Prioritize high-branching
   modules (`>= 35` decision points and `>= 12` branches/100 LOC) that lack a direct
   unit or integration test referencing the module (`CRAP risk` signal).
4. **Harness Blast Radius:** Check `task verify:plan -- <candidate-path>` to see
   whether touching the file stays narrow or triggers full-suite E2E, contract, or
   database union gates.

### 2. Evaluate Against Swarm Clean Code Criteria

- **Distinct Reasons to Change:** Count independent OpenSpec capabilities or
  domain actors forced to edit the same file.
- **Constructor & Prop Honesty:** Flag `>= 6` injected services, inline
  `new Service(...)` fallbacks, or React components/hooks threading `> 12` props/hooks,
  alongside the ratcheted boundaries in [execution-harness.md](../core/execution-harness.md).
- **Registration & Dispatch Choke Points:** Flag central hubs where unrelated
  parallel slices must append code (`Program.cs`, `RecipeDbContext.OnModelCreating`,
  cross-feature overlay routers, polymorphic `switch` processors).
- **Test & Mock Mirroring:** Flag `> 1,500`-LOC append-only test suites where
  independent features collide at EOF.
- **False-Positive Filter:** Do NOT recommend refactoring stable, low-churn leaf
  files (`> 500 LOC` with `<= 3` recent commits, narrow fan-in, and no `CRAP risk`
  untested-branching warning) or subtle transactional/concurrency state machines
  unless an active OpenSpec change already targets their behavior (for `CRAP risk`
  leaves touched by a change, pin behavior with a direct seam test before editing).

### 3. Signal & Report

Start with **Signal: Low | Medium | Large** (or **Signal: not assessed** when blocked).
Order findings from **Greatest Swarm Impact to Least Impactful** (`Target & Metrics`,
`Tangled Responsibilities`, `Multi-Agent Failure Mode`, `Bounded Remediation`,
`Codebase Impact & Verdict: YES | CONDITIONAL | NO / DEFER`), and finish with reviewed
scope/identity, coverage limits, and checks not run.
