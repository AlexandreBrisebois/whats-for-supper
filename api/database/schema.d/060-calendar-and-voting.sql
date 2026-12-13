CREATE TABLE voting_round_state (
    id integer PRIMARY KEY CHECK (id = 1),
    round_id uuid NOT NULL,
    week_start_date date,
    history_generation uuid NOT NULL,
    requires_round_identity boolean NOT NULL DEFAULT false
);

CREATE TABLE weekly_household_interest (
    week_start_date date NOT NULL,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    positive_count integer NOT NULL,
    selected boolean NOT NULL,
    captured_at timestamptz NOT NULL,
    close_id uuid NOT NULL,
    PRIMARY KEY (week_start_date, recipe_id),
    CONSTRAINT weekly_interest_positive CHECK (positive_count > 0),
    CONSTRAINT weekly_interest_monday CHECK (EXTRACT(ISODOW FROM week_start_date) = 1)
);

CREATE TABLE calendar_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    date date NOT NULL,
    meal_slot smallint NOT NULL DEFAULT 0,
    status smallint NOT NULL,
    vote_count integer,
    candidate_ids uuid[],
    prepared_on date,
    prepared_at_utc timestamp with time zone,
    prepared_servings integer,
    prepared_original_servings integer,
    preparation_plan_token text,
    preparation_serving_version text,
    non_cooking_kind text,
    non_cooking_label text,
    CONSTRAINT calendar_events_non_cooking_check CHECK ((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out') AND (non_cooking_label IS NULL OR (char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))) OR (non_cooking_kind = 'mystery' AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80)))),
    CONSTRAINT calendar_events_status_check CHECK (status >= 0 AND status <= 4),
    CONSTRAINT calendar_events_date_slot_unique UNIQUE (date, meal_slot)
);

COMMENT ON COLUMN calendar_events.non_cooking_label IS 'wfs-non-cooking-optional-notes-v1';

CREATE TABLE supper_dishes (
    occurrence_id   uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    recipe_id       uuid NOT NULL REFERENCES recipes(id),
    role            text NOT NULL CHECK (role IN ('main','side','dessert','appetizer','beverage')),
    position        smallint NOT NULL,
    prepared_on     date,
    prepared_at_utc timestamptz,
    PRIMARY KEY (occurrence_id, recipe_id),
    CONSTRAINT supper_dishes_prepared_pair_check CHECK ((prepared_on IS NULL AND prepared_at_utc IS NULL) OR (prepared_on IS NOT NULL AND prepared_at_utc IS NOT NULL))
);
CREATE INDEX supper_dishes_recipe_id_idx ON supper_dishes (recipe_id);

CREATE TABLE recipe_votes (
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    family_member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
    vote smallint NOT NULL,
    voted_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (recipe_id, family_member_id),
    CONSTRAINT recipe_votes_vote_check CHECK (vote >= 1 AND vote <= 2)
);
