---
name: nextjs-qa
description: Diagnose Next.js test failures, hydration/UI state bugs and E2E flakiness. Use for bounded QA and test maintenance, not new feature implementation.
---

# Next.js QA

Follow [contract/testing](../../core/contract-testing.md) and the selected scope.
Diagnose the observed failure before changing approved tests or application behavior.
A failed test does not by itself distinguish a product defect from stale expectations,
mock state, missing runtime/service or permissions. Reuse supplied authorization;
clarify only consequential unknowns, without a mandatory interview or file-count stop.

1. **Pre-flight doctor:** When anything looks off (stale server, port mismatch, or unexpected network failure), run `task agent:doctor` before re-running tests.
2. Read the failing test, output and affected DOM/network/state path. Reproduce first
   via the **Pre-Hypothesis Red-Loop Gate** (`task test:unit -- <test-file>`,
   `task test:e2e -- <spec>`, or `task test:e2e:ci -- <spec>` for production-build CI
   parity; amplify intermittent flakes with `--repeat-each=20`). `WFS_PWA_PORT`
   auto-resolves in isolated worktrees (or use `task test:e2e:reuse-server` locally);
   inspect automatic local `test-results/**/trace.zip` (`retain-on-failure`) on
   failures, tag temporary probes `[DEBUG-<4hex>]` (blocked at `task verify`), and do
   not retry a harness child already timed out/stopped.
3. Diagnose locator, data, hydration, contract and environment evidence. Use the
   [shared investigation guidance](../../core/context-loading.md#investigation)
   when the cause is uncertain or a correction fails (**2-Strike Premise Reset:** after
   2 failed fixes sharing one premise, revert unverified speculative edits, state the
   premise in one falsifiable sentence, and run one isolated probe before fix #3). Load
   only the relevant [locator](locators-and-stability.md), [hydration](debugging-hydration.md)
   or [mocking](mocking-strategy.md) reference. For SSE/event readiness races, use
   [SSE and async state](sse-and-async-state.md). Do not infer a race solely from CI failure.
4. Derive a regression from approved intent before implementing the smallest fix.
   Trace affected seams; a mismatch does not authorize rewriting the contract.
5. Prepare formatting/generation and finish through the shared
   [execution harness](../../core/execution-harness.md). Record actual results and
   blocked checks. A static audit never proves live service/database availability.

Use testid-first interactions (`page.getByTestId(...)`); retain semantic accessibility
assertions (`getByRole`, [visual-a11y-contract.ts](../../../pwa/e2e/visual-a11y-contract.ts)
for `aa` and `aaa`). Assert optimistic and reconciled store behavior separately.
Preserve shared schema-compliant builders and network boundary mocks; load
[mocking strategy](mocking-strategy.md) for modular `mock-api/routes/` handlers,
local-vs-CI API origins, and `/home` specifics. When migrating, adding, renaming, or
deleting `pwa/e2e/*.spec.ts` suites, update [e2e-suites.cjs](../../../scripts/ci/e2e-suites.cjs)
so `task test:agent` inventory validation passes. The PWA uses Playwright route mocks
rather than a separate mock server command.
