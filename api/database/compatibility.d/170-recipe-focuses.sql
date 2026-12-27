DO $$
BEGIN
    IF to_regclass('public.recipes') IS NOT NULL THEN
        ALTER TABLE recipes ADD COLUMN IF NOT EXISTS focuses text[];
    END IF;

    IF to_regclass('public.ai_batch_jobs') IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'ai_batch_jobs'
              AND c.conname = 'ai_batch_jobs_job_kind_check'
        ) THEN
            ALTER TABLE ai_batch_jobs DROP CONSTRAINT ai_batch_jobs_job_kind_check;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'ai_batch_jobs'
              AND c.conname = 'ai_batch_jobs_job_kind_check'
        ) THEN
            ALTER TABLE ai_batch_jobs
                ADD CONSTRAINT ai_batch_jobs_job_kind_check
                CHECK (job_kind IN ('hero_image', 'embeddings', 'focus_classification'));
        END IF;
    END IF;
END $$;
