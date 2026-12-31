## MODIFIED Requirements

### Requirement: Validate Dietitian Agent configuration at startup without leaking secrets

At startup, the agent SHALL validate `WFS_MCP_URL`, `HEARTH_SECRET`, `WFS_AGENT_ID`, `DIETITIAN_DB_PATH`, `DIETITIAN_CNF_DIR`, `DIETITIAN_GEMINI_MODEL_ID`, `DIETITIAN_APPLY_LIVE`, `DIETITIAN_MGMT_TOKEN`, `DIETITIAN_TIMEZONE`, `DIETITIAN_HEARTBEAT_TIMES`, and `DIETITIAN_AUTH_MODE`. Invalid URLs, IDs, timezones, heartbeat times, or missing required secrets SHALL fail fast without printing secret values.

#### Scenario: Valid offline configuration loads with defaults

- **WHEN** the agent starts offline with `WFS_MCP_URL` and `DIETITIAN_DB_PATH` while omitting optional values
- **THEN** `agent_id` defaults to `dietitian.canadian-food-guide`, `gemini_model_id` defaults to `gemini-2.5-flash`, `apply_live` defaults to `false`, `timezone` defaults to `America/Toronto`, `heartbeat_times` defaults to `02:30,13:30,21:30`, and `auth_mode` defaults to `direct_env`

#### Scenario: Invalid configuration fails fast

- **WHEN** the agent starts with a malformed `WFS_MCP_URL`, invalid `WFS_AGENT_ID` (including `/`), invalid `DIETITIAN_TIMEZONE`, or malformed `DIETITIAN_HEARTBEAT_TIMES`
- **THEN** startup exits non-zero with a clear validation message naming the invalid setting and echoing no credentials

#### Scenario: Secret values are redacted across repr, str, and errors

- **WHEN** `HEARTH_SECRET`, `GEMINI_API_KEY`, or `DIETITIAN_MGMT_TOKEN` is set and configuration is formatted or raises `ConfigError`
- **THEN** none of those secret values appear in `repr`, `str`, or error messages

#### Scenario: Missing secret fails fast in live MCP mode

- **WHEN** the agent runs `--check-mcp` in `direct_env` mode with a blank `HEARTH_SECRET`
- **THEN** startup exits non-zero naming `HEARTH_SECRET` as required

### Requirement: Package the Dietitian Agent as an opt-in container on the internal network

The repository SHALL provide a hardened multi-arch (`linux/amd64`, `linux/arm64`) image definition for `agents/dietitian/canadian-food-guide/` (`uid:10001`, bundled CNF 2026 CSVs and `openapi.yaml`), opt-in Compose configs (`docker/compose/agents.yml`, `release-template/synology/compose.agents.yaml`), and Traefik routing at `/agents/dietitian/canadian-food-guide` without altering default `api` or `pwa` startup.

#### Scenario: Default stack startup unaffected

- **WHEN** an operator starts the standard `api` and `pwa` stack without the `agents` profile or `compose.agents.yaml` overlay
- **THEN** neither `api` nor `pwa` depends on `dietitian-canadian-food-guide`

#### Scenario: Hardened multi-arch container excludes eval tooling and PDFs

- **WHEN** the Docker image is built for `linux/amd64` or `linux/arm64`
- **THEN** it runs as non-root `uid:10001`, copies only the 9 CNF CSVs and `openapi.yaml` (excluding PDF manuals and `strands-agents-evals`), probes `/healthz`, and exposes port `9105`

## ADDED Requirements

### Requirement: Materialize CNF 2026 and incrementally sync WFS MCP state

The agent SHALL materialize all 9 CNF 2026 CSVs into the `cnf` schema of its private DuckDB database and deterministically sync WFS `/mcp` recipes (`<= 50` IDs/batch), rolling `-12..+2` meal plans with normalized `wfs_meal_plan_dishes`, historical interest, and active suggestions outside LLM context.

#### Scenario: Idempotent CNF 2026 materialization

- **WHEN** `init-cnf` runs against the bundled 9 CNF CSVs and is invoked a second time without `--force`
- **THEN** the first run loads `5993` foods and `565409` nutrient amounts into `cnf.*` and the second run skips reloading without error

#### Scenario: Incremental sync batches requests and cleans deleted recipes

