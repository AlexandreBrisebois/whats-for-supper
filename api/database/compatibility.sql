CREATE EXTENSION IF NOT EXISTS pg_trgm;

BEGIN;

ALTER TABLE IF EXISTS workflow_instances ADD COLUMN IF NOT EXISTS recipe_publication_capture jsonb;

CREATE TABLE IF NOT EXISTS supper_servings (
    date date PRIMARY KEY,
    override_servings integer,
    inherited_servings integer,
    version uuid NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    CONSTRAINT supper_servings_override_positive CHECK (override_servings IS NULL OR override_servings > 0),
    CONSTRAINT supper_servings_inherited_positive CHECK (inherited_servings IS NULL OR inherited_servings > 0)
);

DO $$ BEGIN
IF to_regclass('public.weekly_plans') IS NOT NULL THEN
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_checked_demand_baselines jsonb NOT NULL DEFAULT jsonb_build_object();
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_demand_evidence jsonb NOT NULL DEFAULT jsonb_build_object();
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_input_version text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_applied_version text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_refresh_status text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_refresh_workflow_id uuid;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_reset_summary_version text;
END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS servings integer;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'recipes'::regclass AND conname = 'recipes_servings_check') THEN
            ALTER TABLE recipes ADD CONSTRAINT recipes_servings_check CHECK (servings IS NULL OR servings > 0);
        END IF;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS grocery_extra_occurrences (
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
ALTER TABLE grocery_extra_occurrences ADD COLUMN IF NOT EXISTS creation_name text;
CREATE INDEX IF NOT EXISTS idx_grocery_extra_occurrences_week ON grocery_extra_occurrences (week_start_date);
CREATE INDEX IF NOT EXISTS idx_grocery_extra_occurrences_normalized ON grocery_extra_occurrences (normalized_key);

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS rotation_human_off boolean NOT NULL DEFAULT false;
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS rotation_source text NOT NULL DEFAULT 'Unknown';
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS cooked_suppressed boolean NOT NULL DEFAULT false;
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS supper_suitable boolean;
        CREATE TABLE IF NOT EXISTS weekly_household_interest (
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
        CREATE TABLE IF NOT EXISTS voting_round_state (
            id integer PRIMARY KEY CHECK (id = 1), round_id uuid NOT NULL,
            week_start_date date, history_generation uuid NOT NULL,
            requires_round_identity boolean NOT NULL DEFAULT false
        );
    END IF;
    IF to_regclass('public.weekly_plans') IS NOT NULL THEN
        ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS voting_round_id uuid;
        ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS last_closed_round_id uuid;
        ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS requires_round_identity boolean NOT NULL DEFAULT false;
    END IF;
    IF to_regclass('public.recipe_search_affinity_facts') IS NOT NULL THEN
        ALTER TABLE recipe_search_affinity_facts ADD COLUMN IF NOT EXISTS live_vote_contribution integer;
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.calendar_events') IS NOT NULL THEN
        ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS non_cooking_kind text;
        ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS non_cooking_label text;
        IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'
            AND conrelid = 'calendar_events'::regclass
            AND (
                pg_get_constraintdef(oid) LIKE '%recipe_id%'
                OR (
                    obj_description(oid, 'pg_constraint') IS DISTINCT FROM 'wfs-non-cooking-optional-notes-v1'
                    AND col_description(conrelid, (SELECT attnum FROM pg_attribute WHERE attrelid = conrelid AND attname = 'non_cooking_label')) IS DISTINCT FROM 'wfs-non-cooking-optional-notes-v1'
                )
            )) THEN
            ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_non_cooking_check;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check' AND conrelid = 'calendar_events'::regclass) THEN
            ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_non_cooking_check CHECK ((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out') AND (non_cooking_label IS NULL OR (char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))) OR (non_cooking_kind = 'mystery' AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))));
        END IF;
        COMMENT ON COLUMN calendar_events.non_cooking_label IS 'wfs-non-cooking-optional-notes-v1';
        COMMENT ON CONSTRAINT calendar_events_non_cooking_check ON calendar_events IS NULL;
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.family_members') IS NOT NULL THEN
        ALTER TABLE family_members ALTER COLUMN browse_view_mode SET DEFAULT 'list';
        ALTER TABLE family_members ADD COLUMN IF NOT EXISTS browse_sort_mode text DEFAULT 'alphabetical' NOT NULL;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'family_members_browse_sort_mode_check' AND conrelid = 'family_members'::regclass) THEN
            ALTER TABLE family_members ADD CONSTRAINT family_members_browse_sort_mode_check CHECK (browse_sort_mode IN ('alphabetical', 'smart'));
        END IF;
        ALTER TABLE family_members ADD COLUMN IF NOT EXISTS cooking_view_mode text;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'family_members_cooking_view_mode_check' AND conrelid = 'family_members'::regclass) THEN
            ALTER TABLE family_members ADD CONSTRAINT family_members_cooking_view_mode_check CHECK (cooking_view_mode IS NULL OR cooking_view_mode IN ('step-by-step', 'all-steps'));
        END IF;
        ALTER TABLE family_members ADD COLUMN IF NOT EXISTS contrast_mode text;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CK_family_members_contrast_mode' AND conrelid = 'family_members'::regclass) THEN
            ALTER TABLE family_members ADD CONSTRAINT "CK_family_members_contrast_mode" CHECK (contrast_mode IS NULL OR contrast_mode IN ('standard', 'high'));
        END IF;
        CREATE TABLE IF NOT EXISTS feature_flag_overrides (
            member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
            flag_key text NOT NULL,
            enabled boolean NOT NULL,
            updated_at timestamptz DEFAULT now() NOT NULL,
            PRIMARY KEY (member_id, flag_key)
        );
        DELETE FROM feature_flag_overrides
        WHERE flag_key = 'planner-hold-to-move'
           OR flag_key = 'preview-pdf-recipe-import'
           OR flag_key = 'single-page-recipe-steps';
        CREATE UNIQUE INDEX IF NOT EXISTS family_members_trimmed_lower_name_idx ON family_members (lower(trim(name)));
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        IF col_description('public.recipes'::regclass, (
            SELECT attnum FROM pg_attribute
            WHERE attrelid = 'public.recipes'::regclass AND attname = 'is_vegetarian'
        )) IS DISTINCT FROM 'wfs-vegetarian-classification-nullable-v1' THEN
            ALTER TABLE public.recipes
                ALTER COLUMN is_vegetarian DROP NOT NULL;

            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'recipes'
                  AND column_name = 'vegetarian_classification_version'
            ) THEN
                UPDATE public.recipes
                SET is_vegetarian = NULL
                WHERE vegetarian_classification_version IS NULL;
            ELSE
                UPDATE public.recipes SET is_vegetarian = NULL;
            END IF;

            COMMENT ON COLUMN public.recipes.is_vegetarian IS 'wfs-vegetarian-classification-nullable-v1';
        END IF;

        ALTER TABLE public.recipes
            DROP COLUMN IF EXISTS vegetarian_classification_version,
            DROP COLUMN IF EXISTS vegetarian_classified_at,
            DROP COLUMN IF EXISTS vegetarian_classification_failed_at,
            DROP COLUMN IF EXISTS vegetarian_classification_failure_reason;
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS recipe_search_filter_state (
    id integer PRIMARY KEY CHECK (id = 1),
    generated_at timestamptz NOT NULL,
    cuisine_payload jsonb NOT NULL
);

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS recipe_search_affinity_facts (
            recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
            affinity integer NOT NULL,
            last_cooked_on date,
            generated_at timestamptz NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_recipe_search_affinity_facts_generated_at
            ON recipe_search_affinity_facts (generated_at);
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.recipe_search_documents') IS NOT NULL THEN
        ALTER TABLE public.recipe_search_documents
            ADD COLUMN IF NOT EXISTS embedding_status text NOT NULL DEFAULT 'pending',
            ADD COLUMN IF NOT EXISTS embedding_fingerprint text;
        ALTER TABLE public.recipe_search_documents
            ALTER COLUMN schema_version SET DEFAULT 2;
        UPDATE public.recipe_search_documents
        SET embedding_status = CASE WHEN embedding_json IS NULL THEN 'pending' ELSE 'pending' END,
            embedding_fingerprint = NULL
        WHERE embedding_fingerprint IS NULL;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CK_recipe_search_documents_index_status') THEN
            ALTER TABLE public.recipe_search_documents ADD CONSTRAINT "CK_recipe_search_documents_index_status" CHECK (index_status IN ('pending', 'indexing', 'ready', 'failed'));
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CK_recipe_search_documents_embedding_status') THEN
            ALTER TABLE public.recipe_search_documents ADD CONSTRAINT "CK_recipe_search_documents_embedding_status" CHECK (embedding_status IN ('pending', 'indexing', 'ready', 'failed'));
        END IF;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.recipe_import_reports') IS NULL THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.recipe_import_reports'::regclass
          AND conname IN (
              'recipe_import_reports_reasons_nonempty_check',
              'recipe_import_reports_reasons_allowed_check',
              'recipe_import_reports_reasons_unique_check'
          )
    ) THEN
        ALTER TABLE public.recipe_import_reports
            DROP CONSTRAINT IF EXISTS recipe_import_reports_reasons_nonempty_check,
            DROP CONSTRAINT IF EXISTS recipe_import_reports_reasons_allowed_check,
            DROP CONSTRAINT IF EXISTS recipe_import_reports_reasons_unique_check;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.recipe_import_reports'::regclass
          AND conname = 'recipe_import_reports_reasons_check'
          AND pg_get_constraintdef(oid) NOT LIKE '%duplicate%'
    ) THEN
        ALTER TABLE public.recipe_import_reports
            DROP CONSTRAINT recipe_import_reports_reasons_check;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.recipe_import_reports'::regclass
          AND conname = 'recipe_import_reports_reasons_check'
    ) THEN
        ALTER TABLE public.recipe_import_reports
            ADD CONSTRAINT recipe_import_reports_reasons_check CHECK (
                cardinality(reasons) > 0
                AND reasons <@ ARRAY['ingredients', 'steps', 'duplicate']::text[]
                AND cardinality(array_positions(reasons, 'ingredients'::text)) <= 1
                AND cardinality(array_positions(reasons, 'steps'::text)) <= 1
                AND cardinality(array_positions(reasons, 'duplicate'::text)) <= 1
            );
    END IF;
