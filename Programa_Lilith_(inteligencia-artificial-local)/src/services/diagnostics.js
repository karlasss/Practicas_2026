'use strict';

const database = require('./database');
const ollama = require('./ollama');
const { getLocalUserId } = require('./conversation');

const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'blocked', 'error']);

/**
 * Registra un evento de seguridad en PostgreSQL sin almacenar datos sensibles.
 * @param {string} eventType
 * @param {'info'|'warning'|'blocked'|'error'} severity
 * @param {string} detailSummary
 */
async function logSecurityEvent(eventType, severity, detailSummary) {
  try {
    const cleanType = String(eventType || 'unknown').slice(0, 80);
    const cleanSev = ALLOWED_SEVERITIES.has(severity) ? severity : 'info';
    const cleanDetail = String(detailSummary || '').slice(0, 255);

    await database.query(
      `INSERT INTO security_logs (event_type, severity, detail_summary)
       VALUES ($1, $2, $3)`,
      [cleanType, cleanSev, cleanDetail]
    );
  } catch {
    // Nunca interrumpir el flujo principal si PostgreSQL no está disponible
  }
}

/**
 * Obtiene los últimos eventos de seguridad registrados.
 * @param {number} [limit]
 */
async function listSecurityLogs(limit = 12) {
  const safeLimit = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 12));
  const res = await database.query(
    `SELECT id, event_type, severity, detail_summary, created_at
     FROM security_logs
     ORDER BY created_at DESC, id DESC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows;
}

/**
 * Calcula el consumo aproximado de memoria de Electron/Node y del modelo en Ollama
 * sin ejecutar comandos externos del sistema.
 */
async function getResourceUsage() {
  let electronMetrics = [];
  try {
    const { app } = require('electron');
    if (app && typeof app.getAppMetrics === 'function') {
      electronMetrics = app.getAppMetrics();
    }
  } catch {
    // Fuera del proceso de Electron
  }

  const electronTotalMB = electronMetrics.length > 0
    ? Math.round(electronMetrics.reduce((acc, m) => acc + (m.memory?.workingSetSize || 0), 0) / 1024)
    : Math.round(process.memoryUsage().rss / (1024 * 1024));

  const nodeMainRssMB = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const loadedModels = await ollama.getLoadedModelsUsage();
  const modelRamMB = loadedModels.reduce((acc, m) => acc + m.sizeMB, 0);

  return {
    electronTotalMB,
    nodeMainRssMB,
    loadedModels,
    modelRamMB
  };
}

/**
 * Detecta componentes faltantes al inicio y genera instrucciones claras para el usuario.
 * @param {Awaited<ReturnType<typeof database.checkConnection>>} dbStatus
 * @param {Awaited<ReturnType<typeof ollama.checkStatus>>} ollamaStatus
 * @returns {string[]}
 */
function buildMissingSetupInstructions(dbStatus, ollamaStatus) {
  const instructions = [];

  if (!dbStatus.envExists) {
    instructions.push('Copia ".env.example" a ".env" y configura PGUSER/PGPASSWORD locales.');
  } else if (!dbStatus.connected) {
    instructions.push(`PostgreSQL: ${dbStatus.error}`);
  } else if (!dbStatus.schemaReady) {
    instructions.push('Inicializa las tablas ejecutando "npm run db:init" o aplicando src/database/database.sql en lilith_db.');
  }

  if (!ollamaStatus.installed) {
    instructions.push('Instala Ollama para Windows desde https://ollama.com y luego ejecuta "ollama pull qwen2.5:0.5b".');
  } else if (!ollamaStatus.serviceRunning) {
    instructions.push('Inicia el servicio local de Ollama (por ejemplo: "ollama serve").');
  } else if (!ollamaStatus.modelAvailable) {
    instructions.push(`Descarga el modelo recomendado ejecutando: ollama pull ${ollamaStatus.targetModel}`);
  }

  return instructions;
}

/**
 * Construye el resumen completo para el Panel de Privacidad sin exponer credenciales.
 */
async function getPrivacyOverview() {
  const [dbStatus, ollamaStatus, resources] = await Promise.all([
    database.checkConnection(),
    ollama.checkStatus(),
    getResourceUsage()
  ]);

  let counts = { conversations: 0, memories: 0, preferences: 0 };
  let recentLogs = [];

  if (dbStatus.connected && dbStatus.schemaReady) {
    const userId = await getLocalUserId();
    const [countsRes, logs] = await Promise.all([
      database.query(
        `SELECT
           (SELECT COUNT(*)::int FROM conversations WHERE user_id = $1) AS conversations,
           (SELECT COUNT(*)::int FROM memories WHERE user_id = $1) AS memories,
           (SELECT COUNT(*)::int FROM user_preferences WHERE user_id = $1) AS preferences`,
        [userId]
      ),
      listSecurityLogs(10)
    ]);

    counts = countsRes.rows[0] || counts;
    recentLogs = logs;
  }

  return {
    ollama: ollamaStatus,
    database: dbStatus,
    localConnectionOnly: true,
    dataLocation: `PostgreSQL local (${dbStatus.host}:${dbStatus.port} / ${dbStatus.database})`,
    counts,
    grantedPermissions: [
      'Lectura bajo selección explícita de archivos .txt y .md',
      'Almacenamiento de memorias únicamente con confirmación del usuario',
      'Sin acceso a terminal, scripts, red externa ni telemetría'
    ],
    recentLogs,
    resources,
    setupInstructions: buildMissingSetupInstructions(dbStatus, ollamaStatus),
    memoryMB: resources.nodeMainRssMB
  };
}

module.exports = {
  buildMissingSetupInstructions,
  getPrivacyOverview,
  getResourceUsage,
  listSecurityLogs,
  logSecurityEvent
};
