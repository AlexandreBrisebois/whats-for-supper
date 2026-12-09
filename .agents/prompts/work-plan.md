---
name: work-plan
description: Build a Dual-Audience Work Plan (human decision clarity + agent-ready slice briefs with copy-pasteable kickoff prompts) grounded in the North Star, Review Panelists, and Everyday Household lens.
---

# Dual-Audience Work Plan

Use this prompt when turning an audit, critique, or multi-wave backlog into a durable, actionable plan in `docs/design/plans/<slug>-plan.md` (using [TEMPLATE.md](../../docs/design/plans/TEMPLATE.md)).

## Authority & Grounding

- Ground UX and product trade-offs in the [North Star](../../docs/design/creative-direction-north-star.md), [Visual Language Reference](../../docs/design/visual-language-reference.md), [Everyday Household lens](busy-review.md), and [Review Panelists](review-panelists.md).
- Follow [AGENT.md](../../AGENT.md): a work plan organizes and prioritizes candidate work; it does **not** modify `specs/` or `openspec/` or authorize contract changes on its own.

## Required 6-Part Structure

1. **Executive Decision Guide**
   - Define priority tiers in plain household terms (`P0 Must-Have` = blocked tasks, dishonest state, or dead ends; `P1 Should-Have` = everyday friction & partial-save ambiguity; `P2 Nice-to-Have` = internal modularity & quiet polish; `Hold / Defer` = intentionally not doing yet).
   - State how to kick off each slice type (bounded fix vs. SVG-first + `/openspec-propose` vs. `specs/openapi.yaml` contract change).
2. **Open Decisions (Options + Panel & North Star Recommendations)**
   - For every item requiring a product/UX call, present **2–3 concrete propositions** (`Option A / B / C`) and a **Strong Recommendation** validated by `review-panelists` + `busy-review` + the North Star.
3. **Wave-by-Wave Evaluation Matrix**
   - Summarize each wave in a table (`ID`, `Proposal`, `Household Litmus`, `Panelists Signal`, `North Star Fit & Priority`).
4. **Prioritized Roadmap Checklist & Ready-to-Execute Slice Briefs**
   - Include a live `- [ ]` checklist at the top of the roadmap summary so progress is visible at a glance.
   - Group related items into bounded seams (`Slice 1A`, `1B`, ...). Each brief MUST include:
     - **Why this matters (Human context):** 1–2 sentences on household payoff, cross-references to any Open Decisions, and key guardrails.
     - **Scope:** Exact file owners, current vs. target behavior, and any SVG / OpenSpec / OpenAPI gates.
     - **Verification Commands:** Exact unit, API, contract, and `task design:check` / `task design:render` commands.
     - **`### Kickoff Prompt`:** A copy-pasteable `text` code fence locking the recommended decisions, TDD/SVG-first order, verification commands, and the closing instruction to mark the slice `[x]` in the plan file with its verification summary once verified.
5. **Design SVG Coverage & Harness Backlog**
   - List missing boards to author and stale/ratcheted boards (`task design:stale`, `task design:check -- --strict-caps`) tied to their slices.
6. **Deferred / Rethink & Already Executed**
   - Record settled deferrals and completed items so future sessions do not relitigate them.

## Storage, Promotion & Iteration

- **Store:** Save active plans in `docs/design/plans/<slug>-plan.md` and link from [docs/README.md](../../docs/README.md).
- **Promote:** When a slice requires behavioral or API contract changes, promote it into `openspec/changes/<slug>/` via `/openspec-propose` (after SVG boards pass `task design:check` and visual inspection).
- **Iterate:** After executing a slice, run [retro.md](retro.md) to tighten this prompt or the slice's kickoff template if any guardrail was missed.
- **Archive:** Move completed plans from `docs/design/plans/` to `docs/archive/`.
