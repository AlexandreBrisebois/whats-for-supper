---
name: modularity-review
description: Opt-in read-only audit of Single Responsibility (SRP) violations, multi-agent contention bottlenecks, and harness blast-radius amplifiers.
---

# Multi-Agent Modularity & SRP Review

Follow [AGENT.md](../../AGENT.md) and its conditional loading rules. Load
[shared review context](review-context.md) when reviewing a branch or working-tree
diff, or run in **Area/Repository Mode** when auditing candidate modules for
bounded refactoring. Load [Swarm Clean Code criteria](../skills/swarm-modularity/references/swarm-clean-code.md)
for scoring heuristics and WFS seam patterns.

This review is strictly read-only: produce ranked findings and bounded
remediation proposals; do not edit files, stage changes, or authorize refactors.

## 1. Gather Quantitative Evidence First

Before loading full source files, run `task agent:modularity` (or pass
`-- --area <keyword>`, `-- --paths <file...>`, or `-- --include-tests`) and
`task agent:boundaries` to establish deterministic measurements excluding
generated SDKs, coverage output, lockfiles, migrations, fixtures, bundled
`specs/openapi.yaml`, and archives:

1. **Size & Partial-Class Aggregation:** Inspect file LOC and summed C#
   `partial class` clusters (`<Type>.*.cs`) so disguised god-classes are
   evaluated as a single coupling unit.
2. **Contention & Co-Change Breadth:** Inspect recent Git commit frequency and
   distinct co-changed peer counts to distinguish hot contention bottlenecks
   from quiet leaf files.
3. **Harness Blast Radius:** Check `task verify:plan -- <candidate-path>` (and
   `scripts/ci/select-e2e.cjs` / `scripts/agent/test_ops.py`) to see whether
   touching the file keeps verification narrow or triggers full-suite E2E,
   contract, or database union gates.

## 2. Evaluate Against Swarm Clean Code Criteria

Read targeted slices of top candidates to confirm real structural coupling:

- **Distinct Reasons to Change:** Count independent OpenSpec capabilities or
  domain actors forced to edit the same file (blocking parallel single-writer
  delegation).
- **Constructor & Prop Honesty:** Flag >6 injected services, `= null` optional
  service parameters added to evade test updates, inline `new Service(...)`
  fallbacks, direct `RecipeDbContext` queries inside controllers, or React
  components/hooks threading >15 props or state hooks across unrelated journeys.
- **Registration & Dispatch Choke Points:** Flag central hubs where unrelated
  parallel slices must append code (`Program.cs`, `RecipeDbContext.OnModelCreating`,
  cross-feature overlay routers, polymorphic `switch` processors).
- **Test & Mock Mirroring:** Flag >1,500-LOC append-only test suites where
  independent features collide at EOF instead of owning slice-scoped test files.
- **False-Positive Filter:** Do NOT recommend refactoring stable, low-churn leaf
  files (>500 LOC with <=3 recent commits and narrow fan-in) or subtle
  transactional/concurrency state machines unless an active OpenSpec change
  already targets their behavior.

## 3. Signal

- **Low:** Touched or audited files have clear single-capability ownership,
  honest interfaces, and narrow verification impact.
- **Medium:** Localized responsibility creep, optional-dependency workarounds,
  or test/overlay accretion creating avoidable multi-agent contention.
- **Large:** High-churn cross-domain choke points or disguised god-classes
  serializing parallel agent teams and amplifying full-suite verification gates.

## 4. Report

Start with **Signal: Low | Medium | Large** (or **Signal: not assessed** when
blocked by missing context).

Order findings from **Greatest Swarm Impact to Least Impactful**. For each:

1. **Target & Metrics:** Path(s), LOC (plus partial-class total where
   applicable), recent churn, co-changed peer count, and `verify:plan` blast
   radius.
2. **Tangled Responsibilities:** Concrete list of distinct capabilities, state
   machines, or seams sharing the file.
3. **Multi-Agent Failure Mode:** How the file hinders parallel agent teams
   (write-lock serialization, context/token bloat, mimicry drift, or E2E gate
   amplification).
4. **Bounded Remediation:** Smallest cohesive extraction (extension modules,
   `IEntityTypeConfiguration<T>`, vertical domain services, sub-overlays, or
   per-route test suites) preserving OpenAPI parity and updating impact
   selectors where needed.
5. **Codebase Impact & Verdict (`YES` | `CONDITIONAL` | `NO / DEFER`):**
   Expected parallel-velocity payoff vs. regression risk, and whether to
   schedule standalone, gate on the next feature touch, or defer.

Finish with reviewed scope/identity, coverage limits, and checks not run.
