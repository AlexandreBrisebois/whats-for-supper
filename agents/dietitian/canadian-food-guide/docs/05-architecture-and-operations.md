# 05 — Architecture, Operations & Evaluations (`dietitian.canadian-food-guide`)

Authoritative post-build reference matching the implemented `dietitian.canadian-food-guide` package under `agents/dietitian/canadian-food-guide/`.

---

## 1. End-to-End Architecture

```mermaid
flowchart TB
    Traefik["Traefik Reverse Proxy\nPathPrefix(`/agents/dietitian/canadian-food-guide`) + StripPrefix\npriority: 50"]

    subgraph Runtime["Runtime: Strands Box 0.4.1 (Local macOS) | Hardened Multi-Arch Container (amd64 & arm64 Synology)"]
        API["FastAPI Management API (:9105, openapi.yaml)\nBearer DIETITIAN_MGMT_TOKEN • Unversioned paths • /docs\nshared asyncio.Lock with T4 loop"]
        CLI["dietitian-cfg CLI\nhello | validate-profile | init-cnf | sync | enrich | status\npreview | recommend | explain | tick | serve | eval"]
        Gate["T4 Deterministic Gatekeeper (02:30, 13:30, 21:30)\nPAUSED | NO_OP | VOTING_OPEN_FREEZE | RESERVE_REPAIR | FULL_REFRESH"]
        Env["Zero-PII Constraint Compiler (curation/constraints.py)\nLocal-only SqlSafetyFilter | Enum-only AnonymousHouseholdRubric"]

        subgraph Duck["Private DuckDB (Short-Lived Per-Operation Connections)"]
            CNF[("cnf.* (9 CNF 2026 Tables)")]
            Mirror["wfs_* Mirror & Attribution\nrecipes • supplies • weeks • days • dishes\ninterest • active_suggestions • reserve_queue • backoff\noperator_nudges • suggestion_rounds (+ frozen eval snapshots)"]
            Aug["Deterministic Augmentation\nrecipe_supply_enrichment • recipe_culinary_enrichment • recipe_cfg_features"]
            MMR["Window Context + Soft Nudges (<=3/10) + Multi-Axis MMR"]
        end

        Gem["Strands Agent (GeminiModel: DIETITIAN_GEMINI_MODEL_ID)\nSingle-pass structured CurationOutput + MMR fallback"]
        Guard["Double-Gate Guardrail & Publisher (curation/guardrails.py)\nStrictly 10 boosts (priority 1..10, 0 hides, 0 shows)\nShadow Mode gate (DIETITIAN_APPLY_LIVE=false default)\nUpsert-first set_suggestions then prune remove_suggestions"]
    end

    Eval["Local Evaluation Harness (strands-agents-evals)\n5 Golden Fixtures + GET /evals/snapshots replay"]
    WFS["WFS /mcp Agent BFF (http://api:9001/mcp)"]
    Google["generativelanguage.googleapis.com"]

    Traefik --> API
    CLI --> Gate
    API --> Gate
    API --> Mirror
    Gate --> Mirror
    Env --> MMR
    CNF & Mirror --> Aug --> MMR --> Gem --> Guard
    Mirror <--> WFS
    Guard --> WFS
    Gem <--> Google
    API -- "GET /evals/snapshots (0 PII)" --> Eval
```

---

## 2. Module Map (`src/canadian_food_guide/`)

