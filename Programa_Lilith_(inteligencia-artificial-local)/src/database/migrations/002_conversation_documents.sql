-- Migración 002: documento TXT/MD activo por conversación.
-- Idempotente. La aplicación también la crea automáticamente al primer uso.
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    extension VARCHAR(10) NOT NULL CHECK (extension IN ('.txt', '.md')),
    size_bytes INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    truncated BOOLEAN NOT NULL DEFAULT FALSE,
    attached_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO schema_migrations (version, description)
VALUES ('002_conversation_documents', 'Documento TXT/MD activo por conversación')
ON CONFLICT (version) DO NOTHING;
