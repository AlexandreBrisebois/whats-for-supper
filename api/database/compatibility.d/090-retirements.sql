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
