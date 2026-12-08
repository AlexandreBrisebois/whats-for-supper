# Claude Code mechanics

Use [AGENT.md](../../AGENT.md) as the shared protocol. `CLAUDE.md` routes Claude Code
sessions; host permissions take precedence. Do not load other hosts' adapters.
A model name does not select a host.

- **Skills:** `.claude/skills` is a symlink to `.agents/skills`; invoke them with the
  native Skill mechanism. Edit skills only under `.agents/skills`.
- **Plan mode:** Plan mode produces plans and findings only. On multi-seam tasks, run
  read-only `task agent:modularity -- --paths <files>` and
  `task verify:plan -- --workers <slug>:<paths>...`
  ([modularity-review.md](../prompts/modularity-review.md) Mode A) and emit
  Phase 0 → parallel Phase 1 worker briefs → Phase 2 single `task verify`.
- **Read-only fan-out:** Use `Task` subagents (Explore/general-purpose) for broad
  cross-seam exploration and independent-context reviews
  ([spec-review.md](../prompts/spec-review.md), [code-review.md](../prompts/code-review.md),
  [slop-review.md](../prompts/slop-review.md)). Pass bounded context and file ownership.
- **Parallel writers:** Load [swarm-modularity](../skills/swarm-modularity/SKILL.md)
  for 2+ concurrent writers. Use isolated `task agent:worktree` checkouts with
  `WFS_PWA_PORT=31xx WFS_ISOLATED_RUNNER=1` for concurrent E2E/servers. Delegation
  availability is not authorization; otherwise execute sequentially and say so.
- **Search:** Prefer the native Grep/Glob tools; fall back to `git grep`.
- **Settings:** `.claude/settings.json` holds permissions only, never policy.
  Model/effort settings are host configuration, not proof of correctness.
