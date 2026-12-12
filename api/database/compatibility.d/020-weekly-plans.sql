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
-- Empty means no acknowledged baseline; never infer one from current demand.
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_checked_demand_baselines jsonb NOT NULL DEFAULT jsonb_build_object();
-- Observation membership is not saved ingredient-row lineage. Missing historical
-- evidence remains unknown and is never reconstructed from disclosure recipe IDs.
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_demand_evidence jsonb NOT NULL DEFAULT jsonb_build_object();
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_input_version text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_applied_version text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_refresh_status text;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS serving_refresh_workflow_id uuid;
ALTER TABLE weekly_plans ADD COLUMN IF NOT EXISTS grocery_reset_summary_version text;
END IF;
END $$;

-- Add the nullable projection before application rollout; data backfill is explicit.
DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS servings integer;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'recipes'::regclass AND conname = 'recipes_servings_check') THEN
            ALTER TABLE recipes ADD CONSTRAINT recipes_servings_check CHECK (servings IS NULL OR servings > 0);
        END IF;
    END IF;
END $$;