- **WHEN** `sync` runs with 55 changed recipes and 1 deleted recipe
- **THEN** `get_recipes` executes in batches of `50` and `5`, the deleted recipe cascades out of supply and enrichment tables, and `wfs_meal_plan_dishes` stores each date's `position` and `role`

### Requirement: Deterministically enrich bilingual recipes and roll up multi-dish plates

The agent SHALL enrich every mirrored recipe incrementally by `content_hash` using `œ->oe` normalized, taxonomy-unwrapped, food-group-gated CNF matching, EN/FR culinary and allergen extraction, and pure DuckDB SQL `recipe_cfg_features` rollups with `GREATEST(cnf, card)` FOP upper bounds and whole-meal multi-dish aggregation.

#### Scenario: Taxonomy collisions and vinegar false positives are prevented

- **WHEN** enriching `Filets de saumon`, `Honey`, `Walnuts`, `Red Wine Vinegar`, and `Bourbon Street BBQ Spice`
- **THEN** salmon maps to finfish (group 15), honey to sweets (group 19), walnuts to nuts (group 12), and vinegar/spice compounds do not trigger the `alcohol` flag

#### Scenario: Unitless gram guard and card FOP corroboration catch high-sodium traps

- **WHEN** a recipe contains a high-sodium meal-kit nutrition card (for example `3056 mg` ramen) or unitless quantity `>= 15`
- **THEN** `effective_sodium_mg` uses `GREATEST(cnf_sodium_mg, card_sodium_mg)` and unitless values `>= 15` are treated as `1.0 g/mL` rather than whole pieces

#### Scenario: Multi-recipe suppers roll up per date and shape open windows

- **WHEN** a meal plan date has `main + side + appetizer` dishes or upcoming weeks contain `order_in`/`eating_out`/`mystery`/`custom` events
- **THEN** plate shares combine `main + side + appetizer` grams per date, all upcoming dish positions are protected, and `open_weekends == 0` enables weeknight-only prep shaping without compensatory calorie restriction

### Requirement: Track silent 4-stage outcome attribution and cap soft operator nudges

On every sync, the agent SHALL silently attribute applied `active_boost` items through `matched_at`, `planned_upcoming`, `cooked`, `planned_then_swapped`, and `expired_unselected` with per-recipe backoff, and SHALL apply operator steering nudges as deterministic soft tags capped at `<= 3/10` deck slots.

#### Scenario: Planned-then-swapped is distinguished from expired-unselected

- **WHEN** a boosted recipe is placed on a plan date and later removed or skipped without cooking while another boosted recipe expires never selected
- **THEN** the removed recipe becomes `planned_then_swapped` (resetting unselected backoff), the untouched recipe becomes `expired_unselected` (incrementing backoff once per round), and `cooked` resets backoff to `0`

#### Scenario: Impact analytics separate autonomous and nudged rounds

- **WHEN** `GET /analytics/impact` aggregates rounds containing both autonomous picks and nudge-elevated picks
- **THEN** funnel conversions, priority-slot hit curves, and nutritional lift report `autonomous` and `nudged` buckets separately, and raw nudge notes are never injected verbatim into LLM prompts

### Requirement: Compile zero-PII constraints and publish strictly 10 boosts via double gates

The agent SHALL compile `FamilyProfile` into local-only `SqlSafetyFilter` and enum-only `AnonymousHouseholdRubric`, run single-pass structured curation (falling back to deterministic MMR on model error), double-gate every pick in SQL/Python, and publish strictly 10 `boost`s (`priority 1..10`, `0` `hide`s, `0` `show`s) only when `apply_live` is enabled.

#### Scenario: Zero PII sentinels leak outside local profile loading

- **WHEN** a sentinel-bearing `FamilyProfile` is compiled, passed into prompts, persisted in `suggestion_rounds`, and exported via `GET /evals/snapshots`
- **THEN** zero sentinel names, allergies, intolerances, swaps, conditions, notes, or preferences appear in the rubric, prompts, rounds, logs, or eval exports, while custom `strict_exclude` allergens still block matching recipes locally

#### Scenario: Mixed-household pescatarian share and double-gate safety