- `config.py`: Validates `WFS_MCP_URL`, `WFS_AGENT_ID`, `HEARTH_SECRET`, `DIETITIAN_DB_PATH`, `DIETITIAN_CNF_DIR`, `DIETITIAN_GEMINI_MODEL_ID` (default `gemini-2.5-flash`), `DIETITIAN_APPLY_LIVE` (default `false`), `DIETITIAN_MGMT_TOKEN`, `DIETITIAN_TIMEZONE` (default `America/Toronto`), `DIETITIAN_HEARTBEAT_TIMES` (default `02:30,13:30,21:30`), and `DIETITIAN_AUTH_MODE` (`direct_env` | `box_egress` | `offline_stub`). Redacts secrets across `repr`, `str`, and errors.
- `db/{schema,store,cnf_loader}.py`: 17 application tables plus `cnf.*` (9 CNF 2026 CSVs loaded via `init_cnf`). Connections are opened per operation and closed before idle sleep.
- `sync/{wfs_sync,recipe_ingest,attribution}.py`: Incremental/full `/mcp` mirror (`<= 50` IDs/batch, `-12..+2` meal plans, normalized `wfs_meal_plan_dishes`), Schema.org v3 parsing & cascading delete cleanup (`recipe_ingest.py`), 4-stage outcome attribution (`matched_at` → `planned_upcoming` → `cooked` vs `planned_then_swapped` vs `expired_unselected`), and `recipe_backoff`.
- `enrichment/{cnf_lexicon,cnf_matcher,culinary,features_sql,calendar_context,nudges,selector}.py`: Bilingual `œ->oe` normalized, taxonomy-unwrapped, food-group-gated CNF matcher (`cnf_lexicon.py` pin/unit tables + `cnf_matcher.py`, `Measure_Type_Code = 6`, piece weights, unitless `>= 15 -> 1.0 g/mL`); EN/FR allergen/culinary extractor (strips `vinegar`/`vinaigre` and `spice`/`epices` before `alcohol`); pure DuckDB SQL `recipe_cfg_features` rollup (`GREATEST(cnf, card)` FOP, 50/25/25 `intrinsic_balance_score`); pre-scheduled non-cooking window context and whole-meal multi-dish rollups; soft operator nudges (`status='queued'`, capped at `<= 3/10`); Multi-Axis MMR (`Cuisine × Meal Format × Protein Family`).
- `curation/{api_schemas,domain_schemas,round_schemas,schemas,constraints,prompts,agent,explain,guardrails,round_store,golden_fixtures,evals}.py`: Shared Pydantic v2 API/domain/round DTOs (`schemas.py` re-export hub), zero-PII `CompiledConstraints` (`0` sentinels leaked; custom allergens stay local; canonical `dairy_lactose`/`wheat_gluten`), 2019+ CFG prompt, Strands `GeminiModel` single-pass curator with deterministic MMR fallback (`agent.py`) and read-only `explain` `@tool`s (`explain.py`), double-gate `1..10` boost validator (`guardrails.py`) + persistence/upsert-before-prune publisher (`round_store.py`, `0` hides/shows, `#11..#14` reserve queue, per-item `ttlSeconds: 604800`, `plan_state_fingerprint`), and `strands-agents-evals` harness (`evals.py` + `golden_fixtures.py`).
- `ops/{pipeline,scheduler,reserve_repair,preview}.py`: Full curation pipeline runner, `T4` 4-state deterministic gatekeeper (`scheduler.py`) with `VotingOpen` freeze and 0-LLM reserve repair (`reserve_repair.py`), and zero-write EN/FR Family Preview renderer (`preview.py`, delegating to `run_curation_round(..., trigger_kind="preview_dry_run")` when enriched features exist).
- `api/{app,routes_ops,routes_rounds}.py`: Contract-first FastAPI Management API backed by `agents/dietitian/canadian-food-guide/openapi.yaml` (`DIETITIAN_OPENAPI_PATH` → `/app/openapi.yaml` → repo path), constant-time Bearer `DIETITIAN_MGMT_TOKEN`, `X-Forwarded-Prefix` support for Traefik `/docs`, and shared `asyncio.Lock` with `asyncio.to_thread` delegation to domain modules.
- `cli.py`, `cli_parser.py`, `agent.py`, `store.py`, `__init__.py`: CLI entrypoint (`dietitian-cfg`) and backwards-compatible shims.

---

## 3. DuckDB Tables (17 App Tables + 9 `cnf.*` Tables)

| Group | Tables |
| :--- | :--- |
| **CNF 2026** | `cnf.cnf_food_group`, `cnf.food_source`, `cnf.food_name`, `cnf.nutrient_name`, `cnf.nutrient_source`, `cnf.nutrient_amount`, `cnf.measure_type`, `cnf.measure_name`, `cnf.measure_weight_conversion` |
| **Metadata & Mirror** | `agent_metadata`, `wfs_recipes`, `wfs_recipe_supplies`, `wfs_meal_plan_weeks`, `wfs_meal_plan_days`, `wfs_meal_plan_dishes`, `wfs_historical_interest`, `wfs_active_suggestions` |
| **Augmentation** | `recipe_supply_enrichment`, `recipe_culinary_enrichment`, `recipe_cfg_features` |
| **Operations & Attribution** | `recipe_backoff`, `reserve_queue`, `operator_nudges`, `suggestion_rounds`, `suggestion_round_nudges`, `suggestion_round_items` |

