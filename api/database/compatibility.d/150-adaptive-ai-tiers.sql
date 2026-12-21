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
