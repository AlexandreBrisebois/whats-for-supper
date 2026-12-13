CREATE TABLE family_settings (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key         text UNIQUE NOT NULL,
    value       jsonb NOT NULL,
    updated_at  timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE feature_flag_overrides (
    member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
    flag_key text NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (member_id, flag_key)
);

CREATE TABLE IF NOT EXISTS maintenance_commands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    command_type text NOT NULL,
    status text NOT NULL,
    payload jsonb NOT NULL,
    result jsonb,
    child_launch_intent_id uuid,
    attempts integer DEFAULT 0 NOT NULL,
    requested_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    scheduled_for timestamptz,
    started_at timestamptz,
    completed_at timestamptz,
    last_error text,
    CONSTRAINT maintenance_commands_status_check CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'skipped'))
);
