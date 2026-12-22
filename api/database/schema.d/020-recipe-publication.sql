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
