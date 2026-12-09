'use strict';

const database = require('./database');

let cachedUserId = null;
let documentsTableReady = false;

/**
 * Crea (si no existe) la tabla que conserva el documento activo de cada conversación.
 * Es idempotente y equivale a la migración 002; evita exigir un nuevo db:init.
 */
async function ensureDocumentsTable() {
  if (documentsTableReady) return;
  await database.query(
    `CREATE TABLE IF NOT EXISTS conversation_documents (
       conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
       file_name VARCHAR(255) NOT NULL,
       extension VARCHAR(10) NOT NULL CHECK (extension IN ('.txt', '.md')),
       size_bytes INTEGER NOT NULL DEFAULT 0,
       content TEXT NOT NULL,
       truncated BOOLEAN NOT NULL DEFAULT FALSE,
       attached_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`
  );
  documentsTableReady = true;
}

/**
 * Guarda (o reemplaza) el documento activo de una conversación. Solo .txt y .md.
 * El contenido es una copia del texto leído; el archivo original nunca se modifica.
 * @param {number} conversationId
 * @param {{ name: string, extension: string, sizeBytes: number, content: string, truncated: boolean }} doc
 */
async function saveConversationDocument(conversationId, doc) {
  const convId = Number.parseInt(conversationId, 10);
  if (!Number.isInteger(convId) || convId <= 0) {
    throw new Error('ID de conversación inválido.');
  }
  if (!doc || !['.txt', '.md'].includes(doc.extension) || typeof doc.content !== 'string') {
    throw new Error('Documento no válido: solo se permiten .txt y .md.');
  }
  await ensureDocumentsTable();
  await database.query(
    `INSERT INTO conversation_documents (conversation_id, file_name, extension, size_bytes, content, truncated)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (conversation_id) DO UPDATE
       SET file_name = EXCLUDED.file_name, extension = EXCLUDED.extension,
           size_bytes = EXCLUDED.size_bytes, content = EXCLUDED.content,
           truncated = EXCLUDED.truncated, attached_at = NOW()`,
    [convId, String(doc.name).slice(0, 255), doc.extension, Math.max(0, doc.sizeBytes | 0), doc.content, Boolean(doc.truncated)]
  );
}

/**
 * Obtiene el documento activo de una conversación (o null).
 * @param {number} conversationId
 * @returns {Promise<{ name: string, extension: string, sizeBytes: number, content: string, truncated: boolean }|null>}
 */
