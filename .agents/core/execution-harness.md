# Execution harness

Use [Taskfile.yml](../../Taskfile.yml) (plus included `tasks/*.yml` and `scripts/agent/taskfiles/*.yml`; run `task -l` to discover) as the command interface. Commands never grant authority to reset data, kill shared processes, stage files, or expand scope. A Git worktree alone does not isolate processes, ports, or databases.

## Preparation and verification

Before overlapping test or service runs, assign distinct task-owned ports, databases, and output records (e.g., `WFS_PWA_PORT` via `task agent:worktree -- create <slug>`). Never stop an unrelated server or use `task gate` when its `dev:kill`/`test:kill` `pkill` cleanup could hit another active session.

- **Preview impact**: `task verify:plan -- <paths>` prints JSON selection, `e2e_impact`, and excluded scope without running checks or writing evidence. Recompute after edits.
- **Focused red/green feedback**:
  - `task test:api:unit -- --filter <expr>` (pure C# unit tests directly without Docker/PostgreSQL; `task test:api` remains unchanged for `task verify`)
  - `task test:api -- --filter <expr>` (C# unit/integration; `PostgresTests` only when `WFS_TEST_POSTGRES_CONNECTION` is set)
  - `task test:database -- --filter <expr>` (PostgreSQL integration; omit `--filter` for full suite)
  - `task test:unit -- <file-rel-to-pwa>` (Vitest)
  - `task test:e2e -- <spec-rel-to-pwa>` (Playwright)
- **Prepare (`task prepare -- <paths>`)**: Required before `task verify` when application or contract files need formatting, Kiota client generation, or map refresh (`docs/generated/route-map.md`, `docs/generated/feature-map.md`). Requires explicit paths whenever Git changes exist; blocks on unknown paths or unexpected writes. Include newly generated paths in scope review and `task verify`.
- **Final verify (`task verify -- <complete-task-paths>`)**: Runs applicable checks for the selected path set, records immutable evidence in `.task/agent-finish/runs/<id>.json` (`record_path`), and fails closed on mid-run mutation of tested inputs. In a dirty worktree, pass the complete reviewed task path set (including new files and deletions). Later edits invalidate prior evidence.

| Change class    | Applicable checks                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documentation   | Changed links, Python syntax, diff whitespace (`spec:check` added for `openspec/` paths)                                                                                           |
| Harness         | Documentation checks and `task test:agent` (`spec:check` added for `openspec/` harness inputs)                                                                                     |
| PWA             | Documentation, `lint:pwa`, `format:check:pwa`, `typecheck`, `test:unit`, `agent:test:impact`, `agent:guards` (`review:contracts` added for `pwa/e2e/` or generated client changes) |
| API             | Documentation, `lint:api`, `test:api`, `agent:test:impact`, `agent:guards`                                                                                                         |
| Contract/schema | Union of PWA + API checks, `review:contracts`, and `database-behavior`                                                                                                             |
| Unknown         | Union of all classes; never silently reduce verification                                                                                                                           |

## Effects, blockers and supporting commands

- **Contracts & specs**: `task check:contracts` (static route/DTO/mock checks), `task gen:client:check`, `task spec:check -- <name> --type change|spec` (single item) or `task spec:check` (full repo).
- **Live & relational parity**: `task test:database` runs real PostgreSQL suites against a configured `WFS_TEST_POSTGRES_CONNECTION` or an owned temporary PostgreSQL container (plus Linux SDK container on macOS); `task test:smoke -- --isolated` starts an owned Compose stack on dynamic loopback ports and runs `task agent:drift:endpoints` (Development OpenAPI only; production `:9001` omits `/openapi/v1.json`). Unavailable prerequisites or skipped tests report `blocked`.
- **Production browser & push**: `task test:e2e:ci -- <spec> --workers=4 --retries=0`, `task check:push:pwa SUITES='tonight planning recipes household'`, and `task check:push -- --plan --base <ref>`. Before claiming a branch or task is ready to commit/push (when PWA or contract files changed), run `task check:push` (or `WFS_PWA_PORT=31xx WFS_ISOLATED_RUNNER=1 task check:push:pwa SUITES='...'` while uncommitted) against a fresh production build on an isolated port; never treat dev-mode `task test:e2e` against a shared `:3000` server or partial unit runs as push-readiness evidence.
- **Discovery, health & structural guards**: `task agent:doctor` (pre-flight port, API/DB health, and Kiota parity), `task agent:worktree -- audit` (read-only merged/`wip`/`scratch` worktree classification), `task agent:worktree -- prune` (auto-prune missing and merged safe worktrees; `create` also runs `git worktree prune`), `task agent:slice -- <route>`, `task agent:api`, `task agent:modularity`, `task agent:boundaries`, and `task agent:summary`.

| Structural Rule                                                                                                      | Mechanical Enforcer                                                                  |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| No controller `RecipeDbContext`; no new `= null` service ctors; PWA `_components` / `'use client'` / `e2e` isolation | `task agent:boundaries` ([boundary_guard.py](../../scripts/agent/boundary_guard.py)) |
| No new code comments or skipped tests; per-file caps only shrink                                                     | `task agent:boundaries` ([debt_guard.py](../../scripts/agent/debt_guard.py))         |
| OpenAPI ↔ C# DTO ↔ Kiota ↔ `mock-api` parity                                                                         | `task check:contracts` / `task verify` (`review:contracts`)                          |
| Design HTML tokens, `>= 12px` floor, `>= 48px` targets, Mermaid lint, banned copy                                    | `task design:check` / `task verify` (`design:check`)                                 |
| Generated `route-map.md` and `feature-map.md` sync                                                                   | `task agent:map -- --check` / `task agent:features -- --check` (`agent:guards`)      |
| E2E suite manifest (`e2e-suites.cjs`) & dead PWA exports                                                             | `task test:agent` & `task lint:pwa` (`knip`)                                         |

Inspect `record_path` (or `last-run.json`) and report `passed`, `failed`, `blocked`, `not-run`, and `not-applicable` separately. A passing static check never cancels a blocked live or database check.

## Scope review

After `task prepare` and before `task verify`, inspect `git status --short` and diffs (including new/deleted files and intra-file edits in dirty files). Confirm every changed file is needed for the requested outcome, remove unnecessary task-local edits without resetting unrelated work, and verify both behavioral acceptance and boundary/failure hygiene. Optional read-only self-checks: [.agents/prompts/code-review.md](../prompts/code-review.md) and [.agents/prompts/slop-review.md](../prompts/slop-review.md).
