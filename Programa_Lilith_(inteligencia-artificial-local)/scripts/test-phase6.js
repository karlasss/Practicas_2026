'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const database = require('../src/services/database');
const ollama = require('../src/services/ollama');
const conversation = require('../src/services/conversation');
const fileReader = require('../src/services/fileReader');
const diagnostics = require('../src/services/diagnostics');

async function main() {
  const prevPgHost = process.env.PGHOST;
  const prevOllamaHost = process.env.OLLAMA_HOST;
  const tmpOversized = path.join(os.tmpdir(), `lilith_big_${Date.now()}.txt`);
  const tmpBinary = path.join(os.tmpdir(), `lilith_bin_${Date.now()}.txt`);
  const tmpDirTxt = path.join(os.tmpdir(), `lilith_dir_${Date.now()}.txt`);
  let sqliConvId = null;

  try {
    // 1. Bloqueo de hosts no locales en PostgreSQL y Ollama
    process.env.PGHOST = '8.8.8.8';
    assert.throws(() => database.getDbConfig(), /no permitido/i);
    process.env.PGHOST = prevPgHost || '127.0.0.1';

    process.env.OLLAMA_HOST = 'https://api.example.com';
    assert.throws(() => ollama.getOllamaConfig(), /no permitido/i);
    process.env.OLLAMA_HOST = prevOllamaHost || 'http://127.0.0.1:11434';

    // 2. Prueba de inyección SQL (consultas parametrizadas)
    const sqliPayload = "test'); DROP TABLE memories; --";
    const conv = await conversation.createConversation(sqliPayload, 'qwen2.5:0.5b');
    sqliConvId = conv.id;
    assert.strictEqual(conv.title, sqliPayload);
    const dbCheck = await database.checkConnection();
    assert(dbCheck.schemaReady, 'Las tablas deben permanecer intactas ante payloads SQL');

    // 3. Validación estricta de archivos (incluyendo carpeta renombrada a .txt)
    fs.mkdirSync(tmpDirTxt);
    assert.throws(() => fileReader.readAuthorizedDocument(tmpDirTxt), /archivo regular/i);
    fs.writeFileSync(tmpOversized, 'A'.repeat(600 * 1024), 'utf8');
    assert.throws(() => fileReader.readAuthorizedDocument(tmpOversized), /límite permitido/i);
    fs.writeFileSync(tmpBinary, 'abc\u0000def', 'utf8');
    assert.throws(() => fileReader.readAuthorizedDocument(tmpBinary), /binarios/i);

    // 4. Registro de security_logs y privacidad sin exposición de credenciales
    await diagnostics.logSecurityEvent('security_audit_test', 'info', 'Verificación automatizada Fase 6');
    const overview = await diagnostics.getPrivacyOverview();
    const serialized = JSON.stringify(overview);
    assert(!serialized.includes(process.env.PGPASSWORD || 'CAMBIA_ESTA'), 'No debe exponer PGPASSWORD');
    assert(overview.recentLogs.some((l) => l.event_type === 'security_audit_test'));

    console.log('FASE 6 SECURITY TEST: OK', {
      localHostsEnforced: true,
      sqliMitigated: true,
      fileValidationStrict: true,
      logsCount: overview.recentLogs.length
    });
  } finally {
    process.env.PGHOST = prevPgHost;
    process.env.OLLAMA_HOST = prevOllamaHost;
    if (sqliConvId) await conversation.deleteConversation(sqliConvId).catch(() => {});
    if (fs.existsSync(tmpDirTxt)) fs.rmdirSync(tmpDirTxt);
    if (fs.existsSync(tmpOversized)) fs.unlinkSync(tmpOversized);
    if (fs.existsSync(tmpBinary)) fs.unlinkSync(tmpBinary);
    await database.closePool();
  }
}

main().catch(async (err) => {
  console.error('FASE 6 SECURITY TEST FAILED:', err);
  await database.closePool();
  process.exitCode = 1;
});
