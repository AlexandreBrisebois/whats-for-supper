---
name: park-issue
description: Read-only 30-second verification of a papercut or bug, filing a grounded GitHub issue with file:line evidence, and stopping without editing code.
---

# Park It — Capture Friction Without Derailing Active Work

Use this prompt when you notice a UX papercut, bug, or backlog idea while another plan or branch is in flight and want to capture it cleanly instead of opening a parallel fix thread.

## Rules

- **Strictly read-only:** Do NOT edit repository files, create branches/worktrees, run builds/tests, or propose inline code patches.
- **Keep it fast:** Spend ~30 seconds verifying the claim against current source so the issue is grounded, not a stale note.
- **Stop after filing:** Return the GitHub issue URL and stop. Only switch to Implement mode if the user explicitly asks in a follow-up turn.

## Procedure

1. **Verify against current code:** Locate the exact route, component, controller, or spec (`file:line`) behind the reported symptom. Confirm whether the issue is real or already fixed.
2. **Check for duplicates:** Run a quick `gh issue list --state open --search "<keywords>" --limit 10` when `gh` is available. If an open issue already covers it, report that URL (or add a concise comment if asked) instead of duplicating.
3. **File a crisp GitHub issue** (`gh issue create`) using this structure:
   - **Title:** Plain, observable symptom (e.g., `Cook Mode: status flyout repeats already-visible Cooked state`).
   - **Observed vs. Expected:** 1–2 sentences in household terms.
   - **Evidence:** Exact `file:line` path(s) and route/seam inspected.
   - **Repro / Context:** 2–4 short bullets (device/locale/state if relevant).
   - **Priority:** `P0` (blocked/dead end/dishonest state), `P1` (everyday friction), or `P2` (quiet polish).
4. **Report & stop:** Reply with the created issue link (or existing duplicate link) and a one-line summary. No next-step pitch.
