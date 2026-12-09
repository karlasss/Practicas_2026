-- ============================================================
-- PROYECTO LILITH - Esquema Inicial PostgreSQL (lilith_db)
-- ============================================================
-- Ejecutar conectado a la base de datos: lilith_db
-- Ejemplo:
--   "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d lilith_db -f src/database/database.sql

BEGIN;

-- Control de migraciones aplicadas
CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    description TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Usuarios locales (sin contraseñas en texto plano)
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(64) NOT NULL UNIQUE,
    display_name VARCHAR(120) NOT NULL DEFAULT 'Usuario',
    pin_hash TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Conversaciones
CREATE TABLE IF NOT EXISTS conversations (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL DEFAULT 'Nueva conversación',
    model_name VARCHAR(120) NOT NULL DEFAULT 'qwen2.5:0.5b',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON conversations(user_id, updated_at DESC);

-- 3. Mensajes
CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    attachment_name VARCHAR(255) DEFAULT NULL,
    token_estimate INTEGER NOT NULL DEFAULT 0 CHECK (token_estimate >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
    ON messages(conversation_id, created_at ASC, id ASC);

-- 4. Preferencias autorizadas del usuario
CREATE TABLE IF NOT EXISTS user_preferences (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pref_key VARCHAR(100) NOT NULL,
    pref_value TEXT NOT NULL,
    authorized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_pref_key UNIQUE (user_id, pref_key)
);

CREATE INDEX IF NOT EXISTS idx_user_preferences_user
    ON user_preferences(user_id);

-- 5. Memorias personales autorizadas
CREATE TABLE IF NOT EXISTS memories (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category VARCHAR(60) NOT NULL DEFAULT 'general',
    content TEXT NOT NULL,
    source_conversation_id INTEGER DEFAULT NULL REFERENCES conversations(id) ON DELETE SET NULL,
    authorized_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memories_user_authorized
    ON memories(user_id, authorized_at DESC);

-- 6. Registros de seguridad (sin información confidencial)
CREATE TABLE IF NOT EXISTS security_logs (
    id SERIAL PRIMARY KEY,
    event_type VARCHAR(80) NOT NULL,
    severity VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'blocked', 'error')),
    detail_summary VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_logs_created
    ON security_logs(created_at DESC);

-- 7. Documento local (.txt / .md) activo por conversación (migración 002)
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    extension VARCHAR(10) NOT NULL CHECK (extension IN ('.txt', '.md')),
    size_bytes INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    truncated BOOLEAN NOT NULL DEFAULT FALSE,
    attached_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Usuario local por defecto (idempotente)
INSERT INTO users (username, display_name)
VALUES ('local_user', 'Usuario Local')
ON CONFLICT (username) DO NOTHING;

-- Registrar versión inicial
INSERT INTO schema_migrations (version, description)
VALUES ('001_initial_schema', 'Esquema relacional inicial de LILITH')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('002_conversation_documents', 'Documento TXT/MD activo por conversación')
ON CONFLICT (version) DO NOTHING;

COMMIT;
