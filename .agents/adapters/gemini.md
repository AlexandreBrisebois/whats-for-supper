# Gemini CLI / Antigravity mechanics

Use [AGENT.md](../../AGENT.md) as the shared protocol. `GEMINI.md` routes Gemini CLI
and Antigravity sessions; platform permissions take precedence. `rg` is not installed
in the sandboxed shell `PATH`; use `grep -rn` or `git grep` instead.

## Antigravity Orchestrator mechanics

- **Plan → Execute handoff:** In Plan Mode on multi-seam tasks, run read-only
  `task agent:modularity -- --paths <files>` and
  `task verify:plan -- --workers <slug>:<paths>...`
  ([modularity-review.md](../prompts/modularity-review.md) Mode A) and emit explicit
  **Phase 0 → Parallel Phase 1 worker briefs (exact owned files + slice test command)
  → Phase 2 single `task verify`** steps rather than a flat sequential list.
- **Read-only fan-out:** Use parallel `research` subagents for broad cross-seam
  exploration or `Design-It-Twice` boundary comparisons ([mission.md](../core/mission.md)),
  and `run_workflow` (`parallel(...)`) for independent-context two-axis reviews
  ([spec-review.md](../prompts/spec-review.md) + [code-review.md](../prompts/code-review.md) /
  [slop-review.md](../prompts/slop-review.md), or Ring 1 vs. Ring 2 of
  [review-panelists.md](../prompts/review-panelists.md)).
- **Parallel writer fan-out:** Load [swarm-modularity](../skills/swarm-modularity/SKILL.md)
  when dispatching 2+ concurrent writers—using its **Phase 1 Worker Brief Template**
  with either fast disjoint `Workspace: "inherit"` subagents or isolated
  `task agent:worktree` / `Workspace: "share"` + `WFS_PWA_PORT=31xx WFS_ISOLATED_RUNNER=1`
  for concurrent E2E/servers.
