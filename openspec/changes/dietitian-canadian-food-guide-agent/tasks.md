# Tasks

## 1. Phase 0 — Serialized Contract & Foundation Anchor

**Outcome and scenarios:** Lock dependencies, OpenAPI 3.1.0 contract, validated configuration, 17-table DuckDB schema/store, and shared Pydantic DTOs before parallel Phase 1 fan-out. Covers config validation and unversioned API contract foundation.
**Owners and boundaries:** Serialized Lead. Owned files: `openspec/changes/dietitian-canadian-food-guide-agent/proposal.md`, `openspec/changes/dietitian-canadian-food-guide-agent/specs/dietitian-agent/spec.md`, `openspec/changes/dietitian-canadian-food-guide-agent/design.md`, `openspec/changes/dietitian-canadian-food-guide-agent/tasks.md`, `agents/dietitian/canadian-food-guide/pyproject.toml`, `agents/dietitian/canadian-food-guide/uv.lock`, `agents/dietitian/canadian-food-guide/openapi.yaml`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/config.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/db/__init__.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/db/schema.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/db/store.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/store.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/__init__.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/schemas.py` (+ split `curation/api_schemas.py`, `curation/domain_schemas.py`, `curation/round_schemas.py`), `agents/dietitian/canadian-food-guide/src/canadian_food_guide/sync/__init__.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/__init__.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/ops/__init__.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/api/__init__.py`.
**Dependencies and prerequisites:** Approved blueprint and `openspec validate dietitian-canadian-food-guide-agent --strict`.
**Acceptance boundary:** Real `uv` dependency sync, real DuckDB DDL creation, and existing hello/profile tests passing.

- [x] 1.1 Update `pyproject.toml` with `strands-agents[gemini]`, `fastapi`, `uvicorn`, `pyyaml`, and `[dependency-groups] eval = ["strands-agents-evals"]`, then run `uv sync --all-groups` (installed `fastapi`, `google-genai`, `strands-agents-evals`, `pyyaml`).
- [x] 1.2 Author `agents/dietitian/canadian-food-guide/openapi.yaml` (OpenAPI 3.1.0, 15 unversioned paths, `BearerAuth` except `/healthz`, isolated from `specs/openapi/manifest.yaml`).
- [x] 1.3 Expand `config.py`, implement `db/schema.py` + `db/store.py` (with `store.py` re-export shim), and add `curation/schemas.py` (+ split `curation/api_schemas.py`) + empty package markers; verified via `.venv/bin/pytest && .venv/bin/ruff check .`.

## 2. Phase 1 (`w1_state_sync`) — CNF 2026 Loader, Typed MCP Sync & Attribution

**Outcome and scenarios:** Materialize 9 CNF 2026 CSVs into `cnf.*`, sync WFS `/mcp` incrementally (`-12..+2` weeks, normalized `wfs_meal_plan_dishes`), and reconcile 4-stage outcome attribution (`cooked`, `planned_then_swapped`, `expired_unselected`) with `recipe_backoff`.
**Owners and boundaries:** Worker `w1_state_sync`. Owned files: `agents/dietitian/canadian-food-guide/src/canadian_food_guide/db/cnf_loader.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/mcp_client.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/sync/wfs_sync.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/sync/recipe_ingest.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/sync/attribution.py`, `agents/dietitian/canadian-food-guide/tests/test_store_and_sync.py`, `agents/dietitian/canadian-food-guide/tests/test_attribution.py`.
**Dependencies and prerequisites:** Phase 0 complete.
**Acceptance boundary:** Real DuckDB and real 9 CNF 2026 CSVs with fake `/mcp` client preserving `batch_size=50` and tool contracts.

- [x] 2.1 Write failing tests in `tests/test_store_and_sync.py` and `tests/test_attribution.py` covering CNF load/skip, `50+5` batch sync, deletion cascade, multi-dish normalization, and `cooked` vs `planned_then_swapped` vs `expired_unselected` attribution.
- [x] 2.2 Implement `db/cnf_loader.py`, extend `mcp_client.py` (`auth_mode` + typed wrappers), and implement `sync/wfs_sync.py`, `sync/recipe_ingest.py`, and `sync/attribution.py`; verified via `.venv/bin/pytest` (26 slice tests passed).

## 3. Phase 1 (`w2_enrichment`) — Bilingual CNF Matching, Features, Window Context, Nudges & MMR

**Outcome and scenarios:** Implement `œ->oe` normalized, taxonomy-unwrapped, group-gated CNF matching, EN/FR culinary/allergen extraction, SQL `recipe_cfg_features` rollup, multi-dish rollups, non-cooking window context, `<= 3/10` soft nudges, and Multi-Axis MMR variety selection.
**Owners and boundaries:** Worker `w2_enrichment`. Owned files: `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/cnf_lexicon.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/cnf_matcher.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/culinary.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/features_sql.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/calendar_context.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/nudges.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/enrichment/selector.py`, `agents/dietitian/canadian-food-guide/tests/test_enrichment.py`, `agents/dietitian/canadian-food-guide/tests/test_calendar_and_nudges.py`.
**Dependencies and prerequisites:** Phase 0 complete.
**Acceptance boundary:** Real DuckDB SQL rollups and real CNF 2026 lookups for pin/regression tests.

- [x] 3.1 Write failing tests in `tests/test_enrichment.py` and `tests/test_calendar_and_nudges.py` covering `H1`–`H9` and `H11`–`H13` regressions (taxonomy pins, vinegar/spice strip before alcohol, EN/FR fried/katsu, `GREATEST(cnf, card)`, multi-dish rollups, non-cooking window shaping, `<= 3/10` nudge cap, and `210`-subset evaluation).
- [x] 3.2 Implement `cnf_lexicon.py`, `cnf_matcher.py`, `culinary.py`, `features_sql.py`, `calendar_context.py`, `nudges.py`, and `selector.py`; verified via `.venv/bin/pytest` against real CNF 2026 CSVs.

## 4. Phase 1 (`w3_curation_evals`) — Zero-PII Curation, Double-Gate Guardrails & Evals

**Outcome and scenarios:** Compile zero-PII constraints (`P1`), run single-pass Gemini structured curation with deterministic MMR fallback, double-gate strictly 10 `boost`s at `priority 1..10` (`P2`, `P3`), store `#11..#14` reserves, and run `strands-agents-evals` over Golden Fixtures and frozen snapshots.
**Owners and boundaries:** Worker `w3_curation_evals`. Owned files: `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/constraints.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/prompts.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/agent.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/explain.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/guardrails.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/round_store.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/golden_fixtures.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/curation/evals.py`, `agents/dietitian/canadian-food-guide/tests/test_constraints_and_guardrails.py`, `agents/dietitian/canadian-food-guide/tests/test_evals.py`.
**Dependencies and prerequisites:** Phase 0 complete.
**Acceptance boundary:** Real DuckDB double-gate verification with stubbed model and recording fake `/mcp` client; live Gemini remains opt-in.