END
$$;

DROP VIEW IF EXISTS public.vw_discovery_recipes;
DROP TABLE IF EXISTS public.health_events;
DROP TABLE IF EXISTS public.health_recipe_profiles;
DROP TABLE IF EXISTS public.health_week_summaries;

DO $$
BEGIN
    IF to_regclass('public.maintenance_commands') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_maintenance_commands_terminal_completed
            ON public.maintenance_commands (completed_at, id)
            WHERE status IN ('completed', 'skipped');
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE public.recipes
            DROP COLUMN IF EXISTS is_healthy_choice,
            DROP COLUMN IF EXISTS dietary_profile;
    END IF;

    IF to_regclass('public.weekly_plans') IS NOT NULL THEN
        ALTER TABLE public.weekly_plans
            DROP COLUMN IF EXISTS balance_summary;
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'recipes'
              AND column_name = 'category'
        ) THEN
            UPDATE public.recipes
            SET meal_types = ARRAY[
                CASE lower(btrim(category))
                    WHEN 'dinner' THEN 'Supper'
                    WHEN 'supper' THEN 'Supper'
                    WHEN 'breakfast' THEN 'Breakfast'
                    WHEN 'brunch' THEN 'Brunch'
                    WHEN 'snack' THEN 'Snack'
                    WHEN 'lunch' THEN 'Lunch'
                    WHEN 'sides' THEN 'Sides'
                    WHEN 'dessert' THEN 'Dessert'
                    WHEN 'appetizer' THEN 'Appetizer'
                    WHEN 'beverage' THEN 'Beverage'
                END
            ]::text[]
            WHERE category IS NOT NULL
              AND (meal_types IS NULL OR cardinality(meal_types) = 0)
              AND lower(btrim(category)) IN (
                  'dinner', 'supper', 'breakfast', 'brunch',
                  'snack', 'lunch', 'sides', 'dessert', 'appetizer', 'beverage'
              );
        END IF;

        DROP VIEW IF EXISTS public.vw_discovery_recipes;
        DROP INDEX IF EXISTS public.idx_recipes_discovery_lookup;
        ALTER TABLE public.recipes DROP COLUMN IF EXISTS category;
    END IF;
