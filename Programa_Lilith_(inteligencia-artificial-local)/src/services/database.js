'use strict';

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { Pool } = require('pg');

const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

let pool = null;
let envLoaded = false;

/**
 * Carga variables de entorno desde el archivo .env en la raíz del proyecto.
 * @returns {{ loaded: boolean, envPath: string }}
 */
function loadEnv() {
  const envPath = process.env.LILITH_ENV_PATH
    ? path.resolve(process.env.LILITH_ENV_PATH)
    : path.resolve(__dirname, '../../.env');
  if (!envLoaded) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
    }
    envLoaded = true;
  }
  return { loaded: fs.existsSync(envPath), envPath };
}

/**
 * Lee y valida la configuración de PostgreSQL garantizando conexión estrictamente local.
 * Nunca retorna la contraseña en objetos públicos de estado.
 * @returns {{ host: string, port: number, database: string, user: string, password: string, hasPassword: boolean }}
 */
function getDbConfig() {
  loadEnv();

  const host = (process.env.PGHOST || '127.0.0.1').trim();
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(`Host PostgreSQL no permitido por seguridad: "${host}". Solo se permite localhost/127.0.0.1.`);
  }

  const parsedPort = Number.parseInt(process.env.PGPORT || '5432', 10);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new Error(`Puerto PostgreSQL inválido: "${process.env.PGPORT}".`);
  }

  const database = (process.env.PGDATABASE || 'lilith_db').trim();
  const user = (process.env.PGUSER || 'postgres').trim();
  const password = process.env.PGPASSWORD ?? '';

  return {
    host,
    port: parsedPort,
    database,
    user,
    password,
    hasPassword: password.length > 0 && password !== 'CAMBIA_ESTA_CONTRASENA_LOCAL'
  };
}

/**
 * Obtiene o inicializa el Pool único de PostgreSQL optimizado para bajo consumo de RAM.
 * @returns {import('pg').Pool}
 */
function getPool() {
  if (pool) {
    return pool;
  }

  const config = getDbConfig();
  pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: 5,
    min: 0,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
    application_name: 'lilith_desktop'
  });

  pool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err.code || err.message);
  });

  return pool;
}

/**
 * Ejecuta una consulta SQL parametrizada de forma segura.
 * @param {string} text Consulta SQL con marcadores $1, $2...
 * @param {Array<unknown>} [params] Parámetros enlazados
 * @returns {Promise<import('pg').QueryResult>}
 */
async function query(text, params = []) {
  const activePool = getPool();
  return activePool.query(text, params);
}

/**
 * Traduce códigos de error de PostgreSQL/red a mensajes comprensibles sin exponer credenciales.
 * @param {Error & { code?: string }} err
 * @returns {string}
 */
function formatDatabaseError(err) {
  if (!err) return 'Error desconocido de PostgreSQL.';
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'PostgreSQL no está activo o no acepta conexiones en 127.0.0.1:5432.';
    case '3D000':
      return 'La base de datos "lilith_db" aún no existe en PostgreSQL.';
    case '28P01':
    case '28000':
      return 'Autenticación rechazada por PostgreSQL. Revisa PGUSER y PGPASSWORD en el archivo .env.';
    case '42P01':
      return 'La base de datos "lilith_db" existe, pero faltan las tablas de src/database/database.sql.';
    default:
      return err.message || 'No se pudo conectar con PostgreSQL.';
  }
}

/**
 * Comprueba la conectividad real con PostgreSQL y la existencia del esquema esperado.
 * @returns {Promise<{
 *   connected: boolean,
 *   schemaReady: boolean,
 *   host: string,
 *   port: number,
 *   database: string,
 *   envExists: boolean,
 *   tables: string[],
 *   serverVersion: string|null,
 *   error: string|null
 * }>}
 */
async function checkConnection() {
  const envInfo = loadEnv();
  let config;

  try {
    config = getDbConfig();
  } catch (err) {
    return {
      connected: false,
      schemaReady: false,
      host: '127.0.0.1',
      port: 5432,
      database: 'lilith_db',
      envExists: envInfo.loaded,
      tables: [],
      serverVersion: null,
      error: err.message
    };
  }

  if (!envInfo.loaded || !config.hasPassword) {
    return {
      connected: false,
      schemaReady: false,
      host: config.host,
      port: config.port,
      database: config.database,
      envExists: envInfo.loaded,
      tables: [],
      serverVersion: null,
      error: !envInfo.loaded
        ? 'Falta el archivo .env en la raíz del proyecto (copia .env.example a .env).'
        : 'Configura PGPASSWORD en el archivo .env antes de conectar con PostgreSQL.'
    };
  }

  try {
    const versionRes = await query('SELECT version() AS version, current_database() AS db');
    const tablesRes = await query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'
       ORDER BY table_name ASC`
    );

    const tables = tablesRes.rows.map((r) => r.table_name);
    const required = ['users', 'conversations', 'messages', 'user_preferences', 'memories', 'security_logs'];
    const schemaReady = required.every((name) => tables.includes(name));

    return {
      connected: true,
      schemaReady,
      host: config.host,
      port: config.port,
      database: versionRes.rows[0]?.db || config.database,
      envExists: envInfo.loaded,
      tables,
      serverVersion: versionRes.rows[0]?.version?.split(',')[0] || null,
      error: schemaReady
        ? null
        : 'Conectado a lilith_db, pero faltan tablas del esquema inicial (ejecuta src/database/database.sql).'
    };
  } catch (err) {
    return {
      connected: false,
      schemaReady: false,
      host: config.host,
      port: config.port,
      database: config.database,
      envExists: envInfo.loaded,
      tables: [],
      serverVersion: null,
      error: formatDatabaseError(err)
    };
  }
}

/**
 * Cierra ordenadamente el Pool de PostgreSQL al apagar la aplicación.
 * @returns {Promise<void>}
 */
async function closePool() {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
  }
}

module.exports = {
  checkConnection,
  closePool,
  getDbConfig,
  getPool,
  query
};
