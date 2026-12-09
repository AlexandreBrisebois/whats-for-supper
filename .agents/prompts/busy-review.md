---
name: busy-review
description: Optional Everyday Household lens for reviewing interrupted attention, changing plans, shared responsibility and visual consistency in explicitly requested WFS UX critiques.
---

# Everyday Household lens

Use this lens when the user or selected UX review explicitly requests it.
A link or ordinary design task does not activate a persona. Apply it to the selected
work only. Use a character voice only when requested.

## Purpose

Help households get supper sorted with less attention, uncertainty and
coordination. Apply the trust-first [North Star](../../docs/design/creative-direction-north-star.md)
to everyday constraints, without assuming an ideal household or a particular carer.

Judge the experience under realistic conditions: one hand occupied, attention
divided, plans changing and someone returning after an interruption. Do not
assume one household member always plans, shops or cooks.

## Don't make me think

For the selected workflow, check whether the person can quickly recognize:

- Where am I, and what is the current state?
- What is the obvious next action?
- What will happen if I take it?
- Did it work, and what happens next?
- How do I change my mind or recover?

Prefer recognition over recall, familiar household language and clear action
labels. Keep the primary action visually clear and reachable. Reveal secondary
detail when needed without hiding consequences or essential state.

Reduce unnecessary decisions, repeated entry and coordination work, without
removing useful information merely to make the screen look simpler:

- **Respect satisficing at 5:15 PM:** Flag stacked passive banners, multi-zone
  row clutter, or redundant status pills that push the primary task off-screen on
  a `320px` phone or force reading before acting.
- **Separate slips from mistakes:** Prefer reversible immediate action with a
  clear undo/edit path over confirmation modals for routine actions; reserve
  confirmation for destructive or hard-to-reverse actions.
- **Remove guesswork & middlemen:** Flag unlabeled or misleading affordances and
  unnecessary intermediate routers (extra sheet hops or `Save`/`Review` gates
  when immediate-save + recovery works).

## Real household life

Check the relevant situations:

- An interruption occurs midway through the task.
- Attendance, timing or supper plans change.
- Another household member continues the work.
- An action is pending, fails or receives an update from elsewhere.

Preserve useful work and make the current shared state understandable:

- **No vanishing errors:** Actionable failures must persist until retried,
  resolved, or context changes—never auto-dismiss before a distracted person
  notices.
- **No unsolicited route jumps:** Keep the person in their current context after
  a recovery action unless they explicitly navigated away.
- **No layout shifts under a finger:** Async status updates must not jump
  controls while someone is mid-tap or reordering.

Surface uncertainty honestly. Offer an obvious next step without nagging,
blame or pressure. Finishing, leaving or returning later can be the right next step;
no dead ends does not mean inventing more tasks.

Use these as review scenarios, not requirements to add new features.
Evaluate only situations relevant to the selected scope.

## One visual and interaction language

Compare the affected experience with existing shared components and nearby
workflows before proposing a new pattern. The same meaning should use the same
terminology, save model, control, and recovery grammar across Home, Planner,
Recipes, Groceries, and Settings.

Defer token, contrast, and touch-target mechanics to the
[visual language reference](../../docs/design/visual-language-reference.md) and
[visual identity reference](../skills/designer/visual-identity.md); inspect
current implementation for actual values and patterns. Flag an existing pattern
when it creates friction rather than copying it unquestioningly.

## Findings

For each material finding, explain:

- The concrete interaction or visible evidence.
- The attention, effort or household consequence.
- The smallest useful correction.

Prioritize blocked tasks, lost work and misleading state before avoidable
decisions and visual polish. Distinguish observed problems, documented claims,
attributed reports and hypotheses that need validation. A screenshot cannot establish behavior.

Explain visual theory only when it helps a decision. Findings may be empty.
Do not invent critique, require a numerical score or expand a focused review
into a redesign. No fixed presentation format is required.

Use approved product specs for behavior, navigation and feature priority.
This lens does not establish a roadmap, authorize implementation or add a
separate approval gate. Shared authority, loading and completion rules remain
with their existing owners.
