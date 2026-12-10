\getenv workspace_password WORKSPACE_DB_PASSWORD
SELECT format('CREATE ROLE workspace LOGIN PASSWORD %L', :'workspace_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'workspace')
\gexec

SELECT 'CREATE DATABASE workspace OWNER workspace'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'workspace')
\gexec

\setenv PGPASSWORD :workspace_password
\connect workspace workspace

BEGIN;

CREATE TABLE IF NOT EXISTS knowledge_sources (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    path text NOT NULL UNIQUE
);
DROP INDEX IF EXISTS knowledge_source_names;

CREATE TABLE IF NOT EXISTS knowledge_excluded_documents (
    source_id integer NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
    path text NOT NULL,
    PRIMARY KEY (source_id, path)
);

CREATE TABLE IF NOT EXISTS knowledge_index_documents (
    source_id integer NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
    path text NOT NULL,
    signature text NOT NULL,
    model text NOT NULL,
    version text NOT NULL,
    collection text NOT NULL,
    PRIMARY KEY (source_id, path)
);

CREATE TABLE IF NOT EXISTS knowledge_index_jobs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_index_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_id bigint NOT NULL REFERENCES knowledge_index_jobs(id) ON DELETE CASCADE,
    source_id integer NOT NULL,
    path text NOT NULL,
    signature text NOT NULL,
    model text NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
    error text
);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_index_active_path
    ON knowledge_index_items (source_id, path) WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS knowledge_index_item_history ON knowledge_index_items (source_id, path, id DESC);
CREATE INDEX IF NOT EXISTS knowledge_index_job_items ON knowledge_index_items (job_id);

CREATE TABLE IF NOT EXISTS chat_sessions (
    id uuid PRIMARY KEY,
    scope jsonb,
    source_name text,
    title text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_turns (
    session_id uuid NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    position bigint GENERATED ALWAYS AS IDENTITY,
    question text NOT NULL,
    reply jsonb,
    error text,
    PRIMARY KEY (session_id, id),
    UNIQUE (session_id, position)
);

CREATE TABLE IF NOT EXISTS knowledge_index_cleanup (
    source_id integer NOT NULL,
    path text NOT NULL,
    collection text NOT NULL,
    retry_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source_id, path, collection)
);

CREATE TABLE IF NOT EXISTS projects (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    source text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('local', 'url'))
);
CREATE TABLE IF NOT EXISTS review_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    documents jsonb NOT NULL DEFAULT '[]'
);
INSERT INTO review_settings (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS branch_reviews (
    id uuid PRIMARY KEY,
    project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    base text NOT NULL,
    head text NOT NULL,
    base_sha text NOT NULL,
    head_sha text NOT NULL,
    diff jsonb NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','reviewing','validating','done','failed')),
    reviewer text NOT NULL,
    reviewer_provider text NOT NULL,
    validator text NOT NULL,
    validator_provider text NOT NULL,
    findings jsonb NOT NULL DEFAULT '[]',
    error text,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE branch_reviews ADD COLUMN IF NOT EXISTS passages jsonb;
ALTER TABLE branch_reviews ADD COLUMN IF NOT EXISTS failed_stage text;
ALTER TABLE branch_reviews ADD COLUMN IF NOT EXISTS focus text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS branch_review_project_history ON branch_reviews(project_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS branch_review_queue ON branch_reviews(created_at)
    WHERE status IN ('queued','reviewing','validating');
CREATE INDEX IF NOT EXISTS branch_review_history ON branch_reviews(project_id, head, base, created_at DESC);
CREATE TABLE IF NOT EXISTS branch_review_documents (
    review_id uuid NOT NULL REFERENCES branch_reviews(id) ON DELETE CASCADE,
    source_id integer NOT NULL,
    source_name text NOT NULL,
    path text NOT NULL,
    version text NOT NULL,
    model text NOT NULL,
    collection text NOT NULL,
    PRIMARY KEY (review_id,source_id,path)
);
CREATE INDEX IF NOT EXISTS branch_review_document_lookup ON branch_review_documents(source_id,path,collection);

CREATE TABLE IF NOT EXISTS code_snapshots (
    id uuid PRIMARY KEY,
    project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sha text NOT NULL,
    model text NOT NULL,
    pipeline text NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','indexing','done','failed')),
    files integer NOT NULL DEFAULT 0,
    chunks integer NOT NULL DEFAULT 0,
    skipped integer NOT NULL DEFAULT 0,
    error text,
    queued_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    UNIQUE (project_id,sha,model,pipeline)
);
CREATE INDEX IF NOT EXISTS code_snapshot_queue ON code_snapshots(queued_at,id) WHERE status='queued';

CREATE TABLE IF NOT EXISTS model_assignments (
    role text PRIMARY KEY CHECK (role IN ('reviewer', 'validator', 'chat', 'embedding')),
    provider text NOT NULL CHECK (btrim(provider) <> ''),
    model text NOT NULL CHECK (btrim(model) <> '')
);

INSERT INTO model_assignments (role, provider, model) VALUES
    ('reviewer',  'ollama',  'qwen2.5-coder:14b-instruct-q4_K_M'),
    ('validator', 'deepseek', 'deepseek-flash'),
    ('chat',      'ollama',  'qwen2.5-coder:14b-instruct-q4_K_M'),
    ('embedding', 'ollama',  'qwen3-embedding:4b')
ON CONFLICT (role) DO NOTHING;

COMMIT;
