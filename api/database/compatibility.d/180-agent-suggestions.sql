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
