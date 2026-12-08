# Skills Index

Load skills on demand only — never globally. A skill is loaded when the active adapter or feature spec names it, or when the trigger condition below clearly matches the active task.

| Skill                  | File                                                   | Load when…                                                                                                                                                                            | Do NOT load when…                                |
| :--------------------- | :----------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------- |
| `database`             | [database/SKILL.md](database/SKILL.md)                 | Adding or modifying PostgreSQL schema, compatibility SQL, EF mappings, queries, indexes, or persistence concurrency (even without DDL changes)                                         | Purely non-DB/in-memory logic                    |
| `dotnet-dev`           | [dotnet-dev/SKILL.md](dotnet-dev/SKILL.md)             | Implementing or fixing C# backend behavior                                                                                                                                            | Frontend-only or spec-only changes               |
| `nextjs-dev`           | [nextjs-dev/SKILL.md](nextjs-dev/SKILL.md)             | Implementing Next.js features/components to spec (feature E2E authoring reads `nextjs-qa/*.md` reference sub-files directly without loading `nextjs-qa/SKILL.md` diagnostic mode)     | Debugging existing failures or backend-only work |
| `nextjs-qa`            | [nextjs-qa/SKILL.md](nextjs-qa/SKILL.md)               | Diagnosing existing Next.js test failures, hydration/UI state bugs, or E2E flakiness                                                                                                  | New feature implementation                       |
| `openapi-expert`       | [openapi-expert/SKILL.md](openapi-expert/SKILL.md)     | Maintaining approved API contracts, generated clients, examples or stateful mocks                                                                                                     | No API seam work in scope                        |
| `workflow-author`      | [workflow-author/SKILL.md](workflow-author/SKILL.md)   | Creating a new YAML workflow wired into the WorkflowOrchestrator                                                                                                                      | Editing existing workflow logic only             |
| `designer`             | [designer/SKILL.md](designer/SKILL.md)                 | Designing new app surfaces/journeys via SVG boards (`docs/design/visual-language/designs/`), working back from SVGs & journeys to OpenSpec against current code, or implementing/reviewing Shared Table / Family Cookbook UI, interactions, EN/FR copy, and accessibility ([visual identity](designer/visual-identity.md) & [surfaces/motion](designer/cookbook-surfaces-and-motion.md)) | Non-visual backend or infra work                 |
| `swarm-modularity`     | [swarm-modularity/SKILL.md](swarm-modularity/SKILL.md) | Coordinating 2+ parallel writer agents across isolated worktrees/ports (`task agent:worktree`, Phase 0 anchor → Phase 1 fan-out → Phase 2 deterministic regen)                      | Single-agent edits or read-only SRP checks (use builder skills or `modularity-review.md`) |

OpenSpec owns specification planning, review, artifact formats and task application.
Repository skills provide technical guidance within the selected change; they do
not introduce a separate specification writer or task-executor workflow.

Investigation and bounded delegation use [context loading](../core/context-loading.md#investigation).
API design guidance lives with [openapi-expert](openapi-expert/api-design-principles.md);
persistence operations live with [database](database/SKILL.md).

For explicitly requested skill authoring, use the host's skill-authoring guidance
when available. Repository skills live under `.agents/skills/`; update this registry
when their discovery names or triggers change. Preserve established discovery names
when they differ from folder names. Keep shared policy with its existing owner and
check frontmatter, reference links and applicable harness validation.
