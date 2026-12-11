# CI Trust & Velocity Plan

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).
>
> This is pipeline work, so the household lenses apply only indirectly: a release that was never validated can reach a family's server, and slow or noisy CI takes the maintainer's attention. This plan prioritizes candidate work. It does not authorize `specs/`, `openspec/` or contract changes.

**Status:** Proposed on 2026-12-10. Timings come from the last ~100 Actions runs. Savings are estimates until measured.

---

## Executive Decision Guide

- **`P0 Must-Have`:** CI or a release reports success for something it did not check.
- **`P1 Should-Have`:** Waiting and rework in the everyday push-to-release loop.
- **`P2 Nice-to-Have`:** Small hardening and quiet polish.
- **`Hold / Defer`:** Intentionally not doing yet, with the reason below.

### How to Kick Off Any Slice

- Every slice here is a **bounded fix**: use its `Kickoff Prompt`. None needs an SVG board, OpenSpec change or OpenAPI change.
- Workflow behavior is only proven by a real GitHub run. Local tests can pass while a slice is still unproven.

---

## Open Decisions (Options + Panel & North Star Recommendations)

Active lenses: Developer and Tester. The UX, mental-load and household personas are skipped (not affected).

### Decision 1 · `D1` What does a push to `main` validate?

- **The Decision:** Trade run time on `main` against certainty that its green check covers all the code.
- **Context:** Today a push is diffed against the previous push. A cancelled **or failed** run's changes are not rechecked if the next push touches other files.
- **Propositions:**
  - **Option A — Full validation:** Every `main` push runs everything.
  - **Option B — Diff from the last green run:** Select jobs from the last successful `main` commit.
  - **Option C — Stop cancelling on `main`:** Keep the previous-push diff.
- **Strong Recommendation — Option A:**
  - **Panel validation:** Smallest logic with no hidden state, and hosted minutes are free on this public repo. B is faster but adds an API lookup that can fail or pick the wrong run. C leaves the failed-run gap open.

### Decision 2 · `D2` Where is "CI must be green" enforced?

- **The Decision:** Block bad code from entering `main`, or only from being released.
- **Propositions:**
  - **Option A — Gate at tag time:** `task tag` refuses unless the exact commit has a successful push run.
  - **Option B — Ruleset:** Require a pull request and a "CI passed" check on `main`.
  - **Option C — Both.**
- **Strong Recommendation — Option A:**
  - **Panel validation:** It stops burned version numbers without changing how you push. B adds a pull request round trip to every change for a single maintainer. This narrows the earlier suggestion to turn on the ruleset; revisit if broken `main` still costs time after Wave 2.

### Decision 3 · `D3` How should releases get faster?

- **The Decision:** How much pipeline restructuring to buy for a shorter release.
- **Propositions:**
  - **Option A — Warm the build cache from `main`:** Release still builds, but from cache.
  - **Option B — Build and smoke images on `main`, promote on tag:** Release only publishes.
  - **Option C — Leave as is.**
- **Strong Recommendation — Option A, then measure:**
  - **Panel validation:** Small and reversible. B saves more but changes the guard that keeps image builds out of `ci.yml`, and does not cover beta tags from branches without more work.

### Decision 4 · `D4` Should E2E wait for lint, typecheck and unit tests?

- **The Decision:** Faster feedback against some wasted E2E runs.
- **Propositions:**
  - **Option A — Start E2E after build and contract checks.**
  - **Option B — Keep the current order.**
- **Strong Recommendation — Option A:**
  - **Panel validation:** The run still fails if `PWA — validate` fails. The wait costs about 2.5 minutes on every PWA run.

---

## Prioritized Roadmap Summary

- [x] **Slice 1A · P0 Honest change selection (`W1.1`)** — a green push run covers all unvalidated code.
  - Verified locally on 2026-12-10: new `scripts/ci/push-changes.test.cjs` failed first, then passed 4/4; the real `changes` shell step selected everything for a `main` push and for a branch push with an empty diff; `task test:agent` and `task verify` on the changed files passed. Live Actions behavior is unproven until a push.
- [x] **Slice 1B · P0 Release only green commits (`W1.2`)** — `task tag` checks CI before tagging.
  - Verified on 2026-12-10: new tests for missing, running, failed, successful and unreachable cases failed first, then passed without network calls; a read-only live query accepted the current `main` commit; `task test:agent` and `task verify` on the changed files passed. No tag was created, so the refusal has not been exercised through a real `task tag`.
- [x] **Slice 2A · P1 Shorter CI critical path (`W2.1`)** — stop jobs waiting on each other.
  - Verified locally on 2026-12-10: three new workflow-shape tests failed first, then passed; `task test:agent` and `task verify` on the changed files passed. The merged report still runs and can still fail the run; only the gate stopped waiting for it. Run time against the 18.5-minute baseline is not yet measured (needs a real run).
