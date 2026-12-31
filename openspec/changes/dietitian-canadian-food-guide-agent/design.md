# Design: `dietitian.canadian-food-guide` End-to-End Architecture

## Context & First Observable Slice

The existing harness under `agents/dietitian/canadian-food-guide/` provides `config.py`, `family_profile.py`, `mcp_client.py` (probe only), `store.py` (metadata heartbeat), `agent.py` (offline stub), `cli.py` (`hello`, `validate-profile`), and a minimal `Dockerfile`. This design expands it into the full autonomous household agent while keeping every Python module `< 230 LOC` and `< 25` decision points, with backwards-compatible shims so existing `test_hello_harness.py` and `test_family_profile.py` suites stay green.

**First observable tracer slice:** Phase 0 lands `pyproject.toml`, `openapi.yaml`, `config.py`, `db/schema.py`, `db/store.py`, and `curation/schemas.py`. Immediately after Phase 0, five disjoint Phase 1 slices run in parallel (`w1_state_sync`, `w2_enrichment`, `w3_curation_evals`, `w4_api_ops`, `w5_deploy_ci`) and integrate in Phase 2 via `cli.py` and `tests/test_end_to_end_scenarios.py`.

## Design-It-Twice Boundary Decisions

| Boundary | Option A | Option B | Strong Recommendation (Picked & Composed) |
| :--- | :--- | :--- | :--- |
| **1. Curation Loop** | Multi-turn tool-calling LLM exploring 388 recipes (~80k tokens, drift risk) | Single-pass `structured_output` over ~24 SQL-verified MMR cards (~4.5k tokens) | **Option B** for automated runs + 2 read-only `@tool`s for `dietitian-cfg explain <recipe_id>`. |
| **2. Profile Privacy** | Redacted TOML serialized into Gemini prompt | `CompiledConstraints` splitting local-only `SqlSafetyFilter` from enum-only `AnonymousHouseholdRubric` | **Option B strictly**: zero PII/PHI sent to Google; passes all `SENTINELS` tests. |
| **3. `/mcp` Publish** | Wipe (`remove_suggestions`) then `set_suggestions` | Upsert-first (`set_suggestions` `1..10`) then prune (`remove_suggestions` stale IDs) + `#11..#14` DuckDB reserve | **Option B**: Discovery is never momentarily empty and supports 0-LLM mid-week reserve repairs. |
| **4. Auth & Egress** | Box-only phantom auth OR direct-env-only secrets | Composed `auth_mode: direct_env \| box_egress \| offline_stub` + `SSL_CERT_FILE` passthrough | **Composed `auth_mode`**: identical codebase runs inside macOS Strands Box and Synology containers. |
| **5. Scheduler & API** | Separate API container sharing `.duckdb` volume (file-lock crash) | Single-process FastAPI + `T4` wake loop inside `serve` sharing one `asyncio.Lock` and short-lived DB opens | **Option B**: zero DuckDB lock contention; identical `run_tick` entrypoint across CLI, `launchd`, and Docker. |
| **6. Evaluations** | Reruns against live moving DB (unreproducible) | Frozen zero-PII `frozen_eval_snapshot_json` per round + `GET /evals/snapshots` + local `strands-agents-evals` | **Option B**: apples-to-apples A/B model and scorer replay anchored to real `cooked` outcomes. |

## Empirical Dead Ends (`DO NOT EXPLORE`)

1. Unconstrained CNF token matching (`27.1%` hit rate; misroutes `Filets de saumon`, `Honey`, `Walnuts`) — use `œ->oe` normalization, longest-phrase pins, taxonomy-prefix unwrapping, and food-group gating.
2. Trusting `isVegetarian`, `focuses`, or `VegetarianDiet` as plant protein — verify CNF Group `16`/`12` grams.
3. Uncorroborated CNF sodium/sat-fat — always apply `GREATEST(cnf, COALESCE(card, 0))` and the unitless `>= 15 -> 1 g/mL` guard.
4. Rigid single-focus protein quotas (`Deck A`) or un-dispersed top-10 (`Deck B`) — use intrinsic 50/25/25 balance + Multi-Axis MMR (`Cuisine x Meal Format x Protein Family`).
5. Matching `"wine"`/`"vin"`/`"bourbon"` before stripping `"vinegar"`/`"vinaigre"` and `"spice"`/`"epices"` compounds.
6. Treating one member's `pescatarian` tag in an omnivore household as a 100% household meat ban — enforce `>= 50%` fish/plant/veg share for mixed households.
7. Evaluating multi-dish days in isolation or applying compensatory calorie restriction after non-cooking events.
8. Descending priorities (`100..91`), emitting `hide`/`show`, or mutating boosts during `VotingOpen`.
9. Adding Python agent routes to `specs/openapi/manifest.yaml`, running Strands Box on Linux/Synology, holding DuckDB open across idle sleep, or adding `#` comments under `scripts/`.

## Module Layout (`< 230 LOC` per Module)

