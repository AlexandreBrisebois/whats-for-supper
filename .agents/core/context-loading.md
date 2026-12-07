# Context loading and scope

## Entry and conditional loading

Start with the current request and [AGENT.md](../../AGENT.md), this document and
only the active host's adapter. Reuse content already supplied in the session;
do not re-read it merely because another document links to it.

| Load                                                    | When                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Selected specification, task and immediate dependencies | Work on a change is selected; use its workflow to locate artifacts and load only relevant capability behavior |
| [Mission](mission.md)                                   | Product behavior, UX or engineering posture is relevant                                                       |
| [Contract/testing](contract-testing.md)                 | Planning, implementing or verifying contract, code or test changes                                            |
| [Execution harness](execution-harness.md)               | Running commands or validating/completing implementation                                                      |
| [Ontology](ontology.md)                                 | Product ubiquitous language, domain seam disambiguation, or harness terms need clarification                  |
| [Feature map](../../docs/generated/feature-map.md)      | Mapping user-facing journeys or feature terms to OpenSpec capabilities, entry seams, and E2E suites           |
| Relevant contract and directly affected source/tests    | Needed to establish the selected change's behavior                                                            |
| [Network topology](network-topology.md)                 | Network, deployment, cookies or SSE origin work; verify against current configuration                         |
| [Home E2E reference](../../.kiro/steering/home-e2e.md)  | Home SSR/Playwright investigation only                                                                        |
| HANDOVER via `task agent:status`                        | Resuming work or resolving active-state ambiguity                                                             |
| `openspec/changes/archive/` or Git history              | A current question requires historical rationale                                                              |
| A specific skill or prompt                              | Explicitly invoked, or its specialized procedure is needed for the selected task                              |

Links are navigation, not recursive loading instructions. No skill is a mandatory
startup dependency. Load only the supporting files needed by an activated skill;
do not load the registry or follow skill cascades to orient yourself. Archives and
host memory are context under the shared trust boundary. Follow host requirements
for memory lookup; otherwise load them only when relevant. Memory supplies context,
not authority over current instructions or verified repository state.
Repository memory sources are retired; verified facts live with their owners.

For OpenSpec artifact discovery and workflow context, follow the selected installed
OpenSpec skill.

## Bound the work

Identify the outcome, authorized files/effects, acceptance checks and stopping
point before edits. Prefer the smallest sufficient change; preserve unrelated
tracked and untracked work. Follow [contract/testing](contract-testing.md) for
application behavior slices. Do not fold adjacent cleanup into the task. A selected
slice stays bounded even if later dependencies or unrelated failures are visible.

Before editing, inspect `git status --short` and the relevant staged, unstaged and
untracked differences. Preserve unrelated work, including existing edits inside a
selected file. Record a private before-image when overlapping edits need comparison.

Before completion, review the actual diff against the requested outcome using the
[scope review](execution-harness.md#scope-review). Git reports differences, not edit
ownership. Resolve ambiguous overlap before reverting or claiming preservation.

Resolve consequential unknowns about intent or scope before dependent work.
Existing authorization remains valid within its stated scope. Load targeted
source and immediate dependencies to resolve technical uncertainty; do not expand
to the entire repository. For complex behavior, trace the affected seams before
editing; a named tracing skill is not required for that investigation.

## Decomposition and context hygiene

For substantial work, identify the dependency chain and bounded assignments with
concrete outcomes. Keep dependent changes sequential. When delegation is authorized,
use independent assignments in parallel where their expected benefit exceeds
coordination cost; continue useful critical-path work while they run. Keep trivial,
tightly coupled or unresolved-dependent work direct. More agents are not a
completion criterion. Use bounded delegation with explicit inputs, expected output
and file ownership.
Tool availability alone does not authorize delegation. Follow host restrictions;
this conditional guidance is not an explicit request to spawn sub-agents.
Only one writer owns a shared file at a time; read-only reviewers may inspect it.
Host adapters describe available delegation mechanics, not a different scope policy.

Summarize findings and narrow context between steps. Check the current task/spec
first, targeted code next, then history only if still needed. A large context
window is not a reason to load unrelated material.

Reuse a worker for a related bounded assignment when its relevant context, evidence
and ownership remain valid. Prefer fresh scoped context for unrelated work, noisy
history or an independent review. Pass the [existing handoff fields](#delegation-handoff)
and required OpenSpec dependencies; do not copy unrelated conversation history or
replace mandatory context with a summary. Recheck actual worker and command state
before resuming or retrying uncertain work.

Consider elapsed time at meaningful boundaries and when work takes unexpectedly
long. Inspect actual progress, results, blockers and contention, then adapt the
remaining assignments or sequence and communicate material changes. Do not claim
workers are running without evidence, restart active checks for a status update,
or reduce required verification to meet a time estimate. Use the
[execution harness](execution-harness.md#preparation-and-verification) for concurrent
test-resource coordination.

## Investigation

For an unknown or complex path, start at the reported component, route or failing
test. Follow the API wrapper (`pwa/src/lib/api/`) and generated client
(`pwa/src/lib/api/generated/`) → approved OpenAPI operation (`specs/openapi.yaml`) →
controller → service → persistence (`api/src/RecipeApi/Data/RecipeDbContext.cs`,
`api/database/`) or workflow boundary (`api/src/RecipeApi/Workflows/`), loading only
affected source and immediate dependencies. [Feature map](../../docs/generated/feature-map.md)
(`task agent:features`), `task agent:slice -- <route>` and `task agent:api` support
static discovery; their output is not proof of live parity.

When a bug's cause is uncertain or an attempted correction fails, choose the
smallest repeatable experiment that distinguishes plausible causes. State the
observation, hypothesis and predicted result; vary one relevant factor at a time,
then compare the actual result before choosing the next correction. Source
inspection can help construct the experiment. Repeated failures call for revisiting
the shared premise or representation before layering another patch or rerunning the
same work. For an unfamiliar transformation or proposed reusable automation, work
through one small representative input and expected outcome by hand before scaling
the tooling; retain it as a test where useful. Keep evidence in existing task notes
or a concise update; no separate artifact or fixed hypothesis count is needed.

Record the ordered source paths, representation changes (DTO/entity/client/state),
contract agreement or mismatch, observed side effects and likely failure point.
Investigation in review/plan mode ends in findings; it does not authorize fixes.
For implementation, use the approved contract/testing sequence before changing logic.

## Delegation handoff

For independently useful assignments, pass the selected OpenSpec change/task,
authorized outcome, file ownership, required context, acceptance checks and stopping
point directly in the handoff. No separate packet artifact or template is required. Keep optional examples/advice
separate from mandatory constraints. Resolve shared contracts before dependent
implementation; do not dispatch competing writers to shared files. Read-only
reviews can run alongside the sole writer. Agent count or model brand does not
require escalation or prove correctness; use actual host capabilities.

The lead reconciles findings against approved intent, reviews returned diffs and
actual check evidence, and integrates only the selected scope. A delegated success
message is not a substitute for evidence; unresolved dependencies remain visible.
