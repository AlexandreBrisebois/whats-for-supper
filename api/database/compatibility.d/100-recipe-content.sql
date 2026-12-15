ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_on date;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_at_utc timestamp with time zone;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS prepared_original_servings integer;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_plan_token text;
ALTER TABLE IF EXISTS calendar_events ADD COLUMN IF NOT EXISTS preparation_serving_version text;

DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS canonical_recipe_content_guard ON recipes;
        DROP TRIGGER IF EXISTS structured_recipe_content_guard ON recipes;
        DROP FUNCTION IF EXISTS guard_canonical_recipe_content();

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'recipes' AND column_name = 'canonical_content'
        ) AND NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'recipes' AND column_name = 'structured_content'
        ) THEN
            ALTER TABLE recipes RENAME COLUMN canonical_content TO structured_content;
        END IF;

        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS structured_content jsonb;
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS food_mapping_evidence jsonb;

        IF to_regclass('public.canonical_recipe_operations') IS NOT NULL
           AND to_regclass('public.structured_recipe_operations') IS NULL THEN
            ALTER TABLE canonical_recipe_operations RENAME TO structured_recipe_operations;
        END IF;

        IF to_regclass('public.structured_recipe_operations') IS NOT NULL THEN
            IF EXISTS (
                SELECT 1 FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public' AND t.relname = 'structured_recipe_operations'
                  AND c.conname = 'canonical_recipe_operations_pkey'
            ) AND NOT EXISTS (
                SELECT 1 FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public' AND t.relname = 'structured_recipe_operations'
                  AND c.conname = 'structured_recipe_operations_pkey'
            ) THEN
                ALTER TABLE structured_recipe_operations RENAME CONSTRAINT canonical_recipe_operations_pkey TO structured_recipe_operations_pkey;
            END IF;

            IF EXISTS (
                SELECT 1 FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public' AND t.relname = 'structured_recipe_operations'
                  AND c.conname = 'canonical_recipe_operations_recipe_id_fkey'
            ) AND NOT EXISTS (
                SELECT 1 FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public' AND t.relname = 'structured_recipe_operations'
                  AND c.conname = 'structured_recipe_operations_recipe_id_fkey'
            ) THEN
                ALTER TABLE structured_recipe_operations RENAME CONSTRAINT canonical_recipe_operations_recipe_id_fkey TO structured_recipe_operations_recipe_id_fkey;
            END IF;
        END IF;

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

DROP FUNCTION IF EXISTS guard_canonical_recipe_content();

CREATE OR REPLACE FUNCTION guard_structured_recipe_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.structured_content IS NOT NULL AND (
        NEW.structured_content IS NULL OR
        ((NEW.source_url IS DISTINCT FROM OLD.source_url OR
          NEW.raw_metadata IS DISTINCT FROM OLD.raw_metadata OR
          NEW.ingredients IS DISTINCT FROM OLD.ingredients OR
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
