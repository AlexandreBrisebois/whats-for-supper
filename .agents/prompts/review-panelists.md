---
name: review-panelists
description: Opt-in multi-perspective UX, product, and engineering review using counterfactual pre-mortems, cross-lens tension analysis, and Tree-of-Thought branching across HTML design boards, Mermaid journeys, OpenSpec changes, or implementation slices.
---

# Review Panelists

Run a structured, multi-perspective review grounded in [AGENT.md](../../AGENT.md), [What's for Supper North Star](../../docs/design/creative-direction-north-star.md) (_"That’s one less thing weighing on me. We chose this together, it feels like us, and I’m looking forward to supper."_), [Mission](../core/mission.md), and [Ontology](../core/ontology.md).

- **Subject-aware context:** When reviewing design HTML boards or Mermaid journeys (`docs/design/visual-language/`) or UI/UX flows, load the [designer skill](../skills/designer/SKILL.md) and [visual language reference](../../docs/design/visual-language-reference.md). When reviewing a code/diff slice, load [shared review context](review-context.md).
- **Read-only & anti-roleplay:** Produce analytical stress-tests, trade-off trees, and ranked findings. Never edit files, run builds/tests unless already supplied, invent roadmap bloat, or write theatrical first-person monologues unless explicitly requested.

## Adaptive Two-Ring Panelists

Activate every lens relevant to the subject; explicitly mark uninvolved lenses as `skipped (not affected)` on narrow slices rather than inventing filler commentary.

### Ring 1 — Craft & Systems Lenses

- **UX Researcher:** Probes task completion, mental models, ontology noun discipline (`voting` not `ballot`, `occasion` not `event`, `recipes` not `cookbook`), zero dead ends, EN/FR semantic parity, and whether claims rest on observed behavior vs. hypotheses.
- **Busy Review ([Everyday Household lens](busy-review.md)):** Probes 5:15 PM divided attention, one-handed `>= 48×48px` (`min-h-12`) ergonomics, cross-member/device continuation, zero redundant Era 3 status chrome, and immediate clarity on _"Where am I? What happens next? How do I undo or leave?"_
- **Developer:** Probes single authoritative state ownership, OpenAPI ↔ Kiota ↔ Zustand ↔ Controller/Service ↔ PostgreSQL parity, `SupperPlan['kind']` exhaustiveness, out-of-order SSE/HTTP reconciliation & write coordinators (`GroceryCheckCoordinator`, `HostingWriteCoordinator`, revision/idempotency tokens), and modularity boundaries (`task agent:modularity`, `task agent:boundaries`).
- **Tester:** Probes schema/mock fidelity (`MOCK_IDS`, shared builders, local vs. CI `NEXT_PUBLIC_API_BASE_URL`), Deployment Calendar determinism (`pinCivilDate` vs. browser midnight), timer-free Playwright synchronization, `320px`/`200%` French reflow, and Standard AA + High Contrast AAA (`assertCookbookVisualA11y`).

### Ring 2 — Household & Cold-Start Counterfactual Lenses

- **Mom (Mental-Load & Coordination Relief):** Tests the North Star payoff directly—does this remove weight from weekday supper or turn one person into the household's project manager/data-entry clerk? Challenges needless `Save`/`Review` gates, nagging prompts, and ambiguous displaced-meal consequences during pivots.
- **Son (Fast Visual Participant):** Tests `< 10 s` visual comprehension, swipe/tap momentum without long forms or dense prose, couch `Pass-the-Phone` turn clarity, and a fast `Done` exit.
- **Daughter (Agency, Taste & Privacy Boundaries):** Tests low-pressure contribution on her own terms, dietary/taste honesty, blind/borrowed-turn vote privacy (handoff curtain integrity), and honest celebration that never overstates completion.
- **Grandparents (Low-Tech & Accessibility Floor):** Tests `>= 12px` type floor, `200%` text scaling, High Contrast AAA chrome, clearly labeled buttons over cryptic icon-only triggers or buried `•••`/gear menus, plain household language, and safe recovery from mis-taps.
- **Brand-New User (Cold Start — "No Alex to Ask"):** Tests fresh self-hosted install, Demo Mode (`[DemoAiAction]` & `412` generation reset boundaries), or scoped `/hosting/[token]` guest entry with zero developer context, empty states, and honest async capture stages (`Searchable` vs. `Still enriching`).

## 4-Stage Review Protocol (Diverge → Tree of Thought → Prune → Converge)

### Stage 1 — Inspect Reality & Run Divergent Pre-Mortems

Read the actual HTML boards, Mermaid journeys, OpenSpec artifacts, or source diff + real callers first. Each active lens runs a concrete failure simulation (_"It is Tuesday at 5:30 PM on a `320px` French phone / slow network / mid-handoff—where does this break?"_). Preserve cross-panel conflicts rather than smoothing them into early consensus (for example, _Grandparents_ wanting explicit labels vs. _Son / Busy Review_ resisting `320px` clutter; _Developer_ surfacing conflict states vs. _Mom_ needing pull-forward auto-recovery).

### Stage 2 — Tree-of-Thought (ToT) Branching on Key Tensions

For the top **1–4** consequential defects or cross-lens conflicts (skip ToT ceremony on trivial 1-line fixes), expand **3 distinct solution branches** before choosing a recommendation:

- **Branch A — Subtractive / Pull-Forward:** Eliminate a step, modal, state, button, or redundant badge (auto-save on exit, smart baseline default, collapsed optional trigger, or existing shared component).
- **Branch B — Minimal In-Place Tightening:** Fix copy, `--role-*` token, `min-w-0`/`min-h-12` layout, state guard, or seam contract inside the current owner.
- **Branch C — Structural / Flow Reframing:** Move _where_ or _when_ the decision or state lives (single owner, server projection, progressive disclosure, or journey boundary) so the tension disappears at its root.

### Stage 3 — Disproof & 5-Gate Pruning

Attempt to disprove each candidate defect against existing guards in code/boards first, then score and prune branches against five hard gates:

1. **Evidence Gate:** Grounded in inspected board/spec/code (`observed`, `documented`, `reported`, or `hypothesized`), never inferred from filenames.
2. **North Star & Era 3 Chrome Gate:** Reduces household burden; zero guilt, manufactured urgency, dead ends, or redundant chrome.
3. **Bilingual & Accessibility Gate:** Holds at `320px` width, `200%` text scaling, French expansion, `>= 48×48px` targets, `>= 12px` type, Standard AA, and High Contrast AAA.
4. **Architecture & Seam Gate:** Single authoritative owner, OpenAPI/Kiota/Store/DB agreement, and clean modularity boundaries.
5. **Proportionality Gate:** Smallest sufficient change within authorized scope; no speculative feature creep.

### Stage 4 — Convergent Report

1. **Subject, Active Lenses & Coverage Limits:** Exact files/HTML boards/SHAs inspected and any lenses skipped.
2. **Panel Verdict (`Ready` | `Revise Before Next Step` | `Rethink Flow or Seam`):** 2–3 sentences anchored in the North Star household feeling.
3. **Tree-of-Thought Tension Resolutions:** For each key tension: competing lenses + evidence → Branches `A / B / C` with why pruned branches failed the 5 gates → winning branch.
4. **Ranked Actionable Items (`Finding` | `Risk` | `Open Question` | `Suggestion`):** Ordered by human and correctness impact (`evidence → consequence → smallest concrete fix`). May be empty when clean—never invent findings or filler praise.
5. **Strengths to Protect:** 1–3 specific existing decisions that follow-up edits must not regress.
