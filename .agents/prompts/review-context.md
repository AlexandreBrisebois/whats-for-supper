# Shared review context

Load this file for [defect review](code-review.md), [slop review](slop-review.md),
or [spec review](spec-review.md). Follow [AGENT.md](../../AGENT.md) and its loading
rules. Opt-in reviews produce findings, not implementation authority.

## Establish the subject

State mode, exact `BASE_SHA` (or `HEAD_SHA` in commit mode), selected task/intent,
included paths, and exclusions. If ownership is ambiguous, inventory dirty changes
and report unresolved scope before rating; never attribute all dirty work to this task.

- **Working-tree mode (default before commit):** Resolve `BASE_SHA` once (`HEAD` if
  omitted). Inspect `git status --short`, `git diff --name-status <BASE_SHA> --`,
  `git diff <BASE_SHA> --`, and `git ls-files --others --exclude-standard` (read
  selected untracked files in full). Check `git diff --cached --name-status --` and
  `git diff --name-status --` for staged edits later undone on disk.
- **Commit mode:** Resolve `BASE_SHA` and `HEAD_SHA`. Inspect
  `git diff --name-status <BASE_SHA> <HEAD_SHA> --` and
  `git diff <BASE_SHA> <HEAD_SHA> --`; read non-checked-out dependencies via
  `git show <HEAD_SHA>:<path>`.

Read the full selected patch (add `-- <path>` if truncated) and trace unchanged
dependencies. Never stage, stash, reset, switch checkouts, or commit to build context.
Judge the final net change against active rules and approved OpenSpec/OpenAPI intent.
Existing problems are out of scope unless this change introduces or worsens them.

## Read-only boundary and evidence

Use read-only Git, source, and harness inspection (`task agent:modularity`,
`task agent:boundaries`, `task verify:plan`). Do not install dependencies, generate
outputs, edit files, or run builds, lint, tests, `task prepare`, `task verify`, or
`task review`. Leaf reviewers do not self-delegate or post externally; Orchestrator
leads may dispatch independent review axes in parallel.

Distinguish source evidence, recorded check results, and unconfirmed runtime behavior.
Report checks as not run; include reviewed identity/scope and coverage limits. An
incomplete review cannot produce an unqualified clean signal.
