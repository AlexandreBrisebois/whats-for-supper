CREATE OR REPLACE VIEW vw_recipe_matches AS
SELECT recipe_id, count(recipe_id) AS vote_count
FROM recipe_votes
WHERE vote = 1
GROUP BY recipe_id;

CREATE OR REPLACE VIEW vw_discovery_recipes AS
SELECT r.id, r.name, r.cuisine_type, r.meal_types, r.description, r.ingredients, r.image_count, r.total_time, r.is_vegetarian, r.last_cooked_date, r.created_at, r.finished_dish_index,
COALESCE(v.vote_count, 0) AS vote_count, r.supper_suitable, r.servings
FROM recipes r
LEFT JOIN (SELECT recipe_id, count(recipe_id) AS vote_count FROM recipe_votes WHERE vote = 1 GROUP BY recipe_id) v ON r.id = v.recipe_id
WHERE r.is_discoverable = true AND r.is_ready = true AND r.deleted_at IS NULL;

CREATE TABLE recovery_publication (
    id integer PRIMARY KEY CONSTRAINT recovery_publication_singleton CHECK (id = 1),
    operation_id uuid NOT NULL,
    snapshot_id uuid NOT NULL
);

CREATE OR REPLACE FUNCTION guard_structured_recipe_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.structured_content IS NOT NULL AND (
        NEW.structured_content IS NULL OR
        ((NEW.source_url IS DISTINCT FROM OLD.source_url OR
          NEW.raw_metadata IS DISTINCT FROM OLD.raw_metadata OR
          NEW.ingredients IS DISTINCT FROM OLD.ingredients OR
          NEW.servings IS DISTINCT FROM OLD.servings OR
          NEW.structured_content IS DISTINCT FROM OLD.structured_content) AND
         NEW.structured_content->>'contentRevision' IS NOT DISTINCT FROM OLD.structured_content->>'contentRevision')
    ) THEN
        RAISE EXCEPTION 'Structured recipe content requires guarded publication' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER structured_recipe_content_guard BEFORE UPDATE ON recipes
    FOR EACH ROW EXECUTE FUNCTION guard_structured_recipe_content();
