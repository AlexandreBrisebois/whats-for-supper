# Mission

## 1. Purpose

Deliver the "What's For Supper" (WFS) project.

## 2. Product Intent

Turn _"What's for supper?"_ from a dreaded daily question into a collaborative household activity (**Swipe, Match, Cook!**) where everyone—kids included—helps choose the week's meals around recipes they love and a shared grocery list, leaving the household with one clear feeling: _"That’s one less thing weighing on me. We chose this together, it feels like us, and I’m looking forward to supper."_ Deliver this as a reliable, high-performance Progressive Web App (PWA) using a contract-first, test-driven approach.

## 3. Engineering posture

Build reliable, maintainable capabilities without zombie code or speculative abstractions. Shared correctness rules live in [contract/testing](contract-testing.md), and change boundaries live in [context loading](context-loading.md).

- **Compare concrete shapes first (`Design-It-Twice`)**: When introducing or reshaping a cross-module boundary (OpenAPI schema, C# service interface, or Zustand store), sketch two concrete type/signature shapes before writing logic—optionally via parallel fresh-context `research` subagents—and pick the one with a single state owner and minimum caller knowledge. Prefer subtraction over extra coordination.
- **Single authoritative owner**: Inspect affected code for an existing owner before adding behavior. Keep each business rule in one place; extract a cohesive module only when callers share the same responsibility and reason to change.
- **Explicit boundaries & types**: Keep calculations separate from I/O and mutation where useful, and inject time, external providers, persistence, and event publication explicitly. Distinguish domain values, generated DTOs, and storage entities with explicit boundary mappings.
- **Idempotency & safe transitions**: Make operation identity, idempotency, commit boundaries, and unknown-outcome reconciliation explicit for retriable or state-changing operations.

## 4. Core Design & UX Patterns

- **Trust First & Design-First**: Prioritize understandable tasks, honest outcomes, and accessibility. Support them with warm Shared Table design, a contemporary family cookbook aesthetic, and established tokens guided by the [North Star](../../docs/design/creative-direction-north-star.md) and [designer skill](../skills/designer/SKILL.md) (build Markdown + Mermaid journeys and self-contained HTML boards first for new app surfaces, then work back from the journeys and boards against current code to write the OpenSpec).
- **Background work**: Keep primary interactions responsive while async work runs; persisted workflow lifecycle and status behavior live in [background-processing](../../openspec/specs/background-processing/spec.md).
