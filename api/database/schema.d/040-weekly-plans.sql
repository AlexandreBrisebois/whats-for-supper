CREATE TABLE supper_servings (
    date date PRIMARY KEY,
    override_servings integer,
    inherited_servings integer,
    version uuid NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    CONSTRAINT supper_servings_override_positive CHECK (override_servings IS NULL OR override_servings > 0),
    CONSTRAINT supper_servings_inherited_positive CHECK (inherited_servings IS NULL OR inherited_servings > 0)
);

CREATE TABLE schedule_revision_state (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS weekly_plans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    week_start_date date UNIQUE NOT NULL,
    status smallint NOT NULL DEFAULT 0, -- 0=Draft, 1=VotingOpen, 2=Locked
    voting_round_id uuid,
    last_closed_round_id uuid,
    requires_round_identity boolean NOT NULL DEFAULT false,
    notified_at timestamptz,
    grocery_state jsonb NOT NULL DEFAULT '{}'::jsonb,
    grocery_items jsonb NOT NULL DEFAULT '[]'::jsonb,
    grocery_checked_demand_baselines jsonb NOT NULL DEFAULT jsonb_build_object(),
    grocery_demand_evidence jsonb NOT NULL DEFAULT jsonb_build_object(),
    grocery_list_version text NOT NULL DEFAULT '1',
    serving_input_version text,
    serving_applied_version text,
    serving_refresh_status text,
    serving_refresh_workflow_id uuid,
    grocery_reset_summary_version text,

    created_at timestamptz DEFAULT now() NOT NULL
);
