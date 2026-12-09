'use strict';

const database = require('./database');
const { getLocalUserId } = require('./conversation');

const ALLOWED_MEMORY_CATEGORIES = new Set(['general', 'preferencia', 'proyecto', 'nota']);

/**
 * Detecta si el usuario expresó explícitamente una intención de recordar o preferir algo,
 * para proponer confirmación en la UI sin guardar automáticamente.
 * @param {string} text
 * @returns {{ type: 'memory'|'preference', category?: string, key?: string, content: string } | null}
 */
function detectSaveSuggestion(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length < 8 || trimmed.length > 500) return null;

  const prefMatch = trimmed.match(/^(?:prefiero|recuerda que prefiero|quiero que siempre)\s+(.+)$/i);
  if (prefMatch) {
    return {
      type: 'preference',
      key: 'estilo_respuesta',
      content: prefMatch[1].trim()
    };
  }

  const memMatch = trimmed.match(/^(?:recuerda que|guarda en tu memoria que|no olvides que)\s+(.+)$/i);
  if (memMatch) {
    return {
      type: 'memory',
      category: 'general',
      content: memMatch[1].trim()
    };
  }

  return null;
}

/**
 * Lista todas las preferencias autorizadas del usuario local.
 */
async function listPreferences() {
  const userId = await getLocalUserId();
  const res = await database.query(
    `SELECT id, pref_key, pref_value, authorized_at, updated_at
     FROM user_preferences
     WHERE user_id = $1
     ORDER BY pref_key ASC`,
    [userId]
  );
  return res.rows;
}

/**
 * Guarda o actualiza una preferencia únicamente tras autorización explícita.
 * @param {string} key
 * @param {string} value
 */
async function savePreference(key, value) {
  const userId = await getLocalUserId();
  const cleanKey = String(key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 100);
  const cleanValue = String(value || '').trim().slice(0, 1000);

  if (!cleanKey || !cleanValue) {
    throw new Error('La clave y el valor de la preferencia son obligatorios.');
  }

  const res = await database.query(
    `INSERT INTO user_preferences (user_id, pref_key, pref_value)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, pref_key)
     DO UPDATE SET pref_value = EXCLUDED.pref_value, updated_at = NOW(), authorized_at = NOW()
     RETURNING id, pref_key, pref_value, authorized_at, updated_at`,
    [userId, cleanKey, cleanValue]
  );

  return res.rows[0];
}

/**
 * Elimina una preferencia autorizada por clave o ID.
 * @param {number} prefId
 */
async function deletePreference(prefId) {
  const userId = await getLocalUserId();
  const id = Number.parseInt(prefId, 10);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('ID de preferencia inválido.');
  }

  const res = await database.query(
    'DELETE FROM user_preferences WHERE id = $1 AND user_id = $2',
    [id, userId]
  );
  return res.rowCount > 0;
}

/**
 * Lista todos los recuerdos personales autorizados.
 */
async function listMemories() {
  const userId = await getLocalUserId();
  const res = await database.query(
    `SELECT id, category, content, source_conversation_id, authorized_at
     FROM memories
     WHERE user_id = $1
     ORDER BY authorized_at DESC, id DESC`,
    [userId]
  );
  return res.rows;
}

/**
 * Guarda un recuerdo tras confirmación explícita del usuario.
 * @param {{ category?: string, content: string, sourceConversationId?: number|null }} params
 */
async function saveMemory({ category = 'general', content, sourceConversationId = null }) {
  const userId = await getLocalUserId();
  const cleanCategory = ALLOWED_MEMORY_CATEGORIES.has(category) ? category : 'general';
  const cleanContent = String(content || '').trim().slice(0, 1500);

  if (!cleanContent) {
    throw new Error('El contenido del recuerdo no puede estar vacío.');
  }

  const convId = Number.isInteger(sourceConversationId) && sourceConversationId > 0
    ? sourceConversationId
    : null;

  const res = await database.query(
    `INSERT INTO memories (user_id, category, content, source_conversation_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, category, content, source_conversation_id, authorized_at`,
    [userId, cleanCategory, cleanContent, convId]
  );

  return res.rows[0];
}

/**
 * Elimina un recuerdo por ID.
 * @param {number} memoryId
 */
async function deleteMemory(memoryId) {
  const userId = await getLocalUserId();
  const id = Number.parseInt(memoryId, 10);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('ID de recuerdo inválido.');
  }

  const res = await database.query(
    'DELETE FROM memories WHERE id = $1 AND user_id = $2',
    [id, userId]
  );
  return res.rowCount > 0;
}

module.exports = {
  deleteMemory,
  deletePreference,
  detectSaveSuggestion,
  listMemories,
  listPreferences,
  saveMemory,
  savePreference
};