END
$$;

COMMIT;

ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_on date;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_at_utc timestamp with time zone;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_original_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_plan_token text;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_serving_version text;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS structured_recipe_content_guard ON recipes;

        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS structured_content jsonb;
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS food_mapping_evidence jsonb;

        CREATE TABLE IF NOT EXISTS structured_recipe_operations (
            recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
            operation_id uuid NOT NULL,
            input_hash text NOT NULL,
            result jsonb NOT NULL,
            created_at timestamptz NOT NULL,
            PRIMARY KEY (recipe_id, operation_id)
        );
        ALTER TABLE structured_recipe_operations ADD COLUMN IF NOT EXISTS original_request text;
        CREATE TABLE IF NOT EXISTS recipe_file_publications (
            recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
            operation_id uuid NOT NULL,
            input_hash text NOT NULL,
            payload jsonb NOT NULL,
            result_hash text NOT NULL,
            delivered boolean NOT NULL DEFAULT false,
            created_at timestamptz NOT NULL,
            PRIMARY KEY (recipe_id, operation_id)
        );
    END IF;
END $$;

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
DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS structured_recipe_content_guard ON recipes;
        CREATE TRIGGER structured_recipe_content_guard BEFORE UPDATE ON recipes
            FOR EACH ROW EXECUTE FUNCTION guard_structured_recipe_content();
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS recipe_repair_intents (
    id uuid PRIMARY KEY,
    recipe_id uuid NOT NULL,
    payload jsonb NOT NULL,
    input_hash text NOT NULL,
    created_at timestamptz NOT NULL
);
ALTER TABLE IF EXISTS recipe_import_reports ADD COLUMN IF NOT EXISTS repair_intent_id uuid;

