CREATE TABLE IF NOT EXISTS recipe_search_documents (
    recipe_id uuid PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
    document_text text NOT NULL,
    search_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    embedding_json text,
    embedding vector(1536) GENERATED ALWAYS AS (
        CASE
            WHEN embedding_json IS NOT NULL AND embedding_json != 'null'
            THEN (embedding_json)::vector
            ELSE NULL
        END
    ) STORED,
    embedding_model text NOT NULL,
    embedding_version text,
    index_status text NOT NULL DEFAULT 'pending',
    embedding_status text NOT NULL DEFAULT 'pending',
    embedding_fingerprint text,
    last_indexed_at timestamptz,
    source_fingerprint text,
    schema_version integer NOT NULL DEFAULT 2,
    CONSTRAINT "CK_recipe_search_documents_index_status" CHECK (index_status IN ('pending', 'indexing', 'ready', 'failed')),
    CONSTRAINT "CK_recipe_search_documents_embedding_status" CHECK (embedding_status IN ('pending', 'indexing', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_recipe_search_documents_embedding
    ON recipe_search_documents
    USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_recipe_search_documents_document_trgm
    ON recipe_search_documents
    USING gin (document_text gin_trgm_ops)
    WHERE index_status = 'ready';
