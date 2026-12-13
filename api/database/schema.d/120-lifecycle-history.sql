-- Independent inert history survives workflow/task pruning and recipe cleanup.
CREATE TABLE workflow_lifecycle_records (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('cleared', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL
);

-- Independent terminal command history; never executable recovery authority.
CREATE TABLE maintenance_command_lifecycle_records (
    id uuid NOT NULL,
    operation_id uuid NOT NULL,
    disposition text NOT NULL CHECK (disposition IN ('retention-started', 'pruned')),
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (id, disposition)
);

-- Independent physical intent precedes files; delivery and database removal have separate receipts.
CREATE TABLE recipe_physical_deletions (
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

CREATE UNIQUE INDEX recipe_physical_deletions_operation_id_idx ON recipe_physical_deletions(operation_id);
