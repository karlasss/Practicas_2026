'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const database = require('../src/services/database');
const conversation = require('../src/services/conversation');
const memoryService = require('../src/services/memoryService');
const fileReader = require('../src/services/fileReader');

async function main() {
  let createdConvId = null;
  let createdPrefId = null;
  let createdMemId = null;
  const tmpTxt = path.join(os.tmpdir(), `lilith_test_${Date.now()}.md`);
  const tmpBad = path.join(os.tmpdir(), `lilith_test_${Date.now()}.js`);

  try {
    // 1. Conversaciones y mensajes en PostgreSQL
    const conv = await conversation.createConversation('Nueva conversación', 'qwen2.5:0.5b');
    createdConvId = conv.id;
    assert(Number.isInteger(createdConvId), 'Debe crear conversación con ID');

    await conversation.addMessage({ conversationId: createdConvId, role: 'user', content: 'Hola Lilith de prueba' });
    await conversation.addMessage({ conversationId: createdConvId, role: 'assistant', content: 'Hola, aquí estoy.' });

    const loaded = await conversation.getConversationMessages(createdConvId);
    assert.strictEqual(loaded.messages.length, 2, 'Deben persistir 2 mensajes');
    assert.strictEqual(loaded.conversation.title, 'Hola Lilith de prueba', 'El título debe actualizarse automáticamente');

    // 2. Preferencias y memorias autorizadas
    const pref = await memoryService.savePreference('prueba_fase5', 'respuestas breves');
    createdPrefId = pref.id;
    const mem = await memoryService.saveMemory({ category: 'nota', content: 'Proyecto local de prueba', sourceConversationId: createdConvId });
    createdMemId = mem.id;

    const prefs = await memoryService.listPreferences();
    const mems = await memoryService.listMemories();
    assert(prefs.some((p) => p.id === createdPrefId), 'La preferencia debe persistir');
    assert(mems.some((m) => m.id === createdMemId), 'La memoria debe persistir');

    // 3. Lector seguro de archivos
    fs.writeFileSync(tmpTxt, '# Nota\nContenido local seguro.', 'utf8');
    fs.writeFileSync(tmpBad, 'console.log(1);', 'utf8');

    const doc = fileReader.readAuthorizedDocument(tmpTxt);
    assert.strictEqual(doc.extension, '.md');
    assert(doc.content.includes('Contenido local seguro.'));

    let rejectedBadExt = false;
    try {
      fileReader.readAuthorizedDocument(tmpBad);
    } catch {
      rejectedBadExt = true;
    }
    assert(rejectedBadExt, 'Debe rechazar extensiones distintas a .txt/.md');

    console.log('FASE 5 SERVICES TEST: OK', {
      conversationId: createdConvId,
      persistedMessages: loaded.messages.length,
      preferenceId: createdPrefId,
      memoryId: createdMemId,
      docName: doc.name,
      rejectedBadExt
    });
  } finally {
    if (createdMemId) await memoryService.deleteMemory(createdMemId).catch(() => {});
    if (createdPrefId) await memoryService.deletePreference(createdPrefId).catch(() => {});
    if (createdConvId) await conversation.deleteConversation(createdConvId).catch(() => {});
    if (fs.existsSync(tmpTxt)) fs.unlinkSync(tmpTxt);
    if (fs.existsSync(tmpBad)) fs.unlinkSync(tmpBad);
    await database.closePool();
  }
}

main().catch(async (err) => {
  console.error('FASE 5 TEST FAILED:', err);
  await database.closePool();
  process.exitCode = 1;
});
