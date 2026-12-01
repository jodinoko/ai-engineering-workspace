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

CREATE TABLE IF NOT EXISTS projects (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    source text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('local', 'url'))
);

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