- [x] **Slice 2B · P1 Everything stays current (`W2.2`)** — wider Dependabot coverage, grouped updates, and a check that linked versions match.
  - Verified on 2026-12-10: new `test_linked_versions.py` failed first, then passed 8/8; `task test:agent` passed. `task verify` on the changed files **failed** only in `agent:test:impact`: 24 Cook Mode Playwright tests, run because `dependabot.yml` is unclassified and the checkout holds unrelated uncommitted Cook Mode work. Its other checks passed, including 433 PostgreSQL tests. Dependabot behavior is unproven until merge.
  - No `docker/compose/` entry: Dependabot only reads filenames containing `compose`, so those images are linked-version checked or listed as manual in `docs/dependency-versions.md`.
  - The CI Postgres service now uses the current `0.8.7-pg18-trixie` tag and digest (the old digest did not match it). A `Versions — linked copies agree` job runs the new test on every change.
  - `pre-commit` has nothing to update today (all hooks are local); confirm after merge that its run does not report an error.
- [x] **Slice 3A · P1 Warm release builds (`W3.1`)** — write the Docker cache from `main`.
  - Verified locally on 2026-12-10: new workflow-shape tests failed first, then passed; `task test:agent` and `task verify` on the changed files passed. The workflow has not run, so cache reuse, eviction against the 10 GB limit (usage was already 10.9 GB) and release build times are unmeasured.

Order: 1A before 1B, because the tag gate is only as good as the run it trusts. 2A and 1A both edit `validate.yml`, so run them one at a time.

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — Trust

| ID         | Proposal                    | Household Litmus (`busy-review`)                     | Panelists Signal (`review-panelists`)                      | North Star Fit & Priority |
| :--------- | :-------------------------- | :--------------------------------------------------- | :--------------------------------------------------------- | :------------------------ |
| **`W1.1`** | Honest change selection     | Caution: unchecked code can ship to a family server. | Developer: green must mean checked.                        | **`P0 Must-Have`**        |
| **`W1.2`** | Tag only green commits      | Caution: failed releases force rework.               | Tester: 5 of the last 13 release runs failed.              | **`P0 Must-Have`**        |

### Wave 2 — Feedback loop

| ID         | Proposal                 | Household Litmus (`busy-review`)           | Panelists Signal (`review-panelists`)                        | North Star Fit & Priority |
| :--------- | :----------------------- | :----------------------------------------- | :----------------------------------------------------------- | :------------------------ |
| **`W2.1`** | Shorter critical path    | Pass: less waiting, same checks.           | Developer: the latest Dependabot PR run took ~18.5 min.      | **`P1 Should-Have`**      |
| **`W2.2`** | Everything stays current  | Pass: fixes arrive regularly, in fewer pull requests. | Developer: base images and several tool versions have no automated updates. | **`P1 Should-Have`**      |

### Wave 3 — Release speed

| ID         | Proposal            | Household Litmus (`busy-review`)    | Panelists Signal (`review-panelists`)                          | North Star Fit & Priority |
| :--------- | :------------------ | :---------------------------------- | :------------------------------------------------------------- | :------------------------ |
| **`W3.1`** | Warm release builds | Pass: fixes reach households sooner. | Developer: ~8–9 min per architecture to build and smoke.       | **`P1 Should-Have`**      |

---

## Ready-to-Execute Brief: Slice 1A — Honest change selection

> **Why this matters (Human context):** A release can reuse a green run that tested nothing. On 2026-12-08 the run for `a9186061` was cancelled, `20285405` passed in 33 seconds with all code jobs skipped, and `v0.1.85-beta.4` reused it. Uses `D1` Option A.

### Scope

1. **`W1.1` · Change selection**
   - **Owner:** [`.github/workflows/validate.yml`](../../../.github/workflows/validate.yml) (`changes` job), a small testable helper under `scripts/ci/`, and its test.
   - **Current:** Push runs diff `github.event.before..HEAD`; a first branch push diffs only the last commit.
   - **Target:** `main` pushes run full validation. Other branch pushes diff from `git merge-base origin/main HEAD`. If no base can be found, or the diff is empty, run full validation. Pull request selection is unchanged.
   - **Guardrails:** Keep the `echo "docker=$(selected '…')"` line shape that `test_ci_candidates.py` parses.

### Verification Commands for Slice 1A

```bash
task test:agent
```

```bash
task verify -- .github/workflows/validate.yml scripts/ci
```

After pushing: push a code commit, then a docs-only commit on top, to a branch. The second run must still run the code jobs.

### Kickoff Prompt

