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
