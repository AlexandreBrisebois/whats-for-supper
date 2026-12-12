CREATE TABLE ingredient_categories (
    normalized_key text PRIMARY KEY,
    grocery_section text NOT NULL,
    confidence float NOT NULL DEFAULT 1.0,
    -- source values: 'llm' | 'manual' | 'keyword'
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
