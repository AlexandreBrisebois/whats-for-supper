-- Additive explicit preparation metadata; legacy Cooked rows deliberately remain null.
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_on date;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_at_utc timestamp with time zone;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_original_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_plan_token text;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_serving_version text;

-- Additive storage for structured recipe content and edit operations.
DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS canonical_content jsonb;
        -- Additive evidence storage; no mapping adoption or existing-row rewrite.
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS food_mapping_evidence jsonb;
        CREATE TABLE IF NOT EXISTS canonical_recipe_operations (
            recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
            operation_id uuid NOT NULL,
            input_hash text NOT NULL,
            result jsonb NOT NULL,
            created_at timestamptz NOT NULL,
            PRIMARY KEY (recipe_id, operation_id)
        );
        -- Original authority is nullable; historical operations remain unqualified.
        ALTER TABLE canonical_recipe_operations ADD COLUMN IF NOT EXISTS original_request text;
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

-- Prevent legacy semantic writers (including raw SQL jobs) from replacing
-- structured recipe content without a new coherent content revision.
CREATE OR REPLACE FUNCTION guard_canonical_recipe_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.canonical_content IS NOT NULL AND (
        NEW.canonical_content IS NULL OR
        ((NEW.source_url IS DISTINCT FROM OLD.source_url OR
          NEW.raw_metadata IS DISTINCT FROM OLD.raw_metadata OR
          NEW.ingredients IS DISTINCT FROM OLD.ingredients OR
          NEW.servings IS DISTINCT FROM OLD.servings OR
          NEW.canonical_content IS DISTINCT FROM OLD.canonical_content) AND
         NEW.canonical_content->>'contentRevision' IS NOT DISTINCT FROM OLD.canonical_content->>'contentRevision')
    ) THEN
        RAISE EXCEPTION 'Canonical recipe content requires guarded publication' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS canonical_recipe_content_guard ON recipes;
        CREATE TRIGGER canonical_recipe_content_guard BEFORE UPDATE ON recipes
            FOR EACH ROW EXECUTE FUNCTION guard_canonical_recipe_content();
    END IF;
END $$;