- [x] 4.1 Write failing tests in `tests/test_constraints_and_guardrails.py` and `tests/test_evals.py` covering `SENTINELS` non-leakage, custom allergen blocking, mixed-household `pescatarian` `>= 5/10`, Shadow Mode, upsert-before-prune ordering, 429 fallback, canonical `dairy_lactose`/`wheat_gluten`/protein gates, and `strands_evals` `Experiment` scoring.
- [x] 4.2 Implement `constraints.py`, `prompts.py`, `agent.py`, `explain.py`, `guardrails.py`, `round_store.py`, `golden_fixtures.py`, and `evals.py`; verified via `.venv/bin/pytest`.

## 5. Phase 1 (`w4_api_ops`) — `T4` Scheduler, FastAPI Management API & Strands Box

**Outcome and scenarios:** Implement `T4` 4-state gatekeeper (`P4`), zero-write Family Preview, contract-first unversioned FastAPI API (`P6`) with Bearer auth and shared `asyncio.Lock`, and valid macOS Strands Box 0.4.1 profile (`9105 -> 9106`).
**Owners and boundaries:** Worker `w4_api_ops`. Owned files: `agents/dietitian/canadian-food-guide/src/canadian_food_guide/ops/scheduler.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/ops/reserve_repair.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/ops/preview.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/api/app.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/api/routes_ops.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/api/routes_rounds.py`, `agents/dietitian/canadian-food-guide/box/profile.toml`, `agents/dietitian/canadian-food-guide/box/policy.dw`, `agents/dietitian/canadian-food-guide/box/com.wfs.dietitian-cfg.plist.example`, `agents/dietitian/canadian-food-guide/tests/test_openapi_parity.py`, `agents/dietitian/canadian-food-guide/tests/test_management_api.py`, `agents/dietitian/canadian-food-guide/tests/test_scheduler_t4.py`.
**Dependencies and prerequisites:** Phase 0 complete.
**Acceptance boundary:** FastAPI `TestClient` against real DuckDB and `box profile show --full` (run from temp copy outside writable repo per Box 0.4.1 workspace guard).

