# Context loading and scope

## Entry and conditional loading

Start with the current request, [AGENT.md](../../AGENT.md), this document, and only the active host's adapter. Reuse content already in context; links are navigation, not recursive reads.

| Load                                                                                                             | When                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selected specification, task, and immediate dependencies                                                         | Work on an OpenSpec change is selected                                                                                                                                             |
| [Mission](mission.md)                                                                                            | Product behavior, UX, or engineering posture is relevant                                                                                                                           |
| [Designer skill](../skills/designer/SKILL.md) & [North Star](../../docs/design/creative-direction-north-star.md) | Designing new app surfaces/journeys (SVG-first), translating SVG designs & journeys into OpenSpec against current code, or changing UI, interactions, EN/FR copy, or accessibility |
| [Contract/testing](contract-testing.md)                                                                          | Planning, implementing, or verifying contract, code, or test changes                                                                                                               |
| [Execution harness](execution-harness.md)                                                                        | Running commands or validating/completing implementation                                                                                                                           |
| [Ontology](ontology.md)                                                                                          | Product ubiquitous language or seam disambiguation is needed                                                                                                                       |
| [Feature map](../../docs/generated/feature-map.md)                                                               | Mapping user journeys to OpenSpec capabilities, entry seams, and E2E suites                                                                                                        |
| Relevant contract and directly affected source/tests                                                             | Needed to establish the selected change's behavior                                                                                                                                 |
| [Network topology](network-topology.md)                                                                          | Network, deployment, cookies, or SSE origin work; verify against current config                                                                                                    |
| `openspec/changes/archive/` or Git history                                                                       | A current question requires historical rationale                                                                                                                                   |
| A specific skill or prompt                                                                                       | Explicitly invoked or specialized procedure needed for the selected task                                                                                                           |

## Bound the work

Identify the outcome, authorized files/effects, acceptance checks, and stopping point before editing. Prefer the smallest sufficient change; do not fold adjacent cleanup into the task. Before editing, inspect `git status --short` and relevant diffs; preserve unrelated tracked, untracked, and intra-file edits. Before completion, review the actual diff using the [scope review](execution-harness.md#scope-review).

Resolve consequential unknowns about intent or scope before dependent work. For complex behavior, trace affected seams before editing.

## Decomposition and context hygiene

Keep dependent changes sequential. When delegation is authorized by the user or host, dispatch independent assignments with disjoint file ownership in parallel where benefit exceeds coordination cost; keep trivial or tightly coupled work direct. Only one writer owns a shared file at a time.

Scheduled (`/schedule`) or concurrent writer conversations running alongside another active session should provision an isolated worktree and port pair via `task agent:worktree -- create <slug>` to avoid `.git/index.lock` and verification-mutation collisions.

Reuse a worker for a related bounded assignment while its context and ownership remain valid; use fresh scoped context for unrelated work or independent review. Do not claim workers are running without evidence, restart active checks for status, or weaken verification to meet a time target.

## Investigation

Start at the reported component, route, or failing test. Trace `pwa/src/lib/api/` → `pwa/src/lib/api/generated/` → `specs/openapi.yaml` → controller → service → persistence (`api/src/RecipeApi/Data/RecipeDbContext.cs`, `api/database/`) or workflow (`api/src/RecipeApi/Workflows/`). `task agent:features`, `task agent:slice -- <route>`, and `task agent:api` support static discovery only.

**Pre-Hypothesis Red-Loop Gate:** Before theorizing or editing when a cause is uncertain, execute one fast, red-capable command reproducing the exact symptom (amplify intermittent flakes with `--repeat-each=20`; tag any temporary diagnostic probes `[DEBUG-<4hex>]`, which `task verify` blocks). Then vary one factor at a time (observation, hypothesis, predicted result). **2-Strike Premise Reset:** after 2 failed fixes sharing one premise, (1) revert unverified speculative edits from the prior attempt, (2) write the shared premise as one falsifiable sentence, and (3) run one isolated probe that distinguishes premise-true from premise-false before writing fix #3.

## Delegation handoff

Pass the selected OpenSpec change/task, authorized outcome, owned files, required context, done predicate + exact slice command, and stopping point directly in the handoff (for parallel Phase 1 briefs, use the template in [swarm-modularity](../skills/swarm-modularity/SKILL.md)). Resolve shared contracts before dependent implementation; the lead reconciles returned diffs and check evidence against approved intent before integrating.