CREATE TABLE IF NOT EXISTS workflow_processor_attempts (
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
CREATE INDEX IF NOT EXISTS workflow_processor_attempts_task_idx ON workflow_processor_attempts (task_id, created_at, id);

CREATE TABLE IF NOT EXISTS workflow_reset_intents (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    applied_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS workflow_reset_intents_pending_task_idx ON workflow_reset_intents (task_id) WHERE applied_at IS NULL;
CREATE INDEX IF NOT EXISTS workflow_reset_intents_pending_order_idx ON workflow_reset_intents (created_at, id) WHERE applied_at IS NULL;

CREATE TABLE IF NOT EXISTS workflow_launch_intents (
    id uuid PRIMARY KEY,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_child_intents (
    id uuid PRIMARY KEY,
    parent_task_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);
ALTER TABLE IF EXISTS workflow_tasks ADD COLUMN IF NOT EXISTS child_launch_intent_id uuid;
ALTER TABLE IF EXISTS workflow_tasks ADD COLUMN IF NOT EXISTS reset_intent_id uuid;

CREATE TABLE IF NOT EXISTS workflow_lifecycle_records (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('cleared', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_command_lifecycle_records (
    id uuid NOT NULL,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('retention-started', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (id, disposition)
);

CREATE TABLE IF NOT EXISTS recipe_physical_deletions (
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

CREATE UNIQUE INDEX IF NOT EXISTS recipe_physical_deletions_operation_id_idx ON recipe_physical_deletions(operation_id);

CREATE TABLE IF NOT EXISTS household_food_overrides (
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
CREATE UNIQUE INDEX IF NOT EXISTS household_food_overrides_food_idx ON household_food_overrides(food_id) WHERE food_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS household_food_overrides_fallback_idx ON household_food_overrides(fallback_key) WHERE fallback_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS household_food_overrides_sequence_idx ON household_food_overrides(presentation_sequence);

CREATE TABLE IF NOT EXISTS schedule_revision_state (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    revision bigint NOT NULL DEFAULT 0
);
INSERT INTO schedule_revision_state (id, revision) VALUES (1, 0) ON CONFLICT DO NOTHING;

DO $$
BEGIN
    IF to_regclass('public.calendar_events') IS NOT NULL AND to_regclass('public.recipes') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS supper_dishes (
            occurrence_id   uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
            recipe_id       uuid NOT NULL REFERENCES recipes(id),
            role            text NOT NULL CHECK (role IN ('main','side','dessert','appetizer','beverage')),
            position        smallint NOT NULL,
            prepared_on     date,
            prepared_at_utc timestamptz,
            PRIMARY KEY (occurrence_id, recipe_id),
            CONSTRAINT supper_dishes_prepared_pair_check CHECK ((prepared_on IS NULL AND prepared_at_utc IS NULL) OR (prepared_on IS NOT NULL AND prepared_at_utc IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS supper_dishes_recipe_id_idx ON supper_dishes (recipe_id);

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'recipe_id'
        ) THEN
            DELETE FROM supper_dishes sd
            USING calendar_events ce
            WHERE sd.occurrence_id = ce.id
              AND ce.recipe_id IS NULL;

            DELETE FROM supper_dishes sd
            USING calendar_events ce
            WHERE sd.occurrence_id = ce.id
              AND ce.recipe_id IS NOT NULL
              AND sd.position = 0
              AND sd.recipe_id <> ce.recipe_id;

            INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position, prepared_on, prepared_at_utc)
            SELECT
                ce.id,
                ce.recipe_id,
                CASE
                    WHEN 'Sides' = ANY(r.meal_types) THEN 'side'
                    WHEN 'Dessert' = ANY(r.meal_types) THEN 'dessert'
                    WHEN 'Appetizer' = ANY(r.meal_types) THEN 'appetizer'
                    WHEN 'Beverage' = ANY(r.meal_types) THEN 'beverage'
                    ELSE 'main'
                END,
                0,
                CASE WHEN ce.prepared_on IS NOT NULL AND ce.prepared_at_utc IS NOT NULL THEN ce.prepared_on ELSE NULL END,
                CASE WHEN ce.prepared_on IS NOT NULL AND ce.prepared_at_utc IS NOT NULL THEN ce.prepared_at_utc ELSE NULL END
            FROM calendar_events ce
            JOIN recipes r ON r.id = ce.recipe_id
            WHERE ce.recipe_id IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM supper_dishes sd
                  WHERE sd.occurrence_id = ce.id
                    AND sd.recipe_id = ce.recipe_id
                    AND sd.position = 0
              )
            ON CONFLICT (occurrence_id, recipe_id) DO UPDATE
            SET position = 0,
                prepared_on = COALESCE(supper_dishes.prepared_on, EXCLUDED.prepared_on),
                prepared_at_utc = COALESCE(supper_dishes.prepared_at_utc, EXCLUDED.prepared_at_utc);

            UPDATE supper_dishes sd
            SET prepared_on = ce.prepared_on,
                prepared_at_utc = ce.prepared_at_utc
            FROM calendar_events ce
            WHERE sd.occurrence_id = ce.id
              AND sd.recipe_id = ce.recipe_id
              AND ce.prepared_on IS NOT NULL
              AND ce.prepared_at_utc IS NOT NULL
              AND sd.prepared_on IS NULL;
        END IF;
    END IF;
END
$$;

-- supper_dishes_pre_drop_guard:start
DO $$
BEGIN
    IF to_regclass('public.calendar_events') IS NOT NULL AND to_regclass('public.supper_dishes') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'recipe_id'
        ) THEN
            IF EXISTS (
                SELECT 1 FROM calendar_events ce
                WHERE ce.recipe_id IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM supper_dishes sd WHERE sd.occurrence_id = ce.id)
            ) THEN
                RAISE EXCEPTION 'Cannot drop calendar_events.recipe_id: un-backfilled calendar_events row lacks supper_dishes.';
            END IF;
        END IF;

        IF EXISTS (
            SELECT 1 FROM calendar_events ce
            WHERE ce.non_cooking_kind IS NOT NULL
              AND EXISTS (SELECT 1 FROM supper_dishes sd WHERE sd.occurrence_id = ce.id)
        ) THEN
            RAISE EXCEPTION 'Cannot drop calendar_events.recipe_id: non-cooking calendar_events row has supper_dishes.';
        END IF;
    END IF;
END
$$;
-- supper_dishes_pre_drop_guard:end

DO $$
BEGIN
    IF to_regclass('public.calendar_events') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'calendar_events_non_cooking_check'
              AND conrelid = 'calendar_events'::regclass
              AND pg_get_constraintdef(oid) LIKE '%recipe_id%'
        ) THEN
            ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_non_cooking_check;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'calendar_events_non_cooking_check'
              AND conrelid = 'calendar_events'::regclass
        ) THEN
            ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_non_cooking_check CHECK ((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out') AND (non_cooking_label IS NULL OR (char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))) OR (non_cooking_kind = 'mystery' AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))));
        END IF;

        COMMENT ON COLUMN calendar_events.non_cooking_label IS 'wfs-non-cooking-optional-notes-v1';
        COMMENT ON CONSTRAINT calendar_events_non_cooking_check ON calendar_events IS NULL;

        DROP INDEX IF EXISTS idx_calendar_events_recipe_id;
        ALTER TABLE calendar_events DROP COLUMN IF EXISTS recipe_id;
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.calendar_events') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS hosting_occasions (
            id uuid PRIMARY KEY,
            schedule_entry_id uuid NULL REFERENCES calendar_events(id) ON DELETE SET NULL,
            supper_date date NOT NULL,
            status text NOT NULL CHECK (status IN ('open','chosen','cancelled')),
            version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
            document jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS hosting_occasions_active_entry_idx ON hosting_occasions (schedule_entry_id) WHERE schedule_entry_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS hosting_occasions_supper_date_idx ON hosting_occasions (supper_date DESC, created_at DESC);

        CREATE TABLE IF NOT EXISTS hosting_guest_tokens (
            token_sha256 text PRIMARY KEY,
            occasion_id uuid NOT NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
            participant_id uuid NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hosting_mutation_outcomes (
            id uuid PRIMARY KEY,
            occasion_id uuid NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
            input_hash text NOT NULL,
            outcome jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        );
    END IF;
END
$$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes
            ADD COLUMN IF NOT EXISTS content_schema_version integer NOT NULL DEFAULT 3,
            ADD COLUMN IF NOT EXISTS in_language text,
            ADD COLUMN IF NOT EXISTS prep_time text,
            ADD COLUMN IF NOT EXISTS cook_time text;

        ALTER TABLE recipes
            ALTER COLUMN content_schema_version SET DEFAULT 3;

        IF EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'recipes'
              AND c.conname = 'recipes_content_schema_version_check'
        ) THEN
            ALTER TABLE recipes DROP CONSTRAINT recipes_content_schema_version_check;
        END IF;

        ALTER TABLE recipes
            ADD CONSTRAINT recipes_content_schema_version_check
            CHECK (content_schema_version = 3);

        DROP VIEW IF EXISTS public.vw_discovery_recipes;
        ALTER TABLE public.recipes DROP COLUMN IF EXISTS ingredients;

        IF to_regclass('public.recipe_votes') IS NOT NULL THEN
            CREATE OR REPLACE VIEW public.vw_discovery_recipes AS
            SELECT r.id, r.name, r.cuisine_type, r.meal_types, r.description, r.structured_content, r.raw_metadata, r.image_count, r.total_time, r.is_vegetarian, r.last_cooked_date, r.created_at, r.finished_dish_index,
            COALESCE(v.vote_count, 0) AS vote_count, r.supper_suitable, r.servings
            FROM public.recipes r
            LEFT JOIN (SELECT recipe_id, count(recipe_id) AS vote_count FROM public.recipe_votes WHERE vote = 1 GROUP BY recipe_id) v ON r.id = v.recipe_id
            WHERE r.is_discoverable = true AND r.is_ready = true AND r.deleted_at IS NULL;
        END IF;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'recipes' AND column_name = 'hero_source'
        ) THEN
            ALTER TABLE recipes
                ADD COLUMN hero_source text NOT NULL DEFAULT 'none';
            UPDATE recipes
                SET hero_source = 'ai'
                WHERE is_ready = TRUE AND hero_source = 'none';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'recipes'
              AND c.conname = 'recipes_hero_source_check'
        ) THEN
            ALTER TABLE recipes
                ADD CONSTRAINT recipes_hero_source_check
                CHECK (hero_source IN ('none', 'user', 'ai'));
        END IF;
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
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
    END IF;

    IF to_regclass('public.recipe_import_reports') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'recipe_import_reports'
              AND c.conname = 'recipe_import_reports_status_check'
        ) THEN
            ALTER TABLE recipe_import_reports DROP CONSTRAINT recipe_import_reports_status_check;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'recipe_import_reports'
              AND c.conname = 'recipe_import_reports_status_check'
        ) THEN
            ALTER TABLE recipe_import_reports
                ADD CONSTRAINT recipe_import_reports_status_check
                CHECK (status IN ('reported', 'reimporting', 'reimport_failed', 'ready_to_review', 'duplicate_detected'));
        END IF;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS focuses text[];
    END IF;

    IF to_regclass('public.ai_batch_jobs') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'ai_batch_jobs'
              AND c.conname = 'ai_batch_jobs_job_kind_check'
        ) THEN
            ALTER TABLE ai_batch_jobs DROP CONSTRAINT ai_batch_jobs_job_kind_check;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'ai_batch_jobs'
              AND c.conname = 'ai_batch_jobs_job_kind_check'
        ) THEN
            ALTER TABLE ai_batch_jobs
                ADD CONSTRAINT ai_batch_jobs_job_kind_check
                CHECK (job_kind IN ('hero_image', 'embeddings', 'focus_classification'));
        END IF;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        CREATE TABLE IF NOT EXISTS agent_suggestions (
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
        CREATE INDEX IF NOT EXISTS idx_agent_suggestions_active ON agent_suggestions (expires_at, intent, priority, created_at, recipe_id);
    END IF;
END $$;
