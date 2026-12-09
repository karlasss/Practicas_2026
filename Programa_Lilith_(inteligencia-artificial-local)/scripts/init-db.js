'use strict';

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { getDbConfig } = require('../src/services/database');

async function main() {
  const config = getDbConfig();
  if (!config.hasPassword) {
    console.error('Error: Crea el archivo .env (desde .env.example) y configura PGPASSWORD.');
    process.exitCode = 1;
    return;
  }

  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(config.database)) {
    throw new Error(`Nombre de base de datos inválido: "${config.database}"`);
  }

  const adminClient = new Client({
    host: config.host,
    port: config.port,
    database: 'postgres',
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: 3000
  });

  await adminClient.connect();
  try {
    const existsRes = await adminClient.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [config.database]
    );
    if (existsRes.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${config.database}"`);
      console.log(`Base de datos "${config.database}" creada correctamente.`);
    } else {
      console.log(`La base de datos "${config.database}" ya existe.`);
    }
  } finally {
    await adminClient.end();
  }

  const schemaPath = path.resolve(__dirname, '../src/database/database.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  const appClient = new Client({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: 3000
  });

  await appClient.connect();
  try {
    await appClient.query(schemaSql);
    console.log('Esquema inicial (src/database/database.sql) aplicado correctamente.');
  } finally {
    await appClient.end();
  }
}

main().catch((err) => {
  console.error('Error inicializando PostgreSQL:', err.code || '', err.message);
  process.exitCode = 1;
});
