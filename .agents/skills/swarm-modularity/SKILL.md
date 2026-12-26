---
name: swarm-modularity
description: Coordinate parallel multi-agent execution across WFS seams using Phase 0 contract anchors, isolated worktrees/ports (task agent:worktree), and deterministic Phase 2 artifact regeneration. Do not load for single-agent feature edits.
---

# Parallel Multi-Agent Coordinator Runbook

Follow [AGENT.md](../../../AGENT.md) and [context loading](../../core/context-loading.md).
Only spawn parallel writers when authorized by the user or an accepted OpenSpec
change, keeping unrelated dirty work untouched.

## 1. Go / No-Go Fan-Out Gate (Plan Mode Mode A)

- Stay single-agent for `<= 3–4`-file or tightly coupled slices (`dotnet-dev`,
  `nextjs-dev`, and `openapi-expert` already own everyday modularity and ratchets).
- In Plan Mode before fanning out 2+ writers, run
  [modularity-review.md](../../prompts/modularity-review.md) **Mode A**
  (`task agent:modularity -- --paths <planned-files>` and
  `task verify:plan -- --workers <slug>:<paths>...`) to validate disjoint ownership,
  build a **Placement & Ownership Table**, and emit ready-to-dispatch Phase 1 worker
  briefs (exact owned files + slice test command).

## 2. Phase 0 — Single-Lead Anchor (Serialized)

Land shared partials in `specs/openapi/{paths,schemas}/<domain>.yaml`, run
`task gen:client`, and commit or checkpoint shared C# DTO/interface/schema stubs,
shared locale keys, HTML design/journey boards, and `scripts/ci/e2e-suites.cjs`
registrations before fanning out implementation workers. For wide refactors across
consumers, sequence `expand -> parallel migrate -> contract` (keep old & new seams
compatible during Phase 1, then remove the old seam in Phase 2). **Build the Lever:**
when a mechanical migration or check spans `5+` repetitive files, hand-verify one
canonical unit in Phase 0 and script the remaining `N-1` deterministically rather
than fanning out manual LLM edits.

## 3. Phase 1 — Choose Fast Disjoint vs. Isolated Fan-Out

- **Fast Disjoint Mode (`Workspace: "inherit"` subagents / `run_workflow` — preferred
  for API + PWA component/unit slices):** Workers edit strictly disjoint file lists,
  run _only_ slice-scoped tests (`task test:unit -- <file>`,
  `task test:api -- --filter <Class>`), and **never** run `git`, `task prepare`, or
  `task verify` (avoiding `Mutation during verification` and branch-merge overhead). The
  Lead runs one combined `task prepare` + `task verify` in Phase 2.
- **Isolated Mode (`task agent:worktree` or `Workspace: "share"` + `WFS_PWA_PORT` —
  required for concurrent Playwright E2E/servers or `/schedule` sessions):** Provision
  `task agent:worktree -- create <slug>` + `eval "$(task agent:worktree -- env)"`
  (`WFS_PWA_PORT=31xx`, `WFS_API_PORT=91xx`, `WFS_ISOLATED_RUNNER=1`; inspect via
  `list`), or pass explicit distinct `WFS_PWA_PORT=31xx WFS_ISOLATED_RUNNER=1` to
  `Workspace: "share"` subagents and integrate edits before closing/killing them.
- **Disjoint ownership template:** **API worker** (`api/src/RecipeApi/Services/<Domain>/`,
  DI/EF domain modules, API/DB tests); **PWA worker** (`pwa/src/components/<domain>/`,
  route hooks, Vitest); **Mock & E2E worker** (`pwa/e2e/mock-api/routes/<domain>.ts`,
  `pwa/src/testing/builders/<domain>.ts`, `<feature>.spec.ts` + `scripts/ci/e2e-suites.cjs`).
- **Phase 1 Worker Brief Template (mandatory fields):**
  1. `Goal`: selected OpenSpec task / slice outcome.
  2. `Owned Files`: exact writable file list (disjoint from all other active workers).
  3. `Forbidden Commands`: never run `git`, `task prepare`, `task verify`, or `task gate` in Fast Disjoint Mode.
  4. `Done Predicate + Slice Command`: exact command (`task test:unit -- <file>` / `task test:api -- --filter <Class>`) and expected observable output.

## 4. Phase 2 — Single-Lane Integration, Regen & Review

- Integrate one branch/patch at a time. Never let an LLM hand-merge conflict markers in
  stitched or generated files (`specs/openapi.yaml`, `pwa/src/lib/api/generated/**`,
  `docs/generated/route-map.md`, `docs/generated/feature-map.md`): reset those paths to
  base and rerun `task openapi:bundle`, `task gen:client`, `task agent:map`, and
  `task agent:features`.
- Run `task agent:boundaries` and one combined `task prepare` + `task verify`
  ([execution harness](../../core/execution-harness.md)), clean up finished worktrees
  (`task agent:worktree -- remove <slug>` or `task agent:worktree -- prune`), and optionally run independent-context
  reviews (`code-review.md` + `slop-review.md`, or `review-panelists.md`) in parallel
  via `run_workflow`.
