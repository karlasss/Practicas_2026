'use strict';

const fs = require('fs');
const path = require('path');
const database = require('../src/services/database');

async function main() {
  const root = path.resolve(__dirname, '..');
  const requiredFiles = [
    'package.json',
    '.gitignore',
    '.env.example',
    'src/main/main.js',
    'src/main/security.js',
    'src/main/ipc.js',
    'src/preload/preload.js',
    'src/renderer/index.html',
    'src/renderer/css/styles.css',
    'src/renderer/js/app.js',
    'src/services/database.js',
    'src/database/database.sql',
    'src/database/migrations/001_initial_schema.sql'
  ];

  const missingFiles = requiredFiles.filter((rel) => !fs.existsSync(path.join(root, rel)));
  if (missingFiles.length > 0) {
    console.error('Archivos faltantes:', missingFiles);
    process.exitCode = 1;
    return;
  }

  console.log('Estructura de archivos Fase 2: OK');
  const dbStatus = await database.checkConnection();
  console.log('Diagnóstico PostgreSQL:', JSON.stringify(dbStatus, null, 2));
  await database.closePool();
}

main().catch(async (err) => {
  console.error('Error en verificación Fase 2:', err.message);
  await database.closePool();
  process.exitCode = 1;
});
