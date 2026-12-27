CREATE TABLE ai_batch_jobs (
    id uuid PRIMARY KEY,
    job_kind text NOT NULL,
    coalescing_profile text NOT NULL,
    model_id text NOT NULL,
    external_job_name text,
    input_file_name text,
    output_file_name text,
    status text NOT NULL,
    item_count integer DEFAULT 0 NOT NULL,
    succeeded_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    flush_after_utc timestamptz NOT NULL,
    submitted_at timestamptz,
    completed_at timestamptz,
    remote_cleaned_at timestamptz,
    error_message text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT ai_batch_jobs_job_kind_check CHECK (job_kind IN ('hero_image', 'embeddings', 'focus_classification')),
    CONSTRAINT ai_batch_jobs_coalescing_profile_check CHECK (coalescing_profile IN ('bulk', 'deferred_capture')),
    CONSTRAINT ai_batch_jobs_status_check CHECK (status IN ('collecting', 'submitting', 'submitted', 'running', 'succeeded', 'partially_succeeded', 'failed', 'cancelled', 'expired'))
);
CREATE INDEX idx_ai_batch_jobs_status_flush ON ai_batch_jobs (status, flush_after_utc);

CREATE TABLE ai_batch_job_items (
    id uuid PRIMARY KEY,
    batch_job_id uuid NOT NULL REFERENCES ai_batch_jobs(id) ON DELETE CASCADE,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    workflow_instance_id uuid REFERENCES workflow_instances(id) ON DELETE SET NULL,
    workflow_task_id uuid REFERENCES workflow_tasks(task_id) ON DELETE SET NULL,
    item_key text NOT NULL,
    source_fingerprint text,
    request_payload jsonb NOT NULL,
    status text NOT NULL,
    error_message text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT ai_batch_job_items_status_check CHECK (status IN ('queued', 'submitted', 'succeeded', 'failed', 'promoted_live', 'superseded'))
);
CREATE UNIQUE INDEX uq_ai_batch_job_items_job_key ON ai_batch_job_items (batch_job_id, item_key);
CREATE INDEX idx_ai_batch_job_items_recipe_status ON ai_batch_job_items (recipe_id, status);
CREATE INDEX idx_ai_batch_job_items_workflow ON ai_batch_job_items (workflow_instance_id);