- `agents/dietitian/canadian-food-guide/openapi.yaml` — OpenAPI 3.1.0 contract (unversioned, isolated from root `specs/openapi/manifest.yaml`).
- `src/canadian_food_guide/config.py` — Validated, secret-redacted `DietitianConfig`.
- `src/canadian_food_guide/db/{schema,store,cnf_loader}.py` — 17-table DuckDB DDL, short-lived connection store, and 9-CSV CNF 2026 loader.
- `src/canadian_food_guide/sync/{wfs_sync,attribution}.py` — Deterministic `/mcp` mirror, 4-stage outcome attribution, backoff, and impact analytics.
- `src/canadian_food_guide/enrichment/{cnf_matcher,culinary,features_sql,calendar_context,nudges,selector}.py` — Bilingual CNF matching, culinary/allergen extraction, SQL `recipe_cfg_features`, window context, soft nudges (`<= 3/10`), and Multi-Axis MMR selector.
- `src/canadian_food_guide/curation/{schemas,constraints,prompts,agent,guardrails,evals}.py` — Shared Pydantic DTOs, zero-PII compiler, 2019+ CFG prompts, Strands `GeminiModel` + fallback, double-gate publisher, and `strands-agents-evals` harness.
- `src/canadian_food_guide/ops/{scheduler,preview}.py` — `T4` 4-state gatekeeper and zero-write Family Preview renderer.
- `src/canadian_food_guide/api/{app,routes_ops,routes_rounds}.py` — Contract-first FastAPI server with Bearer auth, `X-Forwarded-Prefix`, and shared `asyncio.Lock`.
- `src/canadian_food_guide/{store,agent,cli,__init__}.py` — Compatibility shims and thin CLI dispatcher.

## Correctness Properties

| Property | Preconditions & Domain | Invariant | Verification Approach |
| :--- | :--- | :--- | :--- |
| **P1: Zero-PII Non-Leakage** | Any `FamilyProfile` with `SENTINELS` across labels, allergies, intolerances, swaps, conditions, notes, and prefs | Zero sentinel substrings appear in `AnonymousHouseholdRubric`, prompts, `suggestion_rounds`, `/status`, `/evals/snapshots`, logs, or errors | Unit & API tests asserting all `SENTINELS` absent across every boundary |
| **P2: Double-Gate Safety** | Any candidate pool and arbitrary/adversarial LLM output (including unsafe, duplicate, or unknown IDs) | Published boosts contain 0 `rotation_human_off`, 0 `!supper_suitable`, 0 `strict_exclude` allergens or `custom_exclude_substrings`, 0 cooking alcohol (when enabled), 0 raw risk, 0 processed meat, and 0 deep-fried dishes | Adversarial unit tests in `test_constraints_and_guardrails.py` |
| **P3: Strictly 10 Boosts & Atomic Ordering** | Any curated run with `>= 10` safe candidates | Output emits strictly 10 `boost`s at ascending `priority 1..10`, `0` `hide`s, `0` `show`s; live mode invokes `set_suggestions` before `remove_suggestions` with non-empty stale IDs only | Recording fake `/mcp` client tests verifying exact call sequence and payloads |
| **P4: `VotingOpen` Consensus Freeze** | Any `wfs_meal_plan_weeks` row with `week_offset >= 0` and `status == 'VotingOpen'` | `T4` invokes zero LLM calls and never replaces the active 10 recipe IDs (TTL extension only when `< 36h` remaining) | Unit tests in `test_scheduler_t4.py` |
| **P5: 210-Subset Weekly Balance** | Self-balanced 10-meal deck selected by Multi-Axis MMR | Every $\binom{10}{4} = 210$ 4-meal subset is evaluated deterministically via `evaluate_combinatorial_210` reporting pass counts for `VF`, fibre, sat fat, and sodium | Unit tests in `test_calendar_and_nudges.py` and `test_evals.py` |
| **P6: OpenAPI Contract Parity** | `agents/dietitian/canadian-food-guide/openapi.yaml` and FastAPI app | Every path, HTTP method, query/path param, security rule, status code, and component schema matches between YAML and FastAPI | Automated parity test in `tests/test_openapi_parity.py` |

## Deployment & Security

- **Local macOS development:** Strands Box 0.4.1 (`box/profile.toml`, `box/policy.dw`) with `[[agent.ingress]]` (`127.0.0.1:9105 -> 9106`), `auth_mode = "box_egress"`, read-only project access, and egress credential injection for `generativelanguage.googleapis.com` and the HTTPS `/mcp` host.
- **Synology x86/ARM & production:** Hardened multi-arch Docker image (`brisebois/whats-for-supper-dietitian-canadian-food-guide:${WFS_VERSION}`, `uid:10001`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `tmpfs: [/tmp]`), opt-in `release-template/synology/compose.agents.yaml`, and Traefik `PathPrefix(/agents/dietitian/canadian-food-guide)` (`priority: 50`, `stripPrefix` middleware).
- **Pre-existing dirty tree:** Existing staged edits in `docker/compose/apps.yml`, `docker/compose/production-overrides.yml`, `docker/compose/traefik_dynamic.yml`, `release-template/synology/traefik.yml`, and `scripts/agent/tests/test_synology_release_template.py` are preserved untouched; Traefik changes are strictly additive.
