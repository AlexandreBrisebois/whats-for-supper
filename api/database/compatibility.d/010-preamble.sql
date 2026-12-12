-- Task 3: extension installation is transactional and idempotent. The matching
-- GIN index is created by migrate.sh in its separate resumable concurrent step.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

BEGIN;

-- Private launch evidence; existing tasks remain unqualified rather than acquire
-- a fabricated execution-time baseline after earlier source writes.
ALTER TABLE IF EXISTS workflow_instances ADD COLUMN IF NOT EXISTS recipe_publication_capture jsonb;
