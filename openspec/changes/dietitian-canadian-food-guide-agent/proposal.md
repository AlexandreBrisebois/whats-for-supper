# Proposal: Complete `dietitian.canadian-food-guide` Household Agent

## Why

The repository already ships a runnable hello-world harness for `dietitian.canadian-food-guide` (`openspec/specs/dietitian-agent/spec.md`) with configuration validation, private DuckDB bootstrap, `FamilyProfile` schema loading, and Streamable HTTP `/mcp` probing, plus the official CNF 2026 CSVs and 2019+ Canada's Food Guide reference documentation. It does not yet sync and enrich the household cookbook, curate balanced 10-recipe Discovery boost decks without leaking PII/PHI, schedule silent updates around active voting, expose an operator Management API without shelling into a container, track silent `cooked` impact, evaluate model versions against frozen historical snapshots, or ship multi-arch Synology/Traefik packaging.

**Household priority tier:** `P1 Should-Have`

**Plain household payoff** (grounded in `docs/design/creative-direction-north-star.md` — *Carry the work, preserve choice*): Families get a quiet, blame-free meal-planning partner that nudges 10 intrinsically balanced, culturally varied suppers to the top of Discovery—tailored to real open weeknights, multi-dish meals, and household dietary safety—without hiding recipes, adding nag badges, or requiring manual nutrition math.

## What Changes

- **CNF 2026 & Deterministic WFS `/mcp` Sync:** Materialize all 9 CNF 2026 CSVs into the private `cnf` schema inside `dietitian.duckdb`, incrementally mirror recipes (`wfs_recipes`, `wfs_recipe_supplies`), rolling `-12..+2` meal plans with normalized multi-dish rows (`wfs_meal_plan_dishes`), historical interest, active suggestions, and silent 4-stage outcome attribution (`matched -> planned_upcoming -> cooked` vs `planned_then_swapped` vs `expired_unselected`) with `recipe_backoff`.
- **Deterministic Bilingual Recipe Augmentation & MMR Variety Selection:** Add `œ->oe` normalized, taxonomy-unwrapped, group-gated CNF matching (`Measure_Type_Code = 6` + piece weights + unitless `>= 15 -> 1 g/mL`), EN/FR culinary and allergen extraction (stripping vinegar/spice before matching alcohol), pure DuckDB SQL `recipe_cfg_features` rollup (`GREATEST(cnf, card)` FOP corroboration, 50/25/25 `intrinsic_balance_score`), pre-scheduled non-cooking window context, whole-meal multi-dish rollups, `<= 3/10` soft operator steering nudges, and Multi-Axis MMR dispersion (`Cuisine x Meal Format x Protein Family`).
- **Zero-PII Gemini Curation, Strictly 10 Boosts & Evaluations:** Add a zero-PII `CompiledConstraints` compiler (`SqlSafetyFilter` stays local; only enums enter `AnonymousHouseholdRubric`), 2019+ CFG prompt, Strands `GeminiModel` (`DIETITIAN_GEMINI_MODEL_ID`, default `gemini-2.5-flash`) single-pass structured curator with automatic deterministic MMR fallback and 2 read-only `explain` `@tool`s, double-gated publishing emitting **strictly 10 `boost`s at ascending `priority 1..10` (`0` `hide`s, `0` `show`s)**, Shadow Mode default (`DIETITIAN_APPLY_LIVE=false`), upsert-before-prune `/mcp` publishing, `#11..#14` DuckDB reserve queue, and local `strands-agents-evals` benchmarking over Golden Fixtures plus zero-PII frozen round snapshots (`GET /evals/snapshots`).
- **Contract-First Unversioned Management API & `T4` Heartbeat Scheduler:** Add `agents/dietitian/canadian-food-guide/openapi.yaml` (OpenAPI 3.1.0, unversioned paths with no `/v1` prefix, isolated from `specs/openapi/manifest.yaml`), FastAPI server with Bearer `DIETITIAN_MGMT_TOKEN`, interactive `/docs`, `X-Forwarded-Prefix` support, and a shared `asyncio.Lock` coordinating a `3x/day` zero-token deterministic `T4` gatekeeper (`02:30, 13:30, 21:30` local time) featuring `VotingOpen` consensus freeze and 0-LLM reserve repairs.
- **Dual Security & Deployment Posture:** Add local macOS Strands Box 0.4.1 profile (`agents/dietitian/canadian-food-guide/box/profile.toml`, `box/policy.dw`, `9105 -> 9106` ingress) and hardened multi-arch (`linux/amd64`, `linux/arm64`) container packaging (`uid:10001`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`), Traefik routing at `/agents/dietitian/canadian-food-guide` (`priority: 50` + `StripPrefix`), opt-in `release-template/synology/compose.agents.yaml`, and CI multi-arch candidate/cache-warm/publish/install-ZIP wiring.
- **Post-Build Documentation:** Add `agents/dietitian/canadian-food-guide/docs/05-architecture-and-operations.md` and reconcile `docs/04-agent-application-playbook.md`, `docs/README.md`, and `docs/install/agent-install.md` to match the built system.

### Explicitly Deferred

- **No PWA nag UI or visible nutrition badges:** Suggestions remain silent `/mcp` boosts; attribution reads existing WFS meal-plan and `lastCookedDate` state.
- **No Strands Box runtime on Synology DSM / Linux x86_64:** Box is strictly for local macOS development; Synology runs hardened Docker containers.
- **No clinical medical advice or infant (`< 2 yr`) meal math:** Infant profiles trigger an out-of-scope flag and are excluded from adult plate calculations.
- **No root `specs/openapi/manifest.yaml` integration:** The Python agent contract lives exclusively in `agents/dietitian/canadian-food-guide/openapi.yaml` so C# DTO/Kiota drift checks remain unaffected.

## Capabilities

### New Capabilities

None — this change extends the existing `dietitian-agent` capability spec.

### Modified Capabilities

- `dietitian-agent`: Extend startup configuration and opt-in container packaging requirements, and add requirements for CNF 2026 & `/mcp` sync with 4-stage outcome attribution, deterministic bilingual recipe augmentation & MMR variety selection, zero-PII Gemini curation with strictly 10 `boost`s and frozen eval snapshots, `T4` heartbeat scheduling with `VotingOpen` freeze, contract-first unversioned Management HTTP API, and dual macOS Strands Box / multi-arch Synology Traefik packaging.

## Impact

- **Agent package:** `agents/dietitian/canadian-food-guide/` (`pyproject.toml`, `uv.lock`, `openapi.yaml`, `Dockerfile`, `.dockerignore`, `box/`, `src/canadian_food_guide/`, `tests/`, `docs/`).
- **Compose & Traefik (additive only):** `docker/compose/agents.yml`, `docker/compose/traefik_dynamic.yml`, `docker/.env.example`, `release-template/synology/compose.agents.yaml`, `release-template/synology/traefik.yml`, `release-template/synology/.env.example`, `release-template/synology/update.sh`.
- **CI & Release:** `scripts/ci/image-candidate.py`, `scripts/release/build-install-zip.sh`, `.github/workflows/container-candidate.yml`, `.github/workflows/cache-warm.yml`, `.github/workflows/publish-dockerhub.yml`, `scripts/agent/tests/test_ci_candidates.py`, `scripts/agent/tests/test_install_bundle.py`, `scripts/agent/tests/test_dockerhub_release.py`.
- **Install Docs:** `docs/install/agent-install.md`.
- **Unaffected systems:** WFS C# API, PostgreSQL schema, PWA UI, `specs/openapi.yaml`, and `specs/openapi/manifest.yaml` are unchanged.
