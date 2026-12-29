CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE family_members (
    id uuid PRIMARY KEY,
    name varchar(100) NOT NULL,
    browse_view_mode text DEFAULT 'list' NOT NULL,
    browse_sort_mode text DEFAULT 'alphabetical' NOT NULL,
    cooking_view_mode text,
    preferred_language text,
    contrast_mode text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT family_members_browse_view_mode_check CHECK (browse_view_mode IN ('stack', 'list')),
    CONSTRAINT family_members_browse_sort_mode_check CHECK (browse_sort_mode IN ('alphabetical', 'smart')),
    CONSTRAINT family_members_preferred_language_check CHECK (preferred_language IN ('en', 'fr')),
    CONSTRAINT "CK_family_members_contrast_mode" CHECK (contrast_mode IS NULL OR contrast_mode IN ('standard', 'high')),
    CONSTRAINT family_members_cooking_view_mode_check CHECK (cooking_view_mode IS NULL OR cooking_view_mode IN ('step-by-step', 'all-steps'))
);

CREATE UNIQUE INDEX IF NOT EXISTS family_members_trimmed_lower_name_idx ON family_members (lower(trim(name)));

CREATE TABLE workflow_instances (
    id uuid PRIMARY KEY,
    workflow_id text NOT NULL,
    status smallint NOT NULL,
    parameters jsonb,
    recipe_publication_capture jsonb,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE recipes (
    id uuid PRIMARY KEY,
    rating smallint NOT NULL,
    added_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    notes text,
    description text,
    name text,
    total_time text,
    source_url text,
    image_count integer DEFAULT 0 NOT NULL,
    is_synthesized boolean DEFAULT false NOT NULL,
    is_discoverable boolean NOT NULL,
    rotation_human_off boolean NOT NULL DEFAULT false,
    rotation_source text NOT NULL DEFAULT 'Unknown',
    cooked_suppressed boolean NOT NULL DEFAULT false,
    supper_suitable boolean,
    is_vegetarian boolean,
    raw_metadata jsonb,
    structured_content jsonb,
    food_mapping_evidence jsonb,
    cuisine_type text,
    meal_types text[],
    focuses text[],
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    last_cooked_date timestamptz,
    finished_dish_index integer DEFAULT -1 NOT NULL,
    hero_source text DEFAULT 'none' NOT NULL,
    deleted_at timestamptz DEFAULT NULL,
    deleted_by uuid DEFAULT NULL,
    delete_note text DEFAULT NULL,
    is_ready boolean DEFAULT false NOT NULL,
    servings integer,
    content_schema_version integer DEFAULT 3 NOT NULL,
    in_language text,
    prep_time text,
    cook_time text,
    CONSTRAINT recipes_servings_check CHECK (servings IS NULL OR servings > 0),
    CONSTRAINT recipes_rating_check CHECK (rating >= 0 AND rating <= 3),
    CONSTRAINT recipes_content_schema_version_check CHECK (content_schema_version = 3),
    CONSTRAINT recipes_hero_source_check CHECK (hero_source IN ('none', 'user', 'ai'))
);

COMMENT ON COLUMN recipes.is_vegetarian IS 'wfs-vegetarian-classification-nullable-v1';

CREATE TABLE structured_recipe_operations (
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    operation_id uuid NOT NULL,
    input_hash text NOT NULL,
    original_request text,
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (recipe_id, operation_id)
);

CREATE TABLE recipe_file_publications (
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    operation_id uuid NOT NULL,
    input_hash text NOT NULL,
    payload jsonb NOT NULL,
    result_hash text NOT NULL,
    delivered boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (recipe_id, operation_id)
);

CREATE TABLE recipe_repair_intents (
    id uuid PRIMARY KEY,
    recipe_id uuid NOT NULL,
    payload jsonb NOT NULL,
    input_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_import_reports (
    recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
    reasons text[] NOT NULL,
    note varchar(500),
    status text NOT NULL DEFAULT 'reported',
    reported_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    updated_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    repair_intent_id uuid,
    last_workflow_instance_id uuid,
    last_attempt_at timestamptz,
    reimported_at timestamptz,
    last_error varchar(2000),
    CONSTRAINT recipe_import_reports_reasons_check CHECK (
        cardinality(reasons) > 0
        AND reasons <@ ARRAY['ingredients', 'steps', 'duplicate']::text[]
        AND cardinality(array_positions(reasons, 'ingredients'::text)) <= 1
        AND cardinality(array_positions(reasons, 'steps'::text)) <= 1
        AND cardinality(array_positions(reasons, 'duplicate'::text)) <= 1
    ),
    CONSTRAINT recipe_import_reports_status_check CHECK (status IN ('reported', 'reimporting', 'reimport_failed', 'ready_to_review', 'duplicate_detected'))
);

CREATE INDEX IF NOT EXISTS idx_recipes_name_trgm
    ON recipes
    USING gin (lower(name) gin_trgm_ops)
    WHERE is_ready = true AND deleted_at IS NULL AND name IS NOT NULL;

CREATE TABLE IF NOT EXISTS duplicate_review_dismissals (
    recipe_a_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    recipe_b_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    dismissed_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (recipe_a_id, recipe_b_id),
    CONSTRAINT "CK_duplicate_review_dismissals_order" CHECK (recipe_a_id < recipe_b_id)
);

CREATE TABLE IF NOT EXISTS recipe_search_documents (
    recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
    document_text text NOT NULL,
    search_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    embedding_json text,
    embedding vector(1536) GENERATED ALWAYS AS (
        CASE
            WHEN embedding_json IS NOT NULL AND embedding_json != 'null'
            THEN (embedding_json)::vector
            ELSE NULL
        END
    ) STORED,
    embedding_model text NOT NULL,
    embedding_version text,
    index_status text NOT NULL DEFAULT 'pending',
    embedding_status text NOT NULL DEFAULT 'pending',
    embedding_fingerprint text,
    last_indexed_at timestamptz,
    source_fingerprint text,
    schema_version integer NOT NULL DEFAULT 2,
    CONSTRAINT "CK_recipe_search_documents_index_status" CHECK (index_status IN ('pending', 'indexing', 'ready', 'failed')),
    CONSTRAINT "CK_recipe_search_documents_embedding_status" CHECK (embedding_status IN ('pending', 'indexing', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_recipe_search_documents_embedding
    ON recipe_search_documents
    USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_recipe_search_documents_document_trgm
    ON recipe_search_documents
    USING gin (document_text gin_trgm_ops)
    WHERE index_status = 'ready';

CREATE TABLE supper_servings (
    date date PRIMARY KEY,
    override_servings integer,
    inherited_servings integer,
    version uuid NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    CONSTRAINT supper_servings_override_positive CHECK (override_servings IS NULL OR override_servings > 0),
    CONSTRAINT supper_servings_inherited_positive CHECK (inherited_servings IS NULL OR inherited_servings > 0)
);

CREATE TABLE schedule_revision_state (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS weekly_plans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    week_start_date date UNIQUE NOT NULL,
    status smallint NOT NULL DEFAULT 0,
    voting_round_id uuid,
    last_closed_round_id uuid,
    requires_round_identity boolean NOT NULL DEFAULT false,
    notified_at timestamptz,
    grocery_state jsonb NOT NULL DEFAULT '{}'::jsonb,
    grocery_items jsonb NOT NULL DEFAULT '[]'::jsonb,
    grocery_checked_demand_baselines jsonb NOT NULL DEFAULT jsonb_build_object(),
    grocery_demand_evidence jsonb NOT NULL DEFAULT jsonb_build_object(),
    grocery_list_version text NOT NULL DEFAULT '1',
    serving_input_version text,
    serving_applied_version text,
    serving_refresh_status text,
    serving_refresh_workflow_id uuid,
    grocery_reset_summary_version text,

    created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE grocery_mutation_outcomes (
    id uuid PRIMARY KEY,
    input_hash text NOT NULL,
    week_start_date date NOT NULL,
    outcome jsonb NOT NULL
);

CREATE TABLE grocery_extra_occurrences (
    id uuid PRIMARY KEY,
    lineage_id uuid NOT NULL,
    predecessor_id uuid REFERENCES grocery_extra_occurrences(id) ON DELETE RESTRICT,
    week_start_date date NOT NULL,
    name text NOT NULL,
    creation_name text,
    normalized_key text NOT NULL,
    grocery_section text NOT NULL DEFAULT 'Grocery',
    checked boolean NOT NULL DEFAULT false,
    removed_at timestamptz,
    version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT grocery_extra_occurrences_lineage_week_unique UNIQUE (lineage_id, week_start_date),
    CONSTRAINT grocery_extra_occurrences_predecessor_unique UNIQUE (predecessor_id),
    CONSTRAINT grocery_extra_occurrences_monday CHECK (EXTRACT(ISODOW FROM week_start_date) = 1),
    CONSTRAINT grocery_extra_occurrences_name CHECK (char_length(btrim(name)) >= 1 AND char_length(btrim(name)) <= 200),
    CONSTRAINT grocery_extra_occurrences_version CHECK (version >= 1),
    CONSTRAINT grocery_extra_occurrences_section CHECK (grocery_section IN ('Produce','Meat','Seafood','Dairy & Eggs','Frozen','Bakery','Pantry','Beverages','Deli','Grocery'))
);

CREATE INDEX idx_grocery_extra_occurrences_week ON grocery_extra_occurrences (week_start_date);
CREATE INDEX idx_grocery_extra_occurrences_normalized ON grocery_extra_occurrences (normalized_key);

CREATE TABLE voting_round_state (
    id integer PRIMARY KEY CHECK (id = 1),
    round_id uuid NOT NULL,
    week_start_date date,
    history_generation uuid NOT NULL,
    requires_round_identity boolean NOT NULL DEFAULT false
);

CREATE TABLE weekly_household_interest (
    week_start_date date NOT NULL,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    positive_count integer NOT NULL,
    selected boolean NOT NULL,
    captured_at timestamptz NOT NULL,
    close_id uuid NOT NULL,
    PRIMARY KEY (week_start_date, recipe_id),
    CONSTRAINT weekly_interest_positive CHECK (positive_count > 0),
    CONSTRAINT weekly_interest_monday CHECK (EXTRACT(ISODOW FROM week_start_date) = 1)
);

CREATE TABLE calendar_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    date date NOT NULL,
    meal_slot smallint NOT NULL DEFAULT 0,
    status smallint NOT NULL,
    vote_count integer,
    candidate_ids uuid[],
    prepared_on date,
    prepared_at_utc timestamp with time zone,
    prepared_servings integer,
    prepared_original_servings integer,
    preparation_plan_token text,
    preparation_serving_version text,
    non_cooking_kind text,
    non_cooking_label text,
    CONSTRAINT calendar_events_non_cooking_check CHECK ((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out') AND (non_cooking_label IS NULL OR (char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))) OR (non_cooking_kind = 'mystery' AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80)))),
    CONSTRAINT calendar_events_status_check CHECK (status >= 0 AND status <= 4),
    CONSTRAINT calendar_events_date_slot_unique UNIQUE (date, meal_slot)
);

COMMENT ON COLUMN calendar_events.non_cooking_label IS 'wfs-non-cooking-optional-notes-v1';

CREATE TABLE supper_dishes (
    occurrence_id   uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    recipe_id       uuid NOT NULL REFERENCES recipes(id),
    role            text NOT NULL CHECK (role IN ('main','side','dessert','appetizer','beverage')),
    position        smallint NOT NULL,
    prepared_on     date,
    prepared_at_utc timestamptz,
    PRIMARY KEY (occurrence_id, recipe_id),
    CONSTRAINT supper_dishes_prepared_pair_check CHECK ((prepared_on IS NULL AND prepared_at_utc IS NULL) OR (prepared_on IS NOT NULL AND prepared_at_utc IS NOT NULL))
);
CREATE INDEX supper_dishes_recipe_id_idx ON supper_dishes (recipe_id);

CREATE TABLE recipe_votes (
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    family_member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
    vote smallint NOT NULL,
    voted_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (recipe_id, family_member_id),
    CONSTRAINT recipe_votes_vote_check CHECK (vote >= 1 AND vote <= 2)
);

CREATE TABLE IF NOT EXISTS recipe_search_filter_state (
    id integer PRIMARY KEY CHECK (id = 1),
    generated_at timestamptz NOT NULL,
    cuisine_payload jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_search_affinity_facts (
    recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
    affinity integer NOT NULL,
    live_vote_contribution integer,
    last_cooked_on date,
    generated_at timestamptz NOT NULL
);

CREATE TABLE workflow_processor_attempts (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    outcome jsonb,
    outcome_hash text,
    observed_at timestamptz,
    created_at timestamptz NOT NULL,
    CONSTRAINT workflow_processor_attempts_outcome_check CHECK (
        (outcome IS NULL AND outcome_hash IS NULL AND observed_at IS NULL) OR
        (outcome IS NOT NULL AND outcome_hash IS NOT NULL AND observed_at IS NOT NULL))
);
CREATE INDEX workflow_processor_attempts_task_idx ON workflow_processor_attempts (task_id, created_at, id);

CREATE TABLE workflow_reset_intents (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    applied_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX workflow_reset_intents_pending_task_idx ON workflow_reset_intents (task_id) WHERE applied_at IS NULL;
CREATE INDEX workflow_reset_intents_pending_order_idx ON workflow_reset_intents (created_at, id) WHERE applied_at IS NULL;

CREATE TABLE workflow_launch_intents (
    id uuid PRIMARY KEY,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE workflow_child_intents (
    id uuid PRIMARY KEY,
    parent_task_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE workflow_tasks (
    task_id uuid PRIMARY KEY,
    instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
    task_name text DEFAULT '' NOT NULL,
    processor_name text NOT NULL,
    payload jsonb,
    status smallint NOT NULL,
    depends_on text[] NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    scheduled_at timestamptz,
    error_message text,
    stack_trace text,
    result jsonb,
    child_launch_intent_id uuid,
    reset_intent_id uuid,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE family_settings (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key         text UNIQUE NOT NULL,
    value       jsonb NOT NULL,
    updated_at  timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE feature_flag_overrides (
    member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
    flag_key text NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (member_id, flag_key)
);

CREATE TABLE IF NOT EXISTS maintenance_commands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    command_type text NOT NULL,
    status text NOT NULL,
    payload jsonb NOT NULL,
    result jsonb,
    child_launch_intent_id uuid,
    attempts integer DEFAULT 0 NOT NULL,
    requested_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    scheduled_for timestamptz,
    started_at timestamptz,
    completed_at timestamptz,
    last_error text,
    CONSTRAINT maintenance_commands_status_check CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'skipped'))
);

CREATE TABLE ingredient_categories (
    normalized_key text PRIMARY KEY,
    grocery_section text NOT NULL,
    confidence float NOT NULL DEFAULT 1.0,
    source text NOT NULL DEFAULT 'llm',
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT ingredient_categories_source_check CHECK (source IN ('llm', 'manual', 'keyword'))
);

CREATE TABLE household_food_overrides (
    id uuid PRIMARY KEY,
    revision text NOT NULL,
    food_id uuid,
    dictionary_revision text,
    fallback_key text,
    shopping_name text,
    grocery_section text,
    protected_fields text[] NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    document_revision text,
    document_sha256 text,
    presentation_sequence text NOT NULL,
    CONSTRAINT household_food_overrides_target_check CHECK (
        (food_id IS NOT NULL AND food_id <> '00000000-0000-0000-0000-000000000000'::uuid AND fallback_key IS NULL AND dictionary_revision IS NOT NULL AND document_revision IS NOT NULL AND document_sha256 IS NOT NULL AND document_sha256 ~ '^[a-f0-9]{64}$')
        OR (food_id IS NULL AND fallback_key IS NOT NULL AND btrim(fallback_key) <> '' AND dictionary_revision IS NULL AND document_revision IS NULL AND document_sha256 IS NULL)),
    CONSTRAINT household_food_overrides_sequence_check CHECK (presentation_sequence ~ '^[1-9][0-9]*$'),
    CONSTRAINT household_food_overrides_protection_check CHECK (cardinality(protected_fields) > 0 AND protected_fields <@ ARRAY['shoppingName','grocerySection']::text[]),
    CONSTRAINT household_food_overrides_chronology_check CHECK (updated_at >= created_at AND btrim(revision) <> '')
);
CREATE UNIQUE INDEX household_food_overrides_food_idx ON household_food_overrides(food_id) WHERE food_id IS NOT NULL;
CREATE UNIQUE INDEX household_food_overrides_fallback_idx ON household_food_overrides(fallback_key) WHERE fallback_key IS NOT NULL;
CREATE UNIQUE INDEX household_food_overrides_sequence_idx ON household_food_overrides(presentation_sequence);

CREATE INDEX idx_workflow_tasks_instance_id ON workflow_tasks (instance_id);
CREATE INDEX idx_calendar_events_date ON calendar_events (date);
CREATE INDEX idx_recipe_votes_family_member_id ON recipe_votes (family_member_id);
CREATE INDEX idx_recipe_votes_recipe_id ON recipe_votes (recipe_id);
CREATE INDEX idx_recipe_search_affinity_facts_generated_at ON recipe_search_affinity_facts (generated_at);
CREATE INDEX idx_recipes_added_by ON recipes (added_by) WHERE (added_by IS NOT NULL);
CREATE INDEX idx_recipes_created_at_desc ON recipes (created_at DESC);
CREATE INDEX idx_recipe_import_reports_status ON recipe_import_reports (status);
CREATE INDEX IF NOT EXISTS idx_recipes_cuisine_type ON recipes (cuisine_type) WHERE (cuisine_type IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_maintenance_commands_status_scheduled ON maintenance_commands (status, scheduled_for, created_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_commands_terminal_completed ON maintenance_commands (completed_at, id) WHERE status IN ('completed', 'skipped');

CREATE OR REPLACE VIEW vw_recipe_matches AS
SELECT recipe_id, count(recipe_id) AS vote_count
FROM recipe_votes
WHERE vote = 1
GROUP BY recipe_id;

CREATE OR REPLACE VIEW vw_discovery_recipes AS
SELECT r.id, r.name, r.cuisine_type, r.meal_types, r.description, r.structured_content, r.raw_metadata, r.image_count, r.total_time, r.is_vegetarian, r.last_cooked_date, r.created_at, r.finished_dish_index,
COALESCE(v.vote_count, 0) AS vote_count, r.supper_suitable, r.servings
FROM recipes r
LEFT JOIN (SELECT recipe_id, count(recipe_id) AS vote_count FROM recipe_votes WHERE vote = 1 GROUP BY recipe_id) v ON r.id = v.recipe_id
WHERE r.is_discoverable = true AND r.is_ready = true AND r.deleted_at IS NULL;

CREATE TABLE recovery_publication (
    id integer PRIMARY KEY CONSTRAINT recovery_publication_singleton CHECK (id = 1),
    operation_id uuid NOT NULL,
    snapshot_id uuid NOT NULL
);

CREATE OR REPLACE FUNCTION guard_structured_recipe_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.structured_content IS NOT NULL AND (
        NEW.structured_content IS NULL OR
        ((NEW.source_url IS DISTINCT FROM OLD.source_url OR
          NEW.raw_metadata IS DISTINCT FROM OLD.raw_metadata OR
          NEW.servings IS DISTINCT FROM OLD.servings OR
          NEW.structured_content IS DISTINCT FROM OLD.structured_content) AND
         NEW.structured_content->>'contentRevision' IS NOT DISTINCT FROM OLD.structured_content->>'contentRevision')
    ) THEN
        RAISE EXCEPTION 'Structured recipe content requires guarded publication' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER structured_recipe_content_guard BEFORE UPDATE ON recipes
    FOR EACH ROW EXECUTE FUNCTION guard_structured_recipe_content();

CREATE TABLE workflow_lifecycle_records (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('cleared', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

CREATE TABLE maintenance_command_lifecycle_records (
    id uuid NOT NULL,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('retention-started', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (id, disposition)
);

CREATE TABLE recipe_physical_deletions (
    recipe_id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('purge', 'delete', 'failed-capture')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    recipe_hash text NOT NULL,
    files_removed boolean,
    created_at timestamptz NOT NULL,
    files_delivered_at timestamptz,
    completed_at timestamptz,
    CONSTRAINT recipe_physical_deletions_receipt_check CHECK ((files_delivered_at IS NOT NULL OR files_removed IS NULL) AND (completed_at IS NULL OR files_delivered_at IS NOT NULL))
);

CREATE UNIQUE INDEX recipe_physical_deletions_operation_id_idx ON recipe_physical_deletions(operation_id);

CREATE TABLE hosting_occasions (
    id uuid PRIMARY KEY,
    schedule_entry_id uuid NULL REFERENCES calendar_events(id) ON DELETE SET NULL,
    supper_date date NOT NULL,
    status text NOT NULL CHECK (status IN ('open','chosen','cancelled')),
    version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX hosting_occasions_active_entry_idx ON hosting_occasions (schedule_entry_id) WHERE schedule_entry_id IS NOT NULL;
CREATE INDEX hosting_occasions_supper_date_idx ON hosting_occasions (supper_date DESC, created_at DESC);

CREATE TABLE hosting_guest_tokens (
    token_sha256 text PRIMARY KEY,
    occasion_id uuid NOT NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
    participant_id uuid NOT NULL
);

CREATE TABLE hosting_mutation_outcomes (
    id uuid PRIMARY KEY,
    occasion_id uuid NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
    input_hash text NOT NULL,
    outcome jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_batch_jobs (
    id uuid PRIMARY KEY,
    job_kind text NOT NULL,
    coalescing_profile text NOT NULL,
    model_id text NOT NULL,
    external_job_name text,
    input_file_name text,
    output_file_name text,
    status text NOT NULL,
    item_count integer DEFAULT 0 NOT NULL,
    succeeded_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    flush_after_utc timestamptz NOT NULL,
    submitted_at timestamptz,
    completed_at timestamptz,
    remote_cleaned_at timestamptz,
    error_message text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT ai_batch_jobs_job_kind_check CHECK (job_kind IN ('hero_image', 'embeddings', 'focus_classification')),
    CONSTRAINT ai_batch_jobs_coalescing_profile_check CHECK (coalescing_profile IN ('bulk', 'deferred_capture')),
    CONSTRAINT ai_batch_jobs_status_check CHECK (status IN ('collecting', 'submitting', 'submitted', 'running', 'succeeded', 'partially_succeeded', 'failed', 'cancelled', 'expired'))
);
CREATE INDEX idx_ai_batch_jobs_status_flush ON ai_batch_jobs (status, flush_after_utc);

CREATE TABLE ai_batch_job_items (
    id uuid PRIMARY KEY,
    batch_job_id uuid NOT NULL REFERENCES ai_batch_jobs(id) ON DELETE CASCADE,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    workflow_instance_id uuid REFERENCES workflow_instances(id) ON DELETE SET NULL,
    workflow_task_id uuid REFERENCES workflow_tasks(task_id) ON DELETE SET NULL,
    item_key text NOT NULL,
    source_fingerprint text,
    request_payload jsonb NOT NULL,
    status text NOT NULL,
    error_message text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT ai_batch_job_items_status_check CHECK (status IN ('queued', 'submitted', 'succeeded', 'failed', 'promoted_live', 'superseded'))
);
CREATE UNIQUE INDEX uq_ai_batch_job_items_job_key ON ai_batch_job_items (batch_job_id, item_key);
CREATE INDEX idx_ai_batch_job_items_recipe_status ON ai_batch_job_items (recipe_id, status);
CREATE INDEX idx_ai_batch_job_items_workflow ON ai_batch_job_items (workflow_instance_id);

CREATE TABLE agent_suggestions (
    agent_id character varying(64) NOT NULL,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    intent smallint NOT NULL,
    priority integer,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (agent_id, recipe_id),
    CONSTRAINT agent_suggestions_intent_priority_check CHECK (
        (intent = 0 AND priority IS NOT NULL) OR (intent IN (1, 2) AND priority IS NULL)
    )
);
CREATE INDEX idx_agent_suggestions_active ON agent_suggestions (expires_at, intent, priority, created_at, recipe_id);
