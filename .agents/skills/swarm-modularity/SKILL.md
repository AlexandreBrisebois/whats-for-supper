---
name: swarm-modularity
description: Audit Single Responsibility (SRP) violations, enforce multi-agent architectural boundaries, isolate parallel worktrees/ports, and coordinate Two-Phase Swarm fan-out across WFS seams.
---

# Swarm Modularity, Boundaries & Parallel Orchestration

Follow [AGENT.md](../../../AGENT.md), [context loading](../../core/context-loading.md),
and [mission](../../core/mission.md). Load
[Swarm Clean Code reference](references/swarm-clean-code.md) for multi-agent
architecture patterns, candidate scoring formulas, and WFS seam decomposition rules.

Review and planning requests end in ranked findings and bounded remediation
plans; they do not authorize edits. Only decompose code or spawn parallel
writers when authorized by the user or an accepted OpenSpec task, keeping
unrelated dirty work untouched.

## 1. Two-Phase Swarm Topology ("Anchor → Parallel Fan-Out → Regen")

Never dispatch competing writers to shared contracts, DI registries, or bundled
outputs simultaneously. Partition multi-agent feature work into three phases:

1. **Phase 0 — Contract & Seam Anchor (Single Lead):**
   - Land shared domain partials under `specs/openapi/{paths,schemas}/<domain>.yaml`,
     regenerate the Kiota SDK (`task gen:client`), and commit interface/DTO/schema
     stubs before fanning out implementation workers.
2. **Phase 1 — Disjoint Parallel Fan-Out (Isolated Worktrees):**
   - Provision one isolated worktree and port pair per writer via
     `task agent:worktree -- create <worker-slug>` (assigns deterministic
     `WFS_PWA_PORT`, `WFS_API_PORT`, `WFS_ISOLATED_RUNNER=1`, and worktree-local
     `.task/handover.md` so workers never trigger cross-agent `Mutation during
     verification` or collide on port `3000` / `HANDOVER.md`).
   - Assign strictly disjoint write sets:
     - *Backend Worker:* `api/src/RecipeApi/Services/<Domain>/` + domain unit/DB tests.
     - *Frontend Worker:* `pwa/src/components/<domain>/`, route hooks, and slice Vitest files.
     - *Mock & E2E Worker:* `pwa/e2e/mock-api/routes/<domain>.ts`, domain test builders, and `<feature>.spec.ts`.
3. **Phase 2 — Serialized Rebase & Deterministic Artifact Regeneration:**
   - Integrate one worker branch at a time. Never ask an LLM to hand-merge
     conflict markers in stitched/generated files (`specs/openapi.yaml`,
     `pwa/src/lib/api/generated/**`, `docs/generated/route-map.md`,
     `docs/generated/feature-map.md`): reset those generated paths to base and
     rerun `task openapi:bundle`, `task gen:client`, `task agent:map`, and
     `task agent:features`, followed by `task verify`.

## 2. Identify Candidates & Enforce Mechanical Boundaries

Run deterministic harness checks before reading large files:

- Rank SRP & contention hotspots: `task agent:modularity` (supports
  `-- --area <kw>`, `-- --paths <file...>`, `-- --include-tests`, `-- --format json`)
- Check ratcheted architectural guardrails: `task agent:boundaries`
- Preview reverse-import E2E & check blast radius: `task verify:plan -- <path>`
  and `task agent:slice -- <api-route>`

Apply the [modularity review prompt](../../prompts/modularity-review.md) to
separate **High-Impact Swarm Choke Points (`YES`)**, **Scope-Gated Candidates
(`CONDITIONAL`)**, and **Low-Churn Leaf Traps (`NO / DEFER`)**.

## 3. Decompose Using Swarm-Ready Architecture Patterns

When an authorized task extracts responsibilities or adds a capability:

1. **Single-Source Feature Registration (No Dual-Root Drift):**
   - Share `IServiceCollection` domain extension modules (`Add<Domain>Services()`)
     between `Program.cs` and `TestWebApplicationFactory` so test overrides swap
     only outer ports (`DbContext`, `IChatClient`, `IClock`, storage)—never
     append `Service? dep = null` optional constructor hacks (see
     [dotnet-dev](../dotnet-dev/SKILL.md)).
   - Use `IEntityTypeConfiguration<T>` classes per domain rather than growing
     `RecipeDbContext.OnModelCreating` (see [database](../database/SKILL.md)).
2. **Domain Notifications Over Constructor Fan-Out:**
   - Keep vertical services focused on one capability (`<= 5–6` required
     dependencies) instead of disguising god-classes across `partial class` files.
   - Decouple cross-domain side effects (Grocery recompute, Historical Interest,
     Search Affinity, SSE projections) through explicit domain event/coordinator
     interfaces rather than injecting every downstream consumer into one service.
3. **Zero Controller `DbContext` & Zero Cross-Route Reach-Across:**
   - Controllers orchestrate HTTP/auth/DTO mapping and call domain services;
     never add new `RecipeDbContext` injections to `Controllers/` (`task agent:boundaries`
     enforces the ratcheted allowlist).
   - Frontend routes must not import another route's private `_components/`
     directory (`pwa/src/app/(app)/<other>/_components/`); promote shared UI to
     `pwa/src/components/<domain>/` with narrow props (see [nextjs-dev](../nextjs-dev/SKILL.md)).
4. **Domain-Scoped Builders, Split Tests & Narrow Impact Maps:**
   - Co-locate domain builders (`pwa/src/testing/builders/<domain>.ts`) and
     per-domain mock/component tests instead of appending to multi-thousand-line
     catch-all `*.test.*` files (see [openapi-expert](../openapi-expert/SKILL.md)).
   - Keep `scripts/ci/select-e2e.cjs` and `scripts/agent/test_ops.py` aligned so
     isolated feature edits run only impacted Playwright suites.

## 4. Verify Within Scope

Follow [execution harness](../../core/execution-harness.md):

1. Inspect `git status --short` and review diffs for scope discipline.
2. Run `task agent:boundaries` and `task prepare -- <complete-task-paths>` when
   application/contract files need formatting or generation.
3. Run `task verify -- <complete-task-paths>` (with `WFS_PWA_PORT` set when
   running inside an isolated swarm worktree) and inspect `.task/agent-finish/runs/<id>.json`.
4. Optionally self-check the diff with `.agents/prompts/code-review.md` and
   `.agents/prompts/slop-review.md`.
