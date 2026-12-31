from __future__ import annotations

SCHEMA_DDL = """
CREATE SCHEMA IF NOT EXISTS cnf;
CREATE TABLE IF NOT EXISTS agent_metadata (
    key VARCHAR PRIMARY KEY, value VARCHAR NOT NULL, updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS wfs_recipes (
    id VARCHAR PRIMARY KEY, updated_at TIMESTAMPTZ, title VARCHAR NOT NULL, in_language VARCHAR,
    recipe_cuisine VARCHAR NOT NULL DEFAULT 'Other', recipe_category VARCHAR,
    servings DOUBLE NOT NULL DEFAULT 2.0, total_minutes INTEGER,
    is_discoverable BOOLEAN NOT NULL DEFAULT TRUE, cooked_suppressed BOOLEAN NOT NULL DEFAULT FALSE,
    rotation_human_off BOOLEAN NOT NULL DEFAULT FALSE,
    supper_suitable BOOLEAN NOT NULL DEFAULT TRUE,
    rating INTEGER NOT NULL DEFAULT 0, last_cooked_date DATE,
    is_vegetarian_tag BOOLEAN NOT NULL DEFAULT FALSE,
    suitable_for_diet_json JSON NOT NULL DEFAULT '[]',
    card_kcal DOUBLE, card_protein_g DOUBLE, card_fibre_g DOUBLE,
    card_sat_fat_g DOUBLE, card_sodium_mg DOUBLE, card_sugars_g DOUBLE,
    schema_org_json JSON NOT NULL, content_hash VARCHAR NOT NULL, synced_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS wfs_recipe_supplies (
    recipe_id VARCHAR NOT NULL, ordinal INTEGER NOT NULL, raw_name VARCHAR NOT NULL,
    quantity_value DOUBLE, quantity_unit VARCHAR, PRIMARY KEY (recipe_id, ordinal)
);
CREATE TABLE IF NOT EXISTS wfs_meal_plan_weeks (
    week_start_date DATE PRIMARY KEY, week_offset INTEGER NOT NULL, status VARCHAR NOT NULL,
    grocery_extras_json JSON NOT NULL DEFAULT '[]', synced_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS wfs_meal_plan_days (
    plan_date DATE PRIMARY KEY, week_start_date DATE NOT NULL, status VARCHAR NOT NULL,
    non_cooking_kind VARCHAR, non_cooking_label VARCHAR, effective_servings INTEGER,
    is_hosting BOOLEAN NOT NULL DEFAULT FALSE, synced_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS wfs_meal_plan_dishes (
    plan_date DATE NOT NULL, position INTEGER NOT NULL, recipe_id VARCHAR NOT NULL,
    role VARCHAR NOT NULL, PRIMARY KEY (plan_date, position)
);
CREATE TABLE IF NOT EXISTS wfs_historical_interest (
    recipe_id VARCHAR PRIMARY KEY, interest_count INTEGER NOT NULL DEFAULT 0,
    is_current_match BOOLEAN NOT NULL DEFAULT FALSE, generation VARCHAR,
    weeks INTEGER NOT NULL DEFAULT 4, synced_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS wfs_active_suggestions (
    recipe_id VARCHAR PRIMARY KEY, intent VARCHAR NOT NULL, priority INTEGER,
    created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, expires_at TIMESTAMPTZ,
    synced_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS recipe_supply_enrichment (
    recipe_id VARCHAR NOT NULL, ordinal INTEGER NOT NULL, raw_name VARCHAR NOT NULL,
    quantity_value DOUBLE, quantity_unit VARCHAR, matched_food_code BIGINT,
    cnf_food_group_code BIGINT, match_method VARCHAR NOT NULL, match_confidence DOUBLE NOT NULL,
    estimated_grams DOUBLE, grams_source VARCHAR NOT NULL, plate_pillar VARCHAR NOT NULL,
    allergen_flags VARCHAR[] NOT NULL DEFAULT [], PRIMARY KEY (recipe_id, ordinal)
);
CREATE TABLE IF NOT EXISTS recipe_culinary_enrichment (
    recipe_id VARCHAR PRIMARY KEY, meal_format VARCHAR NOT NULL,
    cooking_methods VARCHAR[] NOT NULL DEFAULT [], appliances_used VARCHAR[] NOT NULL DEFAULT [],
    spice_level VARCHAR NOT NULL DEFAULT 'mild', has_separable_spice BOOLEAN NOT NULL DEFAULT FALSE,
    has_separable_dairy BOOLEAN NOT NULL DEFAULT FALSE,
    is_deep_fried BOOLEAN NOT NULL DEFAULT FALSE,
    is_sheet_pan_or_one_pot BOOLEAN NOT NULL DEFAULT FALSE,
    is_deconstructable_family BOOLEAN NOT NULL DEFAULT FALSE,
    is_batch_friendly BOOLEAN NOT NULL DEFAULT FALSE,
    has_cooking_alcohol BOOLEAN NOT NULL DEFAULT FALSE,
    has_raw_or_unpasteurized_risk BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS recipe_cfg_features (
    recipe_id VARCHAR PRIMARY KEY, content_hash VARCHAR NOT NULL,
    quantified_supplies INTEGER NOT NULL DEFAULT 0, matched_supplies INTEGER NOT NULL DEFAULT 0,
    cnf_coverage DOUBLE NOT NULL DEFAULT 0.0, match_confidence DOUBLE NOT NULL DEFAULT 0.0,
    veg_fruit_g DOUBLE NOT NULL DEFAULT 0.0, starch_grain_g DOUBLE NOT NULL DEFAULT 0.0,
    protein_food_g DOUBLE NOT NULL DEFAULT 0.0, vf_share DOUBLE NOT NULL DEFAULT 0.0,
    sg_share DOUBLE NOT NULL DEFAULT 0.0, pf_share DOUBLE NOT NULL DEFAULT 0.0,
    has_dark_green_veg BOOLEAN NOT NULL DEFAULT FALSE,
    has_orange_veg BOOLEAN NOT NULL DEFAULT FALSE,
    has_intact_whole_grain BOOLEAN NOT NULL DEFAULT FALSE, protein_family VARCHAR NOT NULL,
    effective_protein_g DOUBLE NOT NULL DEFAULT 0.0, effective_fibre_g DOUBLE NOT NULL DEFAULT 0.0,
    effective_sat_trans_g DOUBLE NOT NULL DEFAULT 0.0,
    effective_sodium_mg DOUBLE NOT NULL DEFAULT 0.0,
    unsat_to_sat_ratio DOUBLE, iron_mg DOUBLE NOT NULL DEFAULT 0.0,
    calcium_mg DOUBLE NOT NULL DEFAULT 0.0, potassium_mg DOUBLE NOT NULL DEFAULT 0.0,
    vit_d_ug DOUBLE NOT NULL DEFAULT 0.0, vit_b12_ug DOUBLE NOT NULL DEFAULT 0.0,
    vit_c_mg DOUBLE NOT NULL DEFAULT 0.0, folate_dfe_ug DOUBLE NOT NULL DEFAULT 0.0,
    badge_iron_vitc_synergy BOOLEAN NOT NULL DEFAULT FALSE,
    badge_bone_ca_vitd BOOLEAN NOT NULL DEFAULT FALSE,
    badge_heart_healthy_ldl BOOLEAN NOT NULL DEFAULT FALSE,
    badge_b12_source BOOLEAN NOT NULL DEFAULT FALSE,
    fop_sodium_pass BOOLEAN NOT NULL DEFAULT FALSE, fop_sat_fat_pass BOOLEAN NOT NULL DEFAULT FALSE,
    intrinsic_balance_score DOUBLE NOT NULL DEFAULT 0.0, self_balance_tier VARCHAR NOT NULL,
    missing_plate_pillar VARCHAR, allergen_tags VARCHAR[] NOT NULL DEFAULT [],
    enriched_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS recipe_backoff (
    recipe_id VARCHAR PRIMARY KEY, times_boosted_without_selection INTEGER NOT NULL DEFAULT 0,
    last_boosted_round_id VARCHAR, cooldown_until TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS reserve_queue (
    recipe_id VARCHAR PRIMARY KEY, reserve_rank INTEGER NOT NULL, round_id VARCHAR NOT NULL,
    rationale VARCHAR NOT NULL, created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_nudges (
    nudge_id VARCHAR PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL, note VARCHAR NOT NULL,
    scope VARCHAR NOT NULL, expires_at TIMESTAMPTZ, max_slots INTEGER NOT NULL DEFAULT 3,
    extracted_tags_json JSON NOT NULL, status VARCHAR NOT NULL
);
CREATE TABLE IF NOT EXISTS suggestion_rounds (
    round_id VARCHAR PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL, trigger_kind VARCHAR NOT NULL,
    t4_action VARCHAR NOT NULL, llm_mode VARCHAR NOT NULL, model_id VARCHAR NOT NULL,
    applied_to_mcp BOOLEAN NOT NULL, target_week_start DATE, plan_state_fingerprint VARCHAR,
    window_context_json JSON NOT NULL, gap_digest_json JSON NOT NULL,
    guardrail_audit_json JSON NOT NULL, balance_report_json JSON NOT NULL,
    frozen_eval_snapshot_json JSON NOT NULL
);
CREATE TABLE IF NOT EXISTS suggestion_round_nudges (
    round_id VARCHAR NOT NULL, nudge_id VARCHAR NOT NULL,
    matched_candidate_count INTEGER NOT NULL, elevated_pick_count INTEGER NOT NULL,
    PRIMARY KEY (round_id, nudge_id)
);
CREATE TABLE IF NOT EXISTS suggestion_round_items (
    round_id VARCHAR NOT NULL, recipe_id VARCHAR NOT NULL, slot_kind VARCHAR NOT NULL,
    priority INTEGER, pre_nudge_mmr_rank INTEGER, nudge_elevated BOOLEAN NOT NULL DEFAULT FALSE,
    published_at TIMESTAMPTZ, expires_at TIMESTAMPTZ, rationale VARCHAR NOT NULL DEFAULT '',
    matched_at TIMESTAMPTZ, first_planned_at TIMESTAMPTZ, planned_date DATE, planned_role VARCHAR,
    cooked_at TIMESTAMPTZ, cooked_date DATE, outcome_status VARCHAR NOT NULL DEFAULT 'pending',
    PRIMARY KEY (round_id, recipe_id)
);
"""

ALL_APP_TABLES = (
    "agent_metadata", "wfs_recipes", "wfs_recipe_supplies", "wfs_meal_plan_weeks",
    "wfs_meal_plan_days", "wfs_meal_plan_dishes", "wfs_historical_interest",
    "wfs_active_suggestions", "recipe_supply_enrichment", "recipe_culinary_enrichment",
    "recipe_cfg_features", "recipe_backoff", "reserve_queue", "operator_nudges",
    "suggestion_rounds", "suggestion_round_nudges", "suggestion_round_items",
)
