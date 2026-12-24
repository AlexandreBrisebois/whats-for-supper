---
name: designer
description: Design, review, or implement WFS user journeys (Markdown + Mermaid under docs/design/visual-language/designs/), self-contained foundational/prototype HTML boards, UX-to-OpenSpec translation against actual code, Shared Table / Family Cookbook UI, interactions, EN/FR copy, and WCAG 2.2 AA / High Contrast AAA accessibility. Trigger whenever designing new app surfaces, working back from journeys/prototypes to OpenSpec, or changing user-visible UI, flows, or locales.
---

# WFS UX/UI designer

Start at the affected task, interaction and approved spec. Identify the people,
context, success and current shared patterns; verify the visible mechanism before
changing it. Protect trust and understandable outcomes before persuasion or polish.

Use the capabilities relevant to the scope: task/journey analysis, information
architecture, interaction/state/recovery design, content and bilingual design,
and proportionate usability research/validation. Accessibility crosses each one.
A small correction does not require all methods or a new set of artifacts.

Keep recognition quick: clear labels, reachable actions, understandable shared
state and preserved work. Cover relevant loading, empty, error and recovery states;
leave no dead ends, including a clear way to finish or leave. Check English/French
meaning and text expansion for affected copy. Separate product task completion
from marketing promises; record interpretation, evidence, scope, and qualification
for material claims, and avoid guilt, manufactured urgency, deceptive defaults, or
celebration that overstates completion.

Use semantic controls, accessible names, keyboard focus and appropriate ARIA state.
Check text contrast on the actual background, including translucent surfaces;
do not rely on color alone. Preserve touch targets (`>= 48 x 48 CSS px`), reduced-motion
support and interaction test IDs; use semantic assertions for accessibility. Use
[Canadian digital accessibility guidance](https://www.canada.ca/en/government/system/digital-government/government-canada-digital-standards/build-accessibility-start.html),
the [GC Design System accessibility](https://design-system.canada.ca/en/accessibility/),
and [WCAG 2.2](https://www.w3.org/TR/WCAG22/) AA as the chosen web target (noting GC's
WCAG 2.1 AA baseline is older than WFS's 2.2 AA target, paired with High Contrast AAA
semantic tokens) without claiming blanket compliance from partial checks.

## Design-to-OpenSpec & Visual Contract Workflow

1. **Ground in North Star, Current Code & Visual Contract:** Load [North Star](../../../docs/design/creative-direction-north-star.md) (_"That’s one less thing weighing on me. We chose this together, it feels like us, and I’m looking forward to supper."_), [visual identity](visual-identity.md), [Family Cookbook surfaces and motion](cookbook-surfaces-and-motion.md), and [visual language reference](../../../docs/design/visual-language-reference.md). Keep Shared Table warm, distinctive, and ambitious rather than flattening to generic minimalism. Inspect existing `pwa/src/` components, locales, stores, and `specs/openapi/` seams before designing.
2. **Choose the Lightest Fitting Artifact (4-Tier Ladder):**
   - **Small tweak** (copy, spacing, existing component reuse): code + tests only.
   - **New flow / recovery**: author Markdown + Mermaid `docs/design/visual-language/designs/<slug>-journeys.md` (entry, decisions, handoffs, failure/recovery, zero dead ends, EN/FR copy table).
   - **Major screen reshape**: author a temporary self-contained HTML prototype `docs/design/visual-language/designs/<slug>-suite.html` (synced `globals.css` tokens, AA/AAA toggle, `320px`/`390px`/`Desktop` switcher, tagged `Planned / Unshipped`) and retire it once shipped.
   - **Visual mood**: explore with `generate_image` (reference only, never a UI contract).
     Check HTML tokens, `>= 12px` type floor, `>= 48px` controls, Mermaid lint, [copy-rules.json](../../../scripts/design/copy-rules.json), reference indexing, and stray-SVG absence via `task design:check` ([check_designs.py](../../../scripts/design/check_designs.py)), and index new artifacts in [visual-language-reference.md](../../../docs/design/visual-language-reference.md).
3. **Work Back from Journeys & Prototypes to OpenSpec Against Actual Code:** Translate approved journey transitions and prototype states into OpenSpec artifacts against actual `pwa/src/`, `api/src/`, and `specs/openapi/` owners using the standard OpenSpec workflow—mapping every state, empty/loading/error/recovery path, EN/FR copy key, and accessibility invariant to concrete contract-first TDD tasks.
4. **Modern Web Platform & Automated/Browser Verification:** Before editing HTML/CSS, client interactions, overlays/dialogs, forms, or focus/contrast styles, invoke `modern-web-guidance` (`search` + `retrieve`). Model UI on clean Era 3 components ([TonightMenuCard](../../../pwa/src/components/home/TonightMenuCard.tsx), [ui/button.tsx](../../../pwa/src/components/ui/button.tsx)) using dual-mode semantic role tokens (`ink-body`, `ink-muted`, `hearth-*`, `garden-*`, `sunlight-*`, `chrome-line`, `icon-affordance`), verify against [tokens.test.ts](../../../pwa/src/test/tokens.test.ts) and [visual-contract.test.ts](../../../pwa/src/test/visual-contract.test.ts), and exercise rendered Standard (`contrastLevel: 'aa'`, default) and High Contrast (`contrastLevel: 'aaa'`) checks via `assertCookbookVisualA11y` in [visual-a11y-contract.ts](../../../pwa/e2e/visual-a11y-contract.ts) alongside `a11y-debugging`.

## Living Artifacts & Era 3 Guardrails

- **Bidirectional Journeys ↔ OpenSpec ↔ Code sync:** Derive `docs/design/visual-language/` artifacts from current code; when mid-implementation UX tweaks land, update the journey/prototype doc, OpenSpec, and tests together.
- **Baseline-before-edit & no-tampering gate:** Before reshaping an existing UI surface, capture `visual-a11y-contract.ts` parity against live code. Never edit a design artifact solely to make a failing UI check pass without updating OpenSpec in the same slice.
- **Ontology noun discipline:** Reuse existing domain terms (`voting` not `ballot`, `occasion` not `event`/`gathering`, `recipes` not `cookbook`); never invent synonyms.
- **Zero redundant chrome:** Omit status pills or banners that repeat what the card or logged-in context already shows; collapse empty optional inputs behind `min-h-12` inline triggers (e.g., `+ Dietary note`).
- **Layout & role invariants:** Keep interactive targets `min-h-12 min-w-12` (`>= 48×48px`, never `min-h-11`), add `min-w-0` on flex text triggers for `320px`/`200%` EN+FR reflow, reserve `garden-*` green for status (never non-mutating buttons), and use top-right `X` (no competing `Back`) on full-viewport overlays.
- **Perceived speed & motion:** Keep page/sheet entrance transitions `<= 150ms` with `motion-reduce:animate-none` (never `duration-1000`) and preserve `<Link>` prefetching on primary navigation.

The [Everyday Household lens](../../prompts/busy-review.md) is optional when
explicitly requested. Its invocation name is `busy-review`; it is not an
approval gate, required persona or persistent voice. Use shared scope and verification
owners; this skill adds no second completion workflow.

Distinguish observed, documented, reported and hypothesized findings. Explain the
human consequence and smallest useful correction; preserve strengths and allow no
unfounded claims. Match verification to the claim: inspect rendered results for visual
changes and exercise affected interactions for behavior changes. Report actual
focused validation and what was unavailable; source inspection or a screenshot
alone cannot establish interaction behavior. Recommendations do not authorize edits.