- [x] 5.1 Write failing tests in `tests/test_openapi_parity.py`, `tests/test_management_api.py`, and `tests/test_scheduler_t4.py`.
- [x] 5.2 Implement `ops/scheduler.py`, `ops/reserve_repair.py`, `ops/preview.py`, `api/app.py`, `api/routes_ops.py`, `api/routes_rounds.py`, and `box/*`; verified via `.venv/bin/pytest` and `BOX_PROFILE_OK`.

## 6. Phase 1 (`w5_deploy_ci`) — Multi-Arch Docker, Traefik, Synology & CI

**Outcome and scenarios:** Harden multi-arch (`linux/amd64`, `linux/arm64`) image, add additive Traefik `/agents/dietitian/canadian-food-guide` routing (`priority: 50` + `StripPrefix`), add `release-template/synology/compose.agents.yaml`, and wire CI candidate/cache-warm/publish/ZIP workflows with `0` new `#` comments in `scripts/`.
**Owners and boundaries:** Worker `w5_deploy_ci`. Owned files: `agents/dietitian/canadian-food-guide/Dockerfile`, `agents/dietitian/canadian-food-guide/.dockerignore`, `docker/compose/agents.yml`, `docker/compose/traefik_dynamic.yml`, `docker/.env.example`, `release-template/synology/compose.agents.yaml`, `release-template/synology/traefik.yml`, `release-template/synology/.env.example`, `release-template/synology/update.sh`, `scripts/release/build-install-zip.sh`, `scripts/ci/image-candidate.py`, `.github/workflows/container-candidate.yml`, `.github/workflows/cache-warm.yml`, `.github/workflows/publish-dockerhub.yml`, `scripts/agent/tests/test_ci_candidates.py`, `scripts/agent/tests/test_install_bundle.py`, `scripts/agent/tests/test_dockerhub_release.py`.
**Dependencies and prerequisites:** Phase 0 complete; preserve all pre-existing staged edits in `traefik_dynamic.yml`, `traefik.yml`, and `test_synology_release_template.py`.
**Acceptance boundary:** Static workflow/bundle/Compose validation via repository `.venv/bin/python -B -m unittest`.

- [x] 6.1 Update `Dockerfile`, `.dockerignore`, `docker/compose/agents.yml`, `docker/compose/traefik_dynamic.yml`, `docker/.env.example`, `release-template/synology/compose.agents.yaml`, `release-template/synology/traefik.yml`, `release-template/synology/.env.example`, and `release-template/synology/update.sh`.
- [x] 6.2 Wire `scripts/release/build-install-zip.sh`, `scripts/ci/image-candidate.py`, `.github/workflows/container-candidate.yml` (+ FastAPI `load_openapi_spec` smoke check), `.github/workflows/cache-warm.yml`, `.github/workflows/publish-dockerhub.yml`, and tests (`0` new `#` comments in `scripts/`); verified `76 passed`.

## 7. Phase 2 — Integration, Modularity Audit, Documentation & Final Verification

**Owners and boundaries:** Serialized Lead. Owned files: `agents/dietitian/canadian-food-guide/src/canadian_food_guide/cli.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/cli_parser.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/ops/pipeline.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/agent.py`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/__init__.py`, `agents/dietitian/canadian-food-guide/tests/test_end_to_end_scenarios.py`, `agents/dietitian/canadian-food-guide/docs/05-architecture-and-operations.md`, `agents/dietitian/canadian-food-guide/docs/04-agent-application-playbook.md`, `agents/dietitian/canadian-food-guide/docs/README.md`, `docs/install/agent-install.md`.

- [x] 7.1 Wire `cli.py` (incl. `eval --model/--compare`), `ops/pipeline.py`, `agent.py` shim, `__init__.py`, and `tests/test_end_to_end_scenarios.py`; verified `80 passed`, `ruff` clean, and `BOX_PROFILE_OK`.
- [x] 7.2 Run `task agent:modularity`, `task agent:boundaries`, and independent-context Mode B review; remediated all 8 cross-slice bugs and split oversized modules (`api_schemas.py`, `round_store.py`, `cnf_lexicon.py`, `explain.py`, `golden_fixtures.py`, `recipe_ingest.py`, `reserve_repair.py`).
- [x] 7.3 Write `docs/05-architecture-and-operations.md` and reconcile `docs/04-agent-application-playbook.md`, `docs/README.md`, and `docs/install/agent-install.md`.
- [x] 7.4 Re-run `openspec validate dietitian-canadian-food-guide-agent --strict`, `task prepare -- <complete-task-paths>`, and `task verify -- <complete-task-paths>`; report actual statuses, `record_path`, and `walkthrough.md`.
