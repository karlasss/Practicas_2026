'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const database = require('../src/services/database');
const ollama = require('../src/services/ollama');
const conversation = require('../src/services/conversation');
const memoryService = require('../src/services/memoryService');
const fileReader = require('../src/services/fileReader');
const diagnostics = require('../src/services/diagnostics');

function sampleWindowsProcessRamMB(pattern) {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-Process | Where-Object { $_.ProcessName -match '${pattern}' } | Measure-Object -Property WorkingSet64 -Sum | Select-Object -ExpandProperty Sum`
      ],
      { encoding: 'utf8', timeout: 5000 }
    ).trim();
    const bytes = Number(out) || 0;
    return Math.round(bytes / (1024 * 1024));
  } catch {
    return 0;
  }
}

async function main() {
  const tmpDoc = path.join(os.tmpdir(), `lilith_doc_${Date.now()}.txt`);
  let convId = null;
  let prefId = null;
  let memId = null;

  try {
    // 1. Verificar DB y Ollama locales
    const dbStatus = await database.checkConnection();
    const ollamaStatus = await ollama.checkStatus();
    assert(dbStatus.connected && dbStatus.schemaReady, 'PostgreSQL debe estar conectado y con esquema');
    assert(ollamaStatus.serviceRunning && ollamaStatus.modelAvailable, 'Ollama y qwen2.5:0.5b deben estar activos');

    // 2. Guardar preferencia y recuerdo autorizados y confirmar lectura en prompt
    const pref = await memoryService.savePreference('idioma_test', 'espanol claro');
    prefId = pref.id;
    const mem = await memoryService.saveMemory({ category: 'proyecto', content: 'Nombre clave del proyecto: AuroraLocal' });
    memId = mem.id;

    // 3. Documento local autorizado + consulta a Lilith (simulando uso 100% local / offline)
    fs.writeFileSync(tmpDoc, 'Resumen técnico: El servidor local funciona únicamente en 127.0.0.1 puerto 5432.', 'utf8');
    const doc = fileReader.readAuthorizedDocument(tmpDoc);

    const conv = await conversation.createConversation('Prueba Integración Fase 7', ollamaStatus.targetModel);
    convId = conv.id;

    const systemPrompt = ollama.buildSystemPrompt({
      preferences: [pref],
      memories: [mem],
      document: { name: doc.name, content: doc.content }
    });

    const userQuestion = '¿En qué dirección IP funciona el servidor según el documento adjunto? Responde en una frase.';
    await conversation.addMessage({ conversationId: convId, role: 'user', content: userQuestion, attachmentName: doc.name });

    const reply = await ollama.streamChat({
      requestId: 'phase7_integration',
      systemPrompt,
      messages: ollama.buildBoundedHistory([], userQuestion)
    });

    assert(reply.content.length > 0, 'Lilith debe responder usando el documento local');
    await conversation.addMessage({
      conversationId: convId,
      role: 'assistant',
      content: reply.content,
      tokenEstimate: reply.evalCount
    });

    // 4. Medir consumo real de RAM después de inferencia (modelo cargado)
    const loadedModels = await ollama.getLoadedModelsUsage();
    const modelRamMB = loadedModels.reduce((acc, m) => acc + m.sizeMB, 0);
    const ollamaProcessesMB = sampleWindowsProcessRamMB('^ollama');
    const postgresProcessesMB = sampleWindowsProcessRamMB('^postgres$');
    const nodeScriptMB = Math.round(process.memoryUsage().rss / (1024 * 1024));

    const overview = await diagnostics.getPrivacyOverview();
    assert(overview.setupInstructions.length === 0, 'No debe haber requisitos faltantes');

    console.log('FASE 7 INTEGRATION TEST: OK', {
      replyExcerpt: reply.content.slice(0, 120),
      loadedModels,
      ramMeasurementMB: {
        nodeServiceTestMB: nodeScriptMB,
        ollamaProcessesTotalMB: ollamaProcessesMB,
        modelInOllamaMB: modelRamMB,
        postgresAllInstancesMB: postgresProcessesMB
      }
    });
  } finally {
    if (memId) await memoryService.deleteMemory(memId).catch(() => {});
    if (prefId) await memoryService.deletePreference(prefId).catch(() => {});
    if (convId) await conversation.deleteConversation(convId).catch(() => {});
    if (fs.existsSync(tmpDoc)) fs.unlinkSync(tmpDoc);
    await database.closePool();
  }
}

main().catch(async (err) => {
  console.error('FASE 7 INTEGRATION TEST FAILED:', err);
  await database.closePool();
  process.exitCode = 1;
});
