CREATE TABLE IF NOT EXISTS schedule_revision_state (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    revision bigint NOT NULL DEFAULT 0
);
INSERT INTO schedule_revision_state (id, revision) VALUES (1, 0) ON CONFLICT DO NOTHING;

-- Multi-dish supper storage, idempotent backfill while recipe_id exists, pre-drop guard, and retirement of calendar_events.recipe_id.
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
            -- Remove stale dishes when calendar_events.recipe_id became NULL.
            DELETE FROM supper_dishes sd
            USING calendar_events ce
            WHERE sd.occurrence_id = ce.id
              AND ce.recipe_id IS NULL;

            -- Reconcile headline (position = 0) when missing or when calendar_events.recipe_id changed during a pre-dish rollback.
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

            -- Sync explicit preparation pair onto matching dish if pre-dish code completed it while dish row existed.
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
