-- Original report repair commands are retained independently of mutable reports.
CREATE TABLE IF NOT EXISTS recipe_repair_intents (
    id uuid PRIMARY KEY,
    recipe_id uuid NOT NULL,
    payload jsonb NOT NULL,
    input_hash text NOT NULL,
    created_at timestamptz NOT NULL
);
ALTER TABLE IF EXISTS recipe_import_reports ADD COLUMN IF NOT EXISTS repair_intent_id uuid;

-- Retained original child commands; intentionally independent of prunable history.
-- Independent observations; never cascade with execution rows or backfill old attempts.
CREATE TABLE IF NOT EXISTS workflow_processor_attempts (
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
CREATE INDEX IF NOT EXISTS workflow_processor_attempts_task_idx ON workflow_processor_attempts (task_id, created_at, id);

CREATE TABLE IF NOT EXISTS workflow_reset_intents (
    id uuid PRIMARY KEY,
    task_id uuid NOT NULL,
    instance_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    applied_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS workflow_reset_intents_pending_task_idx ON workflow_reset_intents (task_id) WHERE applied_at IS NULL;
CREATE INDEX IF NOT EXISTS workflow_reset_intents_pending_order_idx ON workflow_reset_intents (created_at, id) WHERE applied_at IS NULL;

CREATE TABLE IF NOT EXISTS workflow_launch_intents (
    id uuid PRIMARY KEY,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_child_intents (
    id uuid PRIMARY KEY,
    parent_task_id uuid NOT NULL,
    request jsonb NOT NULL,
    request_hash text NOT NULL,
    prepared jsonb,
    prepared_hash text,
    accepted_at timestamptz,
    created_at timestamptz NOT NULL
);
ALTER TABLE IF EXISTS workflow_tasks ADD COLUMN IF NOT EXISTS child_launch_intent_id uuid;
ALTER TABLE IF EXISTS workflow_tasks ADD COLUMN IF NOT EXISTS reset_intent_id uuid;

-- Independent inert history survives workflow/task pruning and recipe cleanup.
CREATE TABLE IF NOT EXISTS workflow_lifecycle_records (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('cleared', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

-- Independent terminal command history; never executable recovery authority.
CREATE TABLE IF NOT EXISTS maintenance_command_lifecycle_records (
    id uuid NOT NULL,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('retention-started', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (id, disposition)
);

-- Independent physical intent precedes files; delivery and database removal have separate receipts.
CREATE TABLE IF NOT EXISTS recipe_physical_deletions (
    recipe_id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('purge', 'delete', 'failed-capture')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    recipe_hash text NOT NULL,
    files_removed boolean,
    created_at timestamptz NOT NULL,
    files_delivered_at timestamptz,
    completed_at timestamptz,
    CONSTRAINT recipe_physical_deletions_receipt_check CHECK ((files_delivered_at IS NOT NULL OR files_removed IS NULL) AND (completed_at IS NULL OR files_delivered_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS recipe_physical_deletions_operation_id_idx ON recipe_physical_deletions(operation_id);
