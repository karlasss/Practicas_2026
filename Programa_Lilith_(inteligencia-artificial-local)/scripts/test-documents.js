'use strict';

/**
 * Prueba de lectura de documentos TXT/MD (sin PostgreSQL ni Ollama reales).
 * - Usa el fileReader, ollama.js e ipc.js reales.
 * - Simula Electron, la capa de datos y un servidor Ollama local falso que registra lo que recibe.
 * Ejecutar: node scripts/test-documents.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const Module = require('module');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilith_docs_'));
let nextPickedPath = null;
const handlers = new Map();

// --- Dobles de prueba (se inyectan en la caché de require) ---
function inject(relPath, exports) {
  const resolved = require.resolve(path.join(root, relPath));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
const electronStub = {
  ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
  dialog: { showOpenDialog: async () => ({ canceled: !nextPickedPath, filePaths: nextPickedPath ? [nextPickedPath] : [] }) }
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, ...rest);
};

const store = { conversations: new Map(), docs: new Map(), messages: [], nextId: 1 };
inject('src/services/database.js', { checkConnection: async () => ({}), closePool: async () => {} });
inject('src/services/diagnostics.js', {
  logSecurityEvent: async () => {},
  getPrivacyOverview: async () => ({}),
  getResourceUsage: async () => ({}),
  buildMissingSetupInstructions: () => []
});
inject('src/services/memoryService.js', {
  listPreferences: async () => [],
  listMemories: async () => [],
  detectSaveSuggestion: () => null
});
inject('src/services/conversation.js', {
  createConversation: async () => { const id = store.nextId++; store.conversations.set(id, true); return { id }; },
  getConversationMessages: async (id) => ({ messages: store.messages.filter((m) => m.conversationId === id) }),
  addMessage: async (m) => { store.messages.push(m); },
  saveConversationDocument: async (id, doc) => { store.docs.set(id, doc); },
  getConversationDocument: async (id) => store.docs.get(id) || null,
  listConversations: async () => [], deleteConversation: async () => true, clearAllConversations: async () => 0
});

// --- Servidor Ollama falso (solo 127.0.0.1) ---
const received = [];
const fakeOllama = http.createServer((req, res) => {
  if (req.url === '/api/tags') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ models: [{ name: 'qwen2.5:0.5b' }] }));
    return;
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const parsed = JSON.parse(body);
    received.push(parsed);
    res.write(JSON.stringify({ message: { content: 'ok' } }) + '\n');
    res.end(JSON.stringify({ done: true, eval_count: 1 }) + '\n');
  });
});

async function main() {
  await new Promise((r) => fakeOllama.listen(0, '127.0.0.1', r));
  process.env.OLLAMA_HOST = `http://127.0.0.1:${fakeOllama.address().port}`;
  process.env.OLLAMA_MODEL = 'qwen2.5:0.5b';
  process.env.LILITH_OLLAMA_NUM_CTX = '2048'; // valor típico que provocaba el error

  const fileReader = require(path.join(root, 'src/services/fileReader.js'));
  const { registerIpcHandlers } = require(path.join(root, 'src/main/ipc.js'));
  registerIpcHandlers('file:///fake/renderer');
  const event = { senderFrame: { url: 'file:///fake/renderer/index.html' }, sender: { isDestroyed: () => false, send() {} } };
  const call = (name, payload) => handlers.get(name)(event, payload);

  const write = (name, data) => { const p = path.join(tmpDir, name); fs.writeFileSync(p, data); return p; };
  const results = [];
  const ok = (label) => { results.push(label); console.log('  ✔', label); };

  // 1. TXT y MD se leen realmente
  const txtPath = write('prueba1.txt', 'La clave secreta del proyecto es ZAFIRO-7391.\nEl servidor usa el puerto 5432.\n');
  const mdPath = write('notas.md', '# Notas\n\n- Responsable: Marta Quispe\n- Entrega: 14 de marzo\n');
  const hashBefore = fs.readFileSync(txtPath).toString('hex') + fs.readFileSync(mdPath).toString('hex');
  const txt = fileReader.readAuthorizedDocument(txtPath);
  const md = fileReader.readAuthorizedDocument(mdPath);
  assert(txt.content.includes('ZAFIRO-7391') && md.content.includes('Marta Quispe'));
  ok('fileReader extrae el contenido real de .txt y .md');

  // 2. Variantes de codificación
  const bom = write('bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Canción española')]));
  assert.strictEqual(fileReader.readAuthorizedDocument(bom).content, 'Canción española');
  const ansi = write('ansi.txt', Buffer.from([0x43, 0x61, 0x66, 0xe9]));
  assert.strictEqual(fileReader.readAuthorizedDocument(ansi).content, 'Café');
  const u16 = write('u16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hola ñandú', 'utf16le')]));
  assert.strictEqual(fileReader.readAuthorizedDocument(u16).content, 'Hola ñandú');
  ok('UTF-8 con BOM, ANSI (Windows-1252) y UTF-16 se decodifican bien');

  // 3. Rechazo de formatos no permitidos (backend)
  for (const name of ['a.pdf', 'a.docx', 'a.png', 'a.exe', 'a.csv', 'a.txt.exe', 'sinextension']) {
    assert.throws(() => fileReader.readAuthorizedDocument(write(name, 'texto')), /\.txt o \.md/i, name);
  }
  assert.throws(() => fileReader.readAuthorizedDocument(write('falso.txt', '%PDF-1.7 contenido')), /PDF/);
  assert.throws(() => fileReader.readAuthorizedDocument(write('falso.md', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))), /PNG/);
  assert.throws(() => fileReader.readAuthorizedDocument(write('falso2.txt', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]))), /ZIP|DOCX/);
  assert.throws(() => fileReader.readAuthorizedDocument(write('vacio.txt', '   \n')), /vacío/);
  ok('PDF, DOCX, PNG, EXE, CSV y sin extensión son rechazados; PDF/PNG/DOCX renombrados a .txt/.md también');

  // 4. IPC: adjuntar .txt y preguntar -> Ollama recibe el contenido
  nextPickedPath = txtPath;
  const attached = await call('lilith:document-select');
  assert(attached.docId && attached.name === 'prueba1.txt');
  assert(!('content' in attached), 'El renderer no debe recibir el contenido completo');
  const r1 = await call('lilith:chat-send', { requestId: 'r1', conversationId: null, docId: attached.docId, message: '¿Cuál es la clave secreta?' });
  const sys1 = received[0].messages[0].content;
  assert(sys1.includes('ZAFIRO-7391') && sys1.includes('prueba1.txt'));
  assert(received[0].options.num_ctx >= 4096, 'Con documento debe usarse contexto >= 4096');
  ok('Ollama recibe el texto real del .txt y num_ctx sube a >= 4096 aunque .env tenga 2048');

  // 5. El contexto se conserva en mensajes siguientes de la MISMA conversación
  await call('lilith:chat-send', { requestId: 'r2', conversationId: r1.conversationId, docId: null, message: 'Resúmelo en una frase.' });
  assert(received[1].messages[0].content.includes('ZAFIRO-7391'));
  await call('lilith:chat-send', { requestId: 'r3', conversationId: r1.conversationId, docId: null, message: 'Y ¿qué puerto usa?' });
  assert(received[2].messages[0].content.includes('puerto 5432'));
  ok('El documento sigue disponible en preguntas posteriores de la misma conversación');

  // 6. No se filtra a otra conversación
  const rOther = await call('lilith:chat-send', { requestId: 'r4', conversationId: null, docId: null, message: 'Hola' });
  assert(rOther.conversationId !== r1.conversationId);
  assert(!received[3].messages[0].content.includes('ZAFIRO-7391'));
  ok('Una conversación nueva no hereda el documento');

  // 7. Adjuntar .md en otra conversación
  nextPickedPath = mdPath;
  const attachedMd = await call('lilith:document-select');
  const rMd = await call('lilith:chat-send', { requestId: 'r5', conversationId: rOther.conversationId, docId: attachedMd.docId, message: 'Explica las notas' });
  assert(received[4].messages[0].content.includes('Marta Quispe'));
  ok('Un .md adjunto se entrega a Ollama correctamente');

  // 8. Backend: IPC rechaza selección de formato no permitido y docId inventado
  nextPickedPath = write('informe.pdf', 'x');
  await assert.rejects(() => call('lilith:document-select'), /\.txt o \.md/i);
  await assert.rejects(() => call('lilith:chat-send', { requestId: 'r6', conversationId: null, docId: 'doc_inventado', message: 'hola' }), /ya no está disponible/);
  ok('IPC rechaza .pdf y adjuntos no autorizados');

  // 9. Documento grande: se recorta para caber en el contexto y se avisa al modelo
  const big = write('grande.txt', 'palabra '.repeat(20000)); // ~160 KB
  nextPickedPath = big;
  const attachedBig = await call('lilith:document-select');
  assert(attachedBig.truncated === true);
  await call('lilith:chat-send', { requestId: 'r7', conversationId: null, docId: attachedBig.docId, message: 'Resume' });
  const last = received[received.length - 1];
  const approxTokens = (last.messages.map((m) => m.content).join('').length) / 3;
  assert(approxTokens < last.options.num_ctx - 400, `Prompt (${Math.round(approxTokens)} tok) debe caber en num_ctx ${last.options.num_ctx}`);
  assert(last.messages[0].content.includes('extracto inicial'));
  ok('Un documento grande se recorta para caber en el contexto y se avisa al modelo');

  // 10. Archivos originales intactos
  const hashAfter = fs.readFileSync(txtPath).toString('hex') + fs.readFileSync(mdPath).toString('hex');
  assert.strictEqual(hashBefore, hashAfter);
  ok('Los archivos originales no fueron modificados');

  // 11. Validación del frontend (chat.js) con DOM simulado
  const vm = require('vm');
  const classList = () => ({ add() {}, remove() {}, toggle() {} });
  const el = () => ({ classList: classList(), addEventListener() {}, appendChild() {}, append() {}, replaceChildren() {}, style: {}, set textContent(v) { this._t = v; }, get textContent() { return this._t || ''; }, closest: () => null });
  const sandbox = { window: {}, document: { getElementById: () => el(), querySelectorAll: () => [], createElement: () => el() }, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/renderer/js/chat.js'), 'utf8'), sandbox);
  assert(sandbox.window.LilithChat, 'chat.js debe cargar');
  const chatSrc = fs.readFileSync(path.join(root, 'src/renderer/js/chat.js'), 'utf8');
  assert(/ALLOWED_DOC_EXTENSIONS = \['\.txt', '\.md'\]/.test(chatSrc) && /Formato no permitido/.test(chatSrc));
  ok('El frontend valida la extensión (.txt/.md) antes de aceptar el adjunto');

  console.log(`\nPRUEBA DE DOCUMENTOS TXT/MD: OK (${results.length} verificaciones)`);
}

main()
  .catch((err) => { console.error('\nPRUEBA FALLIDA:', err); process.exitCode = 1; })
  .finally(() => { fakeOllama.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });
