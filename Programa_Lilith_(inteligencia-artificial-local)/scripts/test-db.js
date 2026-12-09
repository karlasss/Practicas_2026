'use strict';

const database = require('../src/services/database');

async function main() {
  const status = await database.checkConnection();
  console.log(JSON.stringify(status, null, 2));
  await database.closePool();

  if (!status.connected || !status.schemaReady) {
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error('Error ejecutando prueba de PostgreSQL:', err.message);
  await database.closePool();
  process.exitCode = 1;
});