- **WHEN** one supper member is `pescatarian` alongside omnivores and a model returns an unsafe, duplicate, or out-of-pool recipe
- **THEN** the deck enforces `>= 5/10` fish/plant/veg share (not a 100% meat ban), rejects unsafe picks in `guardrails.py`, backfills from MMR candidates, and stores ranks `#11..#14` in `reserve_queue`

#### Scenario: Shadow Mode and atomic upsert-before-prune publishing

- **WHEN** `apply_live` is `false` versus `true` during round publication
- **THEN** Shadow Mode performs zero `/mcp` writes, whereas live mode calls `set_suggestions` for priorities `1..10` before calling `remove_suggestions` on superseded stale IDs

### Requirement: Schedule T4 deterministic wakeups with VotingOpen consensus freeze

The agent SHALL run a timezone-aware `T4` gatekeeper (`02:30, 13:30, 21:30` local time by default) returning `PAUSED`, `NO_OP`, `VOTING_OPEN_FREEZE`, `RESERVE_REPAIR`, or `FULL_REFRESH`, freezing Discovery boosts while any upcoming week has `status == 'VotingOpen'`.

#### Scenario: VotingOpen freezes deck without LLM calls

- **WHEN** an upcoming week has `status == 'VotingOpen'` and `override_voting_freeze` is `false`
- **THEN** `decide_t4_action` returns `VOTING_OPEN_FREEZE`, invokes zero LLM calls, and extends TTL on the existing 10 boosts only if `min(expires_at) < now + 36h`

#### Scenario: Single ineligible boost triggers 0-LLM reserve repair

- **WHEN** no week is `VotingOpen`, exactly one active boost becomes planned or opted out, and `reserve_queue` contains a valid candidate
- **THEN** `T4` promotes the reserve item deterministically with zero LLM calls and re-numbers active priorities `1..10`

### Requirement: Serve a contract-first unversioned Management API and frozen eval snapshots

The agent SHALL expose an unversioned FastAPI Management API (`openapi.yaml`, OpenAPI 3.1.0, no `/v1` prefix) protected by constant-time Bearer `DIETITIAN_MGMT_TOKEN` (except `/healthz`), sharing one `asyncio.Lock` with the `T4` loop, and exporting zero-PII frozen round snapshots for local `strands-agents-evals` replay.

#### Scenario: OpenAPI contract parity and Traefik prefix support

- **WHEN** `test_openapi_parity.py` inspects the FastAPI app or a client requests `/docs` with `X-Forwarded-Prefix: /agents/dietitian/canadian-food-guide`
- **THEN** paths, methods, status codes, security, and schema properties match `agents/dietitian/canadian-food-guide/openapi.yaml`, and Swagger UI references the prefixed OpenAPI JSON

#### Scenario: Frozen snapshots power Golden and historical replay evaluations

- **WHEN** `eval` executes via `strands-agents-evals` over Golden Fixtures and `GET /evals/snapshots` payloads
- **THEN** it reports `SafetyInvarianceEvaluator` (`1.0` required), `Combinatorial210BalanceEvaluator`, and `HistoricalCookedRecallEvaluator` ranking lift of `cooked` over `planned_then_swapped` and `expired_unselected`

### Requirement: Provide local macOS Strands Box profile and multi-arch Synology CI wiring

The repository SHALL include a valid macOS Strands Box 0.4.1 profile (`box/profile.toml`, `box/policy.dw`) with `9105 -> 9106` ingress and egress credential injection, plus multi-arch CI candidate, cache-warm, DockerHub publish, and install-ZIP integration for `dietitian-canadian-food-guide`.

#### Scenario: macOS Strands Box profile resolves cleanly

- **WHEN** an operator runs `box profile show --full ./box/profile.toml` inside `agents/dietitian/canadian-food-guide`
- **THEN** the command exits `0` with `generativelanguage.googleapis.com` egress injection, `listen = "127.0.0.1:9105"`, `workload_port = 9106`, and project read-only access

#### Scenario: Multi-arch release workflows and install bundle include the agent

- **WHEN** CI candidate, cache-warm, DockerHub publish, and install-ZIP tests run
- **THEN** `dietitian-canadian-food-guide` is built for `linux/amd64` and `linux/arm64`, `compose.agents.yaml` is bundled in the release ZIP, and `scripts/` remains within `debt_guard.py` comment caps
