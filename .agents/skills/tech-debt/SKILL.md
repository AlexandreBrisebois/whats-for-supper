---
name: tech-debt
description: Find, rank and clear technical debt that makes agents spend more tokens, time or retries to build and test WFS. Use when asked to hunt, audit or pay down debt, remove comments, skipped or flaky tests or dead code, speed up agent work or cut token cost. Not for reviewing a diff or for feature work.
---

# Technical debt: lower the cost of the next change

Follow [AGENT.md](../../../AGENT.md) and [context loading](../../core/context-loading.md).

Debt takes two forms: violations of the zero-tolerance rules below, and anything
else that raises what an agent pays to make a correct change: bytes read, bytes of
command output, seconds waiting for feedback, retries, or collisions with other
writers.

## Zero tolerance

These are debt whatever they cost. They are never deferred for a low score or
justified as deliberate.

| Rule                    | Meaning                                                                                                                             | Resolution                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| No unrequested comments | A code comment exists only when a human asked for it. None are written to help agents. Includes doc comments and commented-out code | Delete it. Carry any needed intent in names, types and tests                              |
| No skipped tests        | No `skip`, `fixme`, `todo`, `only`, `Skip =` or conditional skip, including environment-gated ones                                  | Run it in a gate that provides its prerequisites and fails without them, or delete it     |
| No flaky tests          | A test that both passes and fails on the same inputs is broken. Passing on retry is failing                                         | Fix the cause or delete the test. Never add retries, longer timeouts or sleeps to hide it |
| No dead code            | Nothing unreachable, unreferenced or read only by its own tests; no unused options, members, scripts, tasks or docs                 | Delete it, then delete whatever only it used. `knip` misses unread members and options    |

Generated output is out of scope; fix its generator. A suppression directive
(`eslint-disable`, `@ts-`, `#pragma warning disable`) is a comment too: fix what it
suppresses. When you delete a test, state which behavior is no longer covered.

`task agent:boundaries` blocks new comments and skipped tests
([debt_guard.py](../../../scripts/agent/debt_guard.py)); `knip` in `task lint:pwa`
blocks unused PWA code. Lower a file's cap in `scripts/agent/debt_caps.json` as you
clear it, and never raise one. Trailing comments outside Python, C# dead code and
flaky tests have no automatic check yet. Selecting a suite out where its database
is absent is not a skip; `task test:database` and CI run `PostgresTests`.

## Choose a mode

- **Hunt** (default): measure and rank. The only file it may write is the ledger,
  `docs/design/plans/tech-debt-plan.md`.
- **Clear:** pay down one selected ledger item. Requires the user to select it.

## Hunt

Measure before reading source. Record the command and the number for every finding.
Capture long output to a temporary file and read only counts and the lines needed.
Search with `git grep` and `git ls-files`, so worktree copies are never counted.
Use `[[:space:]]` in patterns; `\s` does not match whitespace in `git grep -E`.

A hunt must cost less than it saves. Give each row below one measurement pass, run
repeated or full suites only to confirm a named suspect, and stop once five other
findings are confirmed.

Count bytes and seconds as stand-ins, and call them that. Agent runs of the same
task vary widely, so never claim a token saving from one before-and-after run.
Fewer output bytes are a gain only if reruns and diagnosis do not rise.

| Cost               | How to measure                                                                                                                                        | Typical debt                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Startup context    | `wc -c` on everything [context loading](../../core/context-loading.md) pulls in for one backend and one PWA task                                      | Repeated rules, always-loaded detail; generated overviews that sessions rarely use                            |
| Source context     | `task agent:modularity -- --include-tests`, then [modularity review](../../prompts/modularity-review.md) Mode B                                       | Large files read often. Rank these above complexity alone; a split is not a saving until reads or rework fall |
| Output noise       | Byte count of a passing and a failing run of each focused `task` command                                                                              | Warnings, progress spam, full dumps where a failure summary would do                                          |
| Feedback time      | Duration of the focused command for a one-file change; `task verify:plan -- <path>` for hot files                                                     | A narrow edit that triggers broad suites, slow setup, fixed sleeps                                            |
| Retries            | Local session transcripts (count failed commands, reruns, repeat reads and re-edits by script), `.task/agent-finish/runs/`, repeat fixes in `git log` | Flakes, hidden prerequisites, errors that do not name the fix. Usually the largest cost: check first          |
| Untrusted evidence | `git grep` for skips, `eslint-disable`, `@ts-`, `#pragma warning disable`                                                                             | Tests that never run in any gate, suppressions that hide real findings                                        |
| Dead weight        | `knip` through `task lint:pwa`, unreferenced services, tasks and docs                                                                                 | Code, scripts and instructions that are read but do nothing                                                   |
| Harness drift      | Run each command and follow each link that `.agents/` names                                                                                           | Stale paths, host-specific steps in shared files, checks that cannot fail                                     |
| Toolchain lag      | `npm outdated`, `dotnet list package --outdated`, Actions and base image versions                                                                     | Deprecation warnings, advisories, pinned-to-silence versions                                                  |

For zero tolerance, report a count for each of the four rules, zero included, and
one ledger entry per rule and area. Find flaky tests with repeated runs
(`--repeat-each=20` for suspects) and by looking for retry passes; a single green
run proves nothing.

Confirm each candidate in source and try to disprove it: it may be deliberate
(for example, debug logging is the only production observability here). A number
without a confirmed cause is a lead, not a finding. Do not copy transcript contents
into the ledger; record counts only.

### Rank and record

Zero-tolerance violations are blocked from entering at once. Clear their backlog by
script, alongside the cost work rather than ahead of it. Score every other finding by **saving per change × how often it is hit ÷ effort**. Use
recent `git log` paths for frequency. Order by score, not by category.

Each ledger entry is short and self-contained, so an agent can take it without
re-investigating:

```markdown
### TD-<n>: <cost in one line>

- Evidence: `<command>` → <baseline number>; <file:line>
- Cause:
- Fix: <smallest change, subtraction first>
- Owned files:
- Done when: `<command>` → <target number>, and `<verification command>` passes
- Depends on / parallel-safe with:
- Risk:
```

Report the four counts, the top five other findings, what you did not measure, and stop.

## Clear

1. Run `git worktree list` and leave entries that another worktree owns. Re-run the
   entry's evidence command. If the number no longer holds, remove the
   entry and report that.
2. Pin behavior with a test at a public seam before restructuring untested code.
3. Change one entry at a time. Preserve behavior and contracts; `specs/` and
   `openspec/` change only when explicitly asked.
4. Delete what the change replaces. Introduce no zero-tolerance violation. For
   `5+` repetitive removals, verify one by hand, then script the rest.
5. Keep the stateful E2E mock and its rules, split by domain. Gate, correlate or
   bound debug logs instead of deleting them. Update dependencies instead of pinning.
6. Where the problem can recur, add a mechanical check before adding prose
   ([retro](../../prompts/retro.md) layer order).
7. Re-measure, run `task verify -- <paths>`, report before and after, and remove the
   entry from the ledger.

For several parallel-safe entries with authorized writers, use
[swarm-modularity](../swarm-modularity/SKILL.md).
