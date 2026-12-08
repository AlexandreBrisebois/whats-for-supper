---
name: retro
description: Opt-in post-session harness retrospective to classify friction, harden mechanical/review/core layers in order, and prune sediment.
---

# Post-Session Harness Retrospective

Use after a non-trivial session or verification failure to convert observed friction
into durable, minimal harness improvements without bloating `.agents/` prose.

## 1. Collect concrete friction

List only observed friction from this session (wrong navigation guesses, repeated
failures, missed mechanical checks, or drift). Discard one-off environment glitches,
ephemeral cache/port sediment, and hypothetical improvements.

## 2. Route to the lowest effective layer

Place each surviving item in the first layer that can enforce or prevent it:

1. **Navigation / scripts (`scripts/agent/`, `docs/generated/`):** Add or tighten a
   discovery command, static drift check, or generated map before adding prose.
   **Build the Lever:** whenever an audit or edit spans `5+` repetitive sites, verify
   one canonical unit by hand first, then build/run a deterministic script or check
   for the remaining `N-1` rather than repeating manual LLM passes.
2. **Mechanical checks (`scripts/agent/boundary_guard.py`, `Taskfile.yml`, contract/lint
   tests):** Turn repeatable rules into deterministic checks.
3. **Review standards (`.agents/prompts/`):** Add a targeted check to `code-review.md`,
   `slop-review.md`, `spec-review.md`, or `modularity-review.md` when judgment is needed.
4. **Core pointers (`.agents/core/`, `.agents/skills/`):** Add a 1–2 line pointer only
   if no mechanical or review home fits.

## 3. Prune & report

- Delete or compact any stale, duplicated, or no-op instruction exposed by the session.
- Output a short table (`Friction | Layer | Proposed / Applied Change | Pruned`) and stop
  for user approval before editing harness files outside an authorized task.
