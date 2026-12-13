CREATE EXTENSION IF NOT EXISTS pg_trgm;

BEGIN;

ALTER TABLE IF EXISTS workflow_instances ADD COLUMN IF NOT EXISTS recipe_publication_capture jsonb;
