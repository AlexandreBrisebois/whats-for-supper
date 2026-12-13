-- Phase 3 dietary separation is intentionally irreversible: these stores contain
-- retired nutritional interpretation only. The dependency order keeps the
-- discovery view valid while psqldef reconciles the final schema.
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

-- Retire recipes.category: backfill empty/null meal_types from valid category values
-- (mapping 'Dinner' case-insensitively to 'Supper') before dropping the legacy
-- discovery index, rebuilding vw_discovery_recipes, and dropping the column.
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

        IF to_regclass('public.recipe_votes') IS NOT NULL THEN
            CREATE OR REPLACE VIEW public.vw_discovery_recipes AS
            SELECT r.id, r.name, r.cuisine_type, r.meal_types, r.description, r.ingredients, r.image_count, r.total_time, r.is_vegetarian, r.last_cooked_date, r.created_at, r.finished_dish_index,
            COALESCE(v.vote_count, 0) AS vote_count, r.supper_suitable, r.servings
            FROM public.recipes r
            LEFT JOIN (SELECT recipe_id, count(recipe_id) AS vote_count FROM public.recipe_votes WHERE vote = 1 GROUP BY recipe_id) v ON r.id = v.recipe_id
            WHERE r.is_discoverable = true AND r.is_ready = true AND r.deleted_at IS NULL;
        END IF;
    END IF;
END
$$;

COMMIT;