async function getConversationDocument(conversationId) {
  const convId = Number.parseInt(conversationId, 10);
  if (!Number.isInteger(convId) || convId <= 0) return null;
  await ensureDocumentsTable();
  const res = await database.query(
    `SELECT file_name, extension, size_bytes, content, truncated
     FROM conversation_documents WHERE conversation_id = $1`,
    [convId]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  return {
    name: row.file_name,
    extension: row.extension,
    sizeBytes: row.size_bytes,
    content: row.content,
    truncated: row.truncated
  };
}

/**
 * Obtiene el ID del usuario local por defecto en PostgreSQL.
 * @returns {Promise<number>}
 */
async function getLocalUserId() {
  if (cachedUserId) {
    return cachedUserId;
  }

  const res = await database.query(
    'SELECT id FROM users WHERE username = $1 LIMIT 1',
    ['local_user']
  );

  if (res.rowCount === 0) {
    const inserted = await database.query(
      `INSERT INTO users (username, display_name)
       VALUES ($1, $2)
       ON CONFLICT (username) DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      ['local_user', 'Usuario Local']
    );
    cachedUserId = inserted.rows[0].id;
    return cachedUserId;
  }

  cachedUserId = res.rows[0].id;
  return cachedUserId;
}

/**
 * Crea una nueva conversación en PostgreSQL.
 * @param {string} [title]
 * @param {string} [modelName]
 * @returns {Promise<{ id: number, title: string, model_name: string, created_at: string, updated_at: string }>}
 */
async function createConversation(title = 'Nueva conversación', modelName = 'qwen2.5:0.5b') {
  const userId = await getLocalUserId();
  const cleanTitle = String(title || 'Nueva conversación').trim().slice(0, 200) || 'Nueva conversación';
  const cleanModel = String(modelName || 'qwen2.5:0.5b').trim().slice(0, 120);

  const res = await database.query(
    `INSERT INTO conversations (user_id, title, model_name)
     VALUES ($1, $2, $3)
     RETURNING id, title, model_name, created_at, updated_at`,
    [userId, cleanTitle, cleanModel]
  );

  return res.rows[0];
}

/**
 * Lista conversaciones recientes del usuario local.
 * @param {number} [limit]
 */
async function listConversations(limit = 30) {
  const userId = await getLocalUserId();
  const safeLimit = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 30));

  const res = await database.query(
    `SELECT c.id, c.title, c.model_name, c.created_at, c.updated_at,
            COUNT(m.id)::int AS message_count
     FROM conversations c
     LEFT JOIN messages m ON m.conversation_id = c.id
     WHERE c.user_id = $1
     GROUP BY c.id
     ORDER BY c.updated_at DESC, c.id DESC
     LIMIT $2`,
    [userId, safeLimit]
  );

  return res.rows;
}

/**
 * Obtiene los mensajes de una conversación perteneciente al usuario local.
 * @param {number} conversationId
 * @param {number} [limit]
 */
async function getConversationMessages(conversationId, limit = 100) {
  const userId = await getLocalUserId();
  const convId = Number.parseInt(conversationId, 10);
  if (!Number.isInteger(convId) || convId <= 0) {
    throw new Error('ID de conversación inválido.');
  }

  const ownership = await database.query(
    'SELECT id, title, model_name FROM conversations WHERE id = $1 AND user_id = $2',
    [convId, userId]
  );
  if (ownership.rowCount === 0) {
    throw new Error('Conversación no encontrada.');
  }

  const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 100));
  const msgs = await database.query(
    `SELECT * FROM (
       SELECT id, role, content, attachment_name, token_estimate, created_at
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2
     ) recent
     ORDER BY created_at ASC, id ASC`,
    [convId, safeLimit]
  );

  return {
    conversation: ownership.rows[0],
    messages: msgs.rows
  };
}

/**
 * Guarda un mensaje en PostgreSQL y actualiza el título si la conversación es nueva.
 * @param {{ conversationId: number, role: 'user'|'assistant'|'system', content: string, attachmentName?: string|null, tokenEstimate?: number }} params
 */
async function addMessage({ conversationId, role, content, attachmentName = null, tokenEstimate = 0 }) {
  const convId = Number.parseInt(conversationId, 10);
  if (!Number.isInteger(convId) || convId <= 0) {
    throw new Error('ID de conversación inválido.');
  }

  if (!['user', 'assistant', 'system'].includes(role)) {
    throw new Error('Rol de mensaje no permitido.');
  }

  const safeAttachment = attachmentName ? String(attachmentName).slice(0, 255) : null;
  const safeTokens = Math.max(0, Number.parseInt(tokenEstimate, 10) || 0);

  const inserted = await database.query(
    `INSERT INTO messages (conversation_id, role, content, attachment_name, token_estimate)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, conversation_id, role, content, attachment_name, token_estimate, created_at`,
    [convId, role, String(content), safeAttachment, safeTokens]
  );

  if (role === 'user') {
    const autoTitle = String(content).trim().replace(/\s+/g, ' ').slice(0, 60) || 'Nueva conversación';
    await database.query(
      `UPDATE conversations
       SET title = CASE WHEN title = 'Nueva conversación' THEN $2 ELSE title END,
           updated_at = NOW()
       WHERE id = $1`,
      [convId, autoTitle]
    );
  } else {
    await database.query(
      'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
      [convId]
    );
  }

  return inserted.rows[0];
}

/**
 * Elimina una conversación específica del usuario local.
 * @param {number} conversationId
 * @returns {Promise<boolean>}
 */
async function deleteConversation(conversationId) {
  const userId = await getLocalUserId();
  const convId = Number.parseInt(conversationId, 10);
  if (!Number.isInteger(convId) || convId <= 0) {
    throw new Error('ID de conversación inválido.');
  }

  const res = await database.query(
    'DELETE FROM conversations WHERE id = $1 AND user_id = $2',
    [convId, userId]
  );
  return res.rowCount > 0;
}

/**
 * Borra todo el historial de conversaciones del usuario local.
 * @returns {Promise<number>}
 */
async function clearAllConversations() {
  const userId = await getLocalUserId();
  const res = await database.query(
    'DELETE FROM conversations WHERE user_id = $1',
    [userId]
  );
  return res.rowCount;
}

module.exports = {
  addMessage,
  clearAllConversations,
  createConversation,
  deleteConversation,
  getConversationDocument,
  getConversationMessages,
  getLocalUserId,
  listConversations,
  saveConversationDocument
};