```text
Execute Slice 1A (W1.1) from docs/design/plans/ci-velocity-plan.md using TDD. Locked decision D1-A: main pushes run full validation; other branch pushes diff from merge-base with origin/main; an unknown base or empty diff runs full validation; pull request selection is unchanged. Write the failing test for the base-selection helper first. Do not touch specs/, openspec/ or unrelated uncommitted work. Verify with `task test:agent` and `task verify -- <changed paths>`. When verified, mark this slice [x] in docs/design/plans/ci-velocity-plan.md and note the verification summary, stating that live Actions behavior is unproven until a push.
```

---

## Ready-to-Execute Brief: Slice 1B — Release only green commits

> **Why this matters (Human context):** Tags pushed before CI finishes waste version numbers and repeat validation (9 of the last 13 release runs revalidated). Uses `D2` Option A.

### Scope

1. **`W1.2` · Tag preflight**
   - **Owner:** [`scripts/agent/dockerhub_release.py`](../../../scripts/agent/dockerhub_release.py), [`scripts/agent/tests/test_dockerhub_release.py`](../../../scripts/agent/tests/test_dockerhub_release.py), [`docs/operations/dockerhub-publication.md`](../../operations/dockerhub-publication.md).
   - **Current:** `task tag` checks a clean tree, branch and `main` ancestry, not CI.
   - **Target:** Before the confirmation prompt, require a completed, successful `push` run of `ci.yml` for `HEAD` on the matching channel. Reuse the rules in `eligible()` from `scripts/ci/image-candidate.py`. Refuse with a plain message that says whether the run is missing, running or failed. If GitHub cannot be reached, refuse.
   - **Guardrails:** No override flag unless you ask for one. Never print or store a token.

### Verification Commands for Slice 1B

```bash
task test:agent
```

```bash
task verify -- scripts/agent/dockerhub_release.py scripts/agent/tests/test_dockerhub_release.py docs/operations/dockerhub-publication.md
```

### Kickoff Prompt

```text
Execute Slice 1B (W1.2) from docs/design/plans/ci-velocity-plan.md using TDD, after Slice 1A. Locked decision D2-A: `task tag` refuses unless HEAD has a successful push run of ci.yml for the matching channel, reusing eligible() from scripts/ci/image-candidate.py, and fails closed when GitHub is unreachable. Cover missing, running, failed and successful runs in tests that do not call the network. Do not create or push any tag. Update docs/operations/dockerhub-publication.md. Verify with `task test:agent` and `task verify -- <changed paths>`. When verified, mark this slice [x] in docs/design/plans/ci-velocity-plan.md and note the verification summary.
```

---

## Ready-to-Execute Brief: Slice 2A — Shorter CI critical path

> **Why this matters (Human context):** Less time between a change and knowing it is safe. Uses `D4` Option A. Target: the PWA path drops from ~18.5 minutes to about 10.

### Scope

1. **`W2.1` · Job ordering**
   - **Owner:** `.github/workflows/validate.yml`, [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml), `scripts/agent/tests/test_ci_candidates.py`.
   - **Current:** E2E waits for `PWA — validate`; CodeQL waits for all validation; the `PWA — build & E2E` gate waits for the merged report.
   - **Target:** E2E needs build and contract checks only. CodeQL runs alongside validation. The gate requires build and suites; the report still uploads but does not block.
   - **Guardrails:** Keep the check name `PWA — build & E2E`. A failed `PWA — validate` must still fail the run.

### Verification Commands for Slice 2A

```bash
task test:agent
```

```bash
task verify -- .github/workflows/validate.yml .github/workflows/ci.yml scripts/agent/tests/test_ci_candidates.py
```

After pushing: compare the run's wall time with the 18.5-minute baseline.

### Kickoff Prompt

```text
Execute Slice 2A (W2.1) from docs/design/plans/ci-velocity-plan.md using TDD. Locked decision D4-A: E2E no longer needs pwa-validate; CodeQL no longer needs validate; the "PWA — build & E2E" gate stops requiring the merged report but keeps its name. Add workflow-shape tests first. Keep the suite list unchanged. Verify with `task test:agent` and `task verify -- <changed paths>`. When verified, mark this slice [x] in docs/design/plans/ci-velocity-plan.md and record the measured run time once a real run exists.
```

---

## Ready-to-Execute Brief: Slice 2B — Everything stays current

> **Why this matters (Human context):** OpenSpec, GitHub Actions, project dependencies and Docker base images must all be updated regularly (maintainer requirement, 2026-12-10). The aim is wider coverage with less noise, not fewer updates.

### Scope

1. **`W2.2` · Update coverage**
   - **Owner:** [`.github/dependabot.yml`](../../../.github/dependabot.yml).
   - **Current:** Covers NuGet and npm (daily) and GitHub Actions (weekly). Dockerfiles, Compose files, `global.json`, `scripts/requirements.txt` and `.pre-commit-config.yaml` are not covered.
   - **Target:** Add entries for the `api`, `api/database` and `pwa` Dockerfiles, the Compose files under `docker/compose/` and `release-template/synology/`, the .NET SDK, pip and pre-commit. Keep today's cadence. Group minor and patch updates per ecosystem; majors stay separate.
