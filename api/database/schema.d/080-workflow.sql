-- Independent observations; never cascade with execution rows or backfill old attempts.
CREATE TABLE workflow_processor_attempts (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    outcome jsonb,
    outcome_hash text,
    observed_at timestamptz,
    created_at timestamptz NOT NULL,
    CONSTRAINT workflow_processor_attempts_outcome_check CHECK (
        (outcome IS NULL AND outcome_hash IS NULL AND observed_at IS NULL) OR
        (outcome IS NOT NULL AND outcome_hash IS NOT NULL AND observed_at IS NOT NULL))
);
CREATE INDEX workflow_processor_attempts_task_idx ON workflow_processor_attempts (task_id, created_at, id);

CREATE TABLE workflow_reset_intents (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    applied_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX workflow_reset_intents_pending_task_idx ON workflow_reset_intents (task_id) WHERE applied_at IS NULL;
CREATE INDEX workflow_reset_intents_pending_order_idx ON workflow_reset_intents (created_at, id) WHERE applied_at IS NULL;

CREATE TABLE workflow_launch_intents (
    id uuid PRIMARY KEY,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE workflow_child_intents (
    id uuid PRIMARY KEY,
    parent_task_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE workflow_tasks (
    task_id uuid PRIMARY KEY,
    instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
    task_name text DEFAULT '' NOT NULL,
    processor_name text NOT NULL,
    payload jsonb,
    status smallint NOT NULL,
    depends_on text[] NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    scheduled_at timestamptz,
    error_message text,
    stack_trace text,
    result jsonb,
    child_launch_intent_id uuid,
    reset_intent_id uuid,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);
