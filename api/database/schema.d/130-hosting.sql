CREATE TABLE hosting_occasions (
    id uuid PRIMARY KEY,
    schedule_entry_id uuid NULL REFERENCES calendar_events(id) ON DELETE SET NULL,
    supper_date date NOT NULL,
    status text NOT NULL CHECK (status IN ('open','chosen','cancelled')),
    version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX hosting_occasions_active_entry_idx ON hosting_occasions (schedule_entry_id) WHERE schedule_entry_id IS NOT NULL;
CREATE INDEX hosting_occasions_supper_date_idx ON hosting_occasions (supper_date DESC, created_at DESC);

CREATE TABLE hosting_guest_tokens (
    token_sha256 text PRIMARY KEY,
    occasion_id uuid NOT NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
    participant_id uuid NOT NULL
);

CREATE TABLE hosting_mutation_outcomes (
    id uuid PRIMARY KEY,
    occasion_id uuid NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE,
    input_hash text NOT NULL,
    outcome jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
