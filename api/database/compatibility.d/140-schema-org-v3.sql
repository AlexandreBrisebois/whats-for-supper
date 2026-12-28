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