2. **`W2.2` · Linked versions**
   - **Owner:** a new test under `scripts/agent/tests/`, and [`docs/dependency-versions.md`](../../dependency-versions.md).
   - **Current:** The same version is written in several places, some inside `run:` lines or a service image that Dependabot is not expected to update: Node (`.nvmrc`, `pwa/Dockerfile`), npm 11.21.1 (`package.json`, Dockerfile, setup action, setup task, `production-browser.cjs`), the .NET SDK (`global.json`, `api/Dockerfile`, setup action, `codeql.yml`), Task 3.54.0 and the CI Postgres digest. `global.json` pins an RC SDK while CI and containers use GA.
   - **Target:** The test fails when linked copies disagree, so a partial bump is visible in its pull request. The document lists what still needs a manual bump.
   - **Guardrails:** OpenSpec stays unpinned in setup and CI. Keep the ESLint major ignore. Postgres and pgvector major upgrades need a data migration plan, so they are not automatic. Grouping must not delay security updates.

### Verification Commands for Slice 2B

```bash
task test:agent
```

```bash
task verify -- .github/dependabot.yml scripts/agent/tests docs/dependency-versions.md
```

After merging: confirm each new Dependabot entry runs without errors in the repository's dependency graph view.

### Kickoff Prompt

```text
Execute Slice 2B (W2.2) from docs/design/plans/ci-velocity-plan.md. Everything must keep updating regularly: do not pin OpenSpec and do not slow any current schedule. Add Dependabot coverage for Dockerfiles, Compose files, the .NET SDK, pip and pre-commit, checking each ecosystem name and directory against current GitHub documentation. Group minor and patch updates per ecosystem; keep majors separate and the ESLint ignore; exclude automatic Postgres and pgvector majors. Write a failing-first test that detects mismatched linked versions (Node, npm, .NET SDK, Task, Postgres). Follow .agents/core/dependency-upgrades.md. Verify with `task test:agent` and `task verify -- <changed paths>`. When verified, mark this slice [x] in docs/design/plans/ci-velocity-plan.md and note the verification summary.
```

---

## Ready-to-Execute Brief: Slice 3A — Warm release builds

> **Why this matters (Human context):** Shorter time from tag to a fix a household can install. Uses `D3` Option A.

### Scope

1. **`W3.1` · Docker build cache**
   - **Owner:** a new `.github/workflows/cache-warm.yml`, with a workflow-shape test.
   - **Current:** Only tag runs write the Docker cache, and one tag cannot read another tag's cache, so releases likely build from scratch. Total cache is 10.9 GB, above GitHub's default 10 GB limit.
   - **Target:** On `main` pushes that touch image inputs, build `api`, `pwa` and `migration` for both architectures without pushing, using the same `type=gha` scopes as `container-candidate.yml`.
   - **Guardrails:** No registry login, secrets or image upload. Keep image builds out of `ci.yml`.

### Verification Commands for Slice 3A

```bash
task test:agent
```

After pushing: record build step times for the next two releases against the baseline (`api` ~211 s, `pwa` ~147 s per architecture). If cache eviction removes the gain, revert and reconsider `D3`.

### Kickoff Prompt

```text
Execute Slice 3A (W3.1) from docs/design/plans/ci-velocity-plan.md. Locked decision D3-A: add .github/workflows/cache-warm.yml that builds the three images for amd64 and arm64 on main without pushing, writing the same gha cache scopes as container-candidate.yml. No secrets, no registry login, no image artifacts, no change to ci.yml. Add a workflow-shape test first. Verify with `task test:agent` and `task verify -- <changed paths>`. When verified, mark this slice [x] in docs/design/plans/ci-velocity-plan.md and record release build times once measured.
```

---

## Design SVG Coverage & Harness Backlog

- **Missing Boards:** None. No user-visible surface changes.
- **Stale / Ratcheted Boards:** Not applicable to this plan.
- **Harness:** `test_workflow_security.py` and `test_ci_candidates.py` are the guards that Slices 2A and 3A extend.

---

## Deferred / Rethink & Already Executed

- **Promote images built on `main` (`Hold`):** Revisit if Slice 3A does not bring releases close to the target. Needs a `D3` change.
- **`main` ruleset with pull requests (`Hold`):** See `D2`.
- **Skip the duplicate push run on pull request branches (`Rethink`):** Beta releases reuse successful branch push runs, so removing them would force revalidation.
- **Split the `recipes` E2E suite (`Hold`):** Measure after Slice 2A.
- **Already executed:** E2E cleanup on 2026-12-08 (104 spec files to 59); changed-path suite selection; one PWA build shared across suites; releases publish the exact images that were smoke tested.
