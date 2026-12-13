CREATE TABLE IF NOT EXISTS recipe_search_filter_state (
    id integer PRIMARY KEY CHECK (id = 1),
    generated_at timestamptz NOT NULL,
    cuisine_payload jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_search_affinity_facts (
    recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
    affinity integer NOT NULL,
    live_vote_contribution integer,
    last_cooked_on date,
    generated_at timestamptz NOT NULL
);
