# Documentation & Specification Layout

The repository separates specifications, contracts, and documentation by role:

- [`openspec/specs/`](../openspec/specs) — authoritative behavioral specifications (and [`openspec/changes/`](../openspec/changes) for active/archived changes).
- [`specs/openapi.yaml`](../specs/openapi.yaml) — authoritative OpenAPI HTTP contract.
- `docs/` — human and agent guides, visual design system, generated maps, and historical design archives:
  - [`user-guide.md`](user-guide.md) — family user guide.
  - [`install/`](install/quick-start.md) — home-server installation, Cloudflare Tunnel, Gemini API key, timezones, updates, and troubleshooting.
  - [`operations/`](operations/exact-recovery.md) — operator runbooks (exact recovery, recovery exports, search rollout, Gemini economy and batch, demo preparation, Docker Hub publication).
  - [`architecture.md`](architecture.md), [`feature-flags.md`](feature-flags.md), [`dependency-versions.md`](dependency-versions.md) — system architecture, feature-flag lifecycle, and dependency compatibility.
  - [`generated/`](generated/feature-map.md) — generated [`feature-map.md`](generated/feature-map.md) and [`route-map.md`](generated/route-map.md) cross-references.
  - [`design/`](design/visual-language-reference.md) — North Star creative direction, designer identity, visual language reference, SVG boards, and design suites.
  - [`design/plans/`](design/plans/retired-format-removal-plan.md) — active prioritized design & engineering work plans:
    - [`adaptive-ai-tiers-and-manual-cookbook-plan.md`](design/plans/adaptive-ai-tiers-and-manual-cookbook-plan.md) — adaptive AI tiers (`No AI` / `Limited Budget` / `Full AI`), AI-first non-regression, Zero-AI cookbook flows, and Family Guide updates.
    - [`retired-format-removal-plan.md`](design/plans/retired-format-removal-plan.md) — removal of the recipe format migration and remaining retired-format cleanup.
  - [`archive/`](archive/visual-language-session-history.md) — historical visual-language session history, archived SVG boards, early inspiration mockups (`archive/mockups/`), and completed implementation plans:
    - [`schema-org-recipe-v3-plan.md`](archive/schema-org-recipe-v3-plan.md) — completed end-to-end Schema.org Recipe v3 disk/Postgres/portability architecture, zero-trust step cues, 282-recipe upgrade, and dead-code purge plan.
    - [`schema-org-recipe-v3-experiment-results.md`](archive/schema-org-recipe-v3-experiment-results.md) — golden-corpus experiment results for Schema.org Recipe v3.
    - [`retire-legacy-canonical-compatibility-plan.md`](archive/retire-legacy-canonical-compatibility-plan.md) — completed retirement of legacy `canonical_*` DB migration and recovery snapshot fallback shims.
