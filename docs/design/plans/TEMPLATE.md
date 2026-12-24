# <Plan Title>

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes blocked tasks, dishonest state, or dead ends during real household moments.
- **`P1 Should-Have`:** Removes everyday coordination friction and partial-save ambiguity.
- **`P2 Nice-to-Have`:** Internal modularity and quiet polish.
- **`Hold / Defer`:** Intentionally deferred with rationale recorded below.

### How to Kick Off Any Slice

- **Bounded fix:** Point an agent at the slice's `Kickoff Prompt` (keeps `specs/` and `openspec/` untouched).
- **UX reshape:** Author/update Markdown + Mermaid `*-journeys.md` (and for major screen reshapes, a temporary self-contained `*-suite.html` prototype tagged `Planned / Unshipped`), verify with `task design:check`, then promote via `/openspec-propose`.
- **Contract change:** Run `/openspec-propose` + update `specs/openapi.yaml` + regenerate client before code edits.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `<ID>` `<Short Title>`

- **The Decision:** `<1-sentence trade-off>`
- **Propositions:**
  - **Option A — `<Name>`:** `<Description>`
  - **Option B — `<Name>`:** `<Description>`
  - **Option C — `<Name>`:** `<Description>`
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** `<Why Option A wins and why alternatives were pruned>`

---

## Prioritized Roadmap Summary

- [ ] **Slice 1A · P0 `<Name>` (`<IDs>`)** — `<1-line summary>`

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — `<Area>`

| ID         | Proposal     | Household Litmus (`busy-review`)        | Panelists Signal (`review-panelists`) | North Star Fit & Priority            |
| :--------- | :----------- | :-------------------------------------- | :------------------------------------ | :----------------------------------- |
| **`W1.1`** | `<Proposal>` | `<Pass/Caution + concrete consequence>` | `<Key Ring 1 & 2 signals>`            | **`P0 Must-Have`** _(`<Principle>`)_ |

---

## Ready-to-Execute Brief: Slice 1A — `<Title>`

> **Why this matters (Human context):** `<1–2 sentences on household payoff, Open Decision refs, and guardrails>`

### Scope

1. **`<ID>` · `<Item>`**
   - **Owner:** `<exact file path(s)>`
   - **Current:** `<observed behavior>`
   - **Target:** `<desired behavior>`

### Verification Commands for Slice 1A

```bash
task test:unit -- <slice-paths>
task typecheck
```

### Kickoff Prompt

```text
Execute Slice 1A (<IDs>) from docs/design/plans/<slug>-plan.md using TDD. <Lock decisions, OpenSpec/SVG gates, and exact verification commands.> When verified, mark this slice [x] in docs/design/plans/<slug>-plan.md and note the verification summary (or any follow-up).
```

---

## Design Artifact Coverage & Harness Backlog

- **Missing Boards / Journeys:** `<list>`
- **Stale Boards / Journeys (`task design:stale`):** `<list>`

---

## Deferred / Rethink & Already Executed

- **`<ID>` (`Hold / Rethink`):** `<reason>`
