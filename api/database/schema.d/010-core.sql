CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE family_members (
    id uuid PRIMARY KEY,
    name varchar(100) NOT NULL,
    browse_view_mode text DEFAULT 'list' NOT NULL,
    browse_sort_mode text DEFAULT 'alphabetical' NOT NULL,
    cooking_view_mode text,
    preferred_language text,
    contrast_mode text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT family_members_browse_view_mode_check CHECK (browse_view_mode IN ('stack', 'list')),
    CONSTRAINT family_members_browse_sort_mode_check CHECK (browse_sort_mode IN ('alphabetical', 'smart')),
    CONSTRAINT family_members_preferred_language_check CHECK (preferred_language IN ('en', 'fr')),
    CONSTRAINT "CK_family_members_contrast_mode" CHECK (contrast_mode IS NULL OR contrast_mode IN ('standard', 'high')),
    CONSTRAINT family_members_cooking_view_mode_check CHECK (cooking_view_mode IS NULL OR cooking_view_mode IN ('step-by-step', 'all-steps'))
);

CREATE UNIQUE INDEX IF NOT EXISTS family_members_trimmed_lower_name_idx ON family_members (lower(trim(name)));

CREATE TABLE workflow_instances (
    id uuid PRIMARY KEY,
    workflow_id text NOT NULL,
    status smallint NOT NULL,
    parameters jsonb,
    recipe_publication_capture jsonb,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE recipes (
    id uuid PRIMARY KEY,
    rating smallint NOT NULL,
    added_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
    notes text,
    description text,
    name text,
    total_time text,
    source_url text,
    image_count integer DEFAULT 0 NOT NULL,
    is_synthesized boolean DEFAULT false NOT NULL,
    is_discoverable boolean NOT NULL,
    rotation_human_off boolean NOT NULL DEFAULT false,
    rotation_source text NOT NULL DEFAULT 'Unknown',
    cooked_suppressed boolean NOT NULL DEFAULT false,
    supper_suitable boolean,
    is_vegetarian boolean,
    raw_metadata jsonb,
    structured_content jsonb,
    food_mapping_evidence jsonb,
    cuisine_type text,
    meal_types text[],
    focuses text[],
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    last_cooked_date timestamptz,
    finished_dish_index integer DEFAULT -1 NOT NULL,
    hero_source text DEFAULT 'none' NOT NULL,
    deleted_at timestamptz DEFAULT NULL,
    deleted_by uuid DEFAULT NULL,
    delete_note text DEFAULT NULL,
    is_ready boolean DEFAULT false NOT NULL,
    servings integer,
    content_schema_version integer DEFAULT 2 NOT NULL,
    in_language text,
    prep_time text,
    cook_time text,
    CONSTRAINT recipes_servings_check CHECK (servings IS NULL OR servings > 0),
    CONSTRAINT recipes_rating_check CHECK (rating >= 0 AND rating <= 3),
    CONSTRAINT recipes_content_schema_version_check CHECK (content_schema_version IN (2, 3)),
    CONSTRAINT recipes_hero_source_check CHECK (hero_source IN ('none', 'user', 'ai'))
);

COMMENT ON COLUMN recipes.is_vegetarian IS 'wfs-vegetarian-classification-nullable-v1';