---

## 4. Contract-First Management API (`openapi.yaml`)

All routes are **unversioned** (no `/v1` prefix). Every endpoint except `GET /healthz` requires `Authorization: Bearer <DIETITIAN_MGMT_TOKEN>`. Behind Traefik, prefix paths with `/agents/dietitian/canadian-food-guide` (Swagger UI is served at `/agents/dietitian/canadian-food-guide/docs` and directly at `http://127.0.0.1:9105/docs`).

| Method & Path | Purpose |
| :--- | :--- |
| `GET /healthz` | Unauthenticated liveness probe (`{"ok": true}`) |
| `GET /status` | Operational snapshot (zero PII; `family_profile.safe_summary()`) |
| `PATCH /settings` | Toggle `apply_live` (Shadow Mode ↔ Live) and `paused` |
| `POST /sync` | On-demand WFS `/mcp` sync, enrichment, and attribution reconciliation |
| `POST /runs/preview` | Zero-write Family Preview (optional `what_if_nudge`, `offline_deterministic`) |
| `POST /runs/trigger` | Execute `tick` or `force_refresh` under `op_lock` |
| `GET /nudges`, `POST /nudges` (`201`), `DELETE /nudges/{nudge_id}` | Soft operator steering nudges (`max_slots <= 3`) |
| `GET /rounds`, `GET /rounds/{round_id}` | Suggestion round audit (`#1..#10` boosts, `#11..#14` reserves, attribution) |
| `GET /analytics/impact` | Silent conversion funnel (`autonomous` vs `nudged`), priority hit curve, nutritional lift |
| `GET /recipes/{recipe_id}/enrichment` | Supply-level CNF X-ray, plate shares, FOP checks, badges, backoff |
| `POST /recipes/{recipe_id}/reset-backoff` | Reset `times_boosted_without_selection` to `0` |
| `GET /evals/snapshots` | Export zero-PII `frozen_eval_snapshot_json` + observed outcomes |

---

## 5. Dual Security & Deployment Posture

- **Local macOS development (Strands Box 0.4.1):** Copy `box/profile.toml` and `box/policy.dw` to a directory outside the writable workspace (required by Box 0.4.1's workspace-placement guard) and run `box profile show --full <path>/profile.toml`. Configures `[project] access = "read"`, `[filesystem] deny_write`, `[[agent.ingress]]` (`127.0.0.1:9105 -> 9106`), and egress credential injection for `generativelanguage.googleapis.com` and the HTTPS `/mcp` host.
- **Synology NAS (`linux/amd64` & `linux/arm64`) / Production:** Runs the hardened multi-arch image `brisebois/whats-for-supper-dietitian-canadian-food-guide:${WFS_VERSION}` (`uid:10001`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `tmpfs: [/tmp]`) via `docker/compose/agents.yml` (`profiles: ["agents"]`) or `release-template/synology/compose.agents.yaml`. Only the 9 CNF CSVs and `openapi.yaml` are bundled; PDFs and `strands-agents-evals` are excluded.

---

## 6. Frozen Time-Capsule Evaluations (`strands-agents-evals`)

Install the local `eval` dependency group (`uv sync --all-groups`) and run:

```bash
cd agents/dietitian/canadian-food-guide
.venv/bin/dietitian-cfg eval --offline
.venv/bin/dietitian-cfg eval --snapshots ./exported-snapshots.json
```

Evaluates 5 built-in Golden Edge-Case Fixtures plus any exported zero-PII historical round snapshots from `GET /evals/snapshots` using `SafetyInvarianceEvaluator` (`1.0` required), `Combinatorial210BalanceEvaluator`, `HistoricalCookedRecallEvaluator`, and optional `OutputEvaluator` LLM-as-a-Judge.
