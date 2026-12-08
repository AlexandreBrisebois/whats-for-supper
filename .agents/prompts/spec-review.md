---
name: spec-review
description: Opt-in read-only review of OpenSpec requirement/scenario fidelity, SVG design board & ontology alignment, and scope creep (Axis 1 alongside code/slop review).
---

# Spec & SVG Design Board Fidelity Review

Load [shared review context](review-context.md) first. Verify that the net diff
delivers the approved OpenSpec change and SVG design boards without drift or
unrequested scope creep. Judge the final net change against approved intent only;
do not mix defect or slop rankings into this axis.

## Audit checklist

1. **OpenSpec requirements & scenarios:** Compare changed code and tests against the
   selected `openspec/changes/<name>/` (or `openspec/specs/`) requirements and every
   `#### Scenario:` block. Flag missing, partial, or contradicted scenarios.
2. **SVG design board & ontology fidelity:** For UI, flow, or copy changes, compare
   against `docs/design/visual-language/designs/*-{suite,journeys}.svg` (all states,
   empty/loading/error/recovery paths, EN/FR copy) and [ontology.md](../core/ontology.md)
   `_Avoid_` terms (`"Already prepared"`, `ballot`, `event`/`gathering`, `cookbook` nav).
3. **Unrequested scope creep:** Flag behavior, endpoints, UI chrome, or unrelated
   cleanups added outside the approved task/proposal without authorization.

## Report (<= 400 words)

Start with **Signal: pass | fail | not assessed** (use `not assessed` if the target
OpenSpec/SVG artifact is missing or coverage is incomplete).

- List concise findings grouped under **Missing / Partial Scenarios**, **SVG & Copy
  Drift**, and **Scope Creep** (omit empty groups), anchored to `file:line` and the
  OpenSpec `#### Scenario:` or SVG panel ID.
- End with reviewed `BASE_SHA`/scope, coverage limits, and checks not run.
