'use strict';

const { dialog, ipcMain } = require('electron');
const database = require('../services/database');
const ollama = require('../services/ollama');
const conversation = require('../services/conversation');
const memoryService = require('../services/memoryService');
const fileReader = require('../services/fileReader');
const diagnostics = require('../services/diagnostics');
const { isTrustedIpcSender } = require('./security');

const NO_DOC_ERROR = 'Solo se permiten documentos .txt y .md.';

const authorizedDocs = new Map();

function assertTrusted(event, allowedOriginPrefix) {
  if (!isTrustedIpcSender(event, allowedOriginPrefix)) {
    throw new Error('Origen IPC no autorizado.');
  }
}

/**
 * Registra los canales IPC autorizados.
 * @param {string} allowedOriginPrefix Prefijo file:// del directorio renderer
 */
function registerIpcHandlers(allowedOriginPrefix) {
  ipcMain.handle('lilith:get-system-status', async (event) => {
    assertTrusted(event, allowedOriginPrefix);
    const [dbStatus, ollamaStatus, resources] = await Promise.all([
      database.checkConnection(),
      ollama.checkStatus(),
      diagnostics.getResourceUsage()
    ]);

    return {
      appName: 'LILITH',
      electronSecurity: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      },
      database: dbStatus,
      ollama: ollamaStatus,
      resources,
      setupInstructions: diagnostics.buildMissingSetupInstructions(dbStatus, ollamaStatus),
      memoryMB: resources.nodeMainRssMB
    };
  });

  // --- Conversaciones ---
  ipcMain.handle('lilith:conversations-list', async (event) => {
    assertTrusted(event, allowedOriginPrefix);
    return conversation.listConversations(40);
  });

  ipcMain.handle('lilith:conversations-create', async (event) => {
    assertTrusted(event, allowedOriginPrefix);
    const config = ollama.getOllamaConfig();
    return conversation.createConversation('Nueva conversación', config.model);
  });

  ipcMain.handle('lilith:conversations-load', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    return conversation.getConversationMessages(payload?.conversationId);
  });

  ipcMain.handle('lilith:conversations-delete', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    const deleted = await conversation.deleteConversation(payload?.conversationId);
    return { deleted };
  });

  ipcMain.handle('lilith:conversations-clear-all', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    if (payload?.confirmed !== true) {
      await diagnostics.logSecurityEvent('history_clear_blocked', 'blocked', 'Intento de borrar historial sin confirmación.');
      throw new Error('Se requiere confirmación explícita para borrar todo el historial.');
    }
    const deletedCount = await conversation.clearAllConversations();
    await diagnostics.logSecurityEvent('history_cleared', 'info', `Historial eliminado (${deletedCount} conversaciones).`);
    return { deletedCount };
  });

  ipcMain.handle('lilith:privacy-overview', async (event) => {
    assertTrusted(event, allowedOriginPrefix);
    return diagnostics.getPrivacyOverview();
  });

  // --- Memoria personal y preferencias autorizadas ---
  ipcMain.handle('lilith:memory-list', async (event) => {
    assertTrusted(event, allowedOriginPrefix);
    const [preferences, memories] = await Promise.all([
      memoryService.listPreferences(),
      memoryService.listMemories()
    ]);
    return { preferences, memories };
  });

  ipcMain.handle('lilith:memory-save', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    if (payload?.confirmed !== true) {
      await diagnostics.logSecurityEvent('unconfirmed_memory_blocked', 'blocked', 'Guardado de memoria rechazado sin confirmación.');
      throw new Error('Se requiere confirmación explícita del usuario para guardar recuerdos.');
    }
    const saved = await memoryService.saveMemory({
      category: payload.category,
      content: payload.content,
      sourceConversationId: payload.sourceConversationId ?? null
    });
    await diagnostics.logSecurityEvent('memory_saved', 'info', `Memoria autorizada (${saved.category}).`);
    return saved;
  });

  ipcMain.handle('lilith:memory-delete', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    return { deleted: await memoryService.deleteMemory(payload?.id) };
  });

  ipcMain.handle('lilith:preference-save', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    if (payload?.confirmed !== true) {
      await diagnostics.logSecurityEvent('unconfirmed_pref_blocked', 'blocked', 'Guardado de preferencia rechazado sin confirmación.');
      throw new Error('Se requiere confirmación explícita del usuario para guardar preferencias.');
    }
    return memoryService.savePreference(payload.key, payload.value);
  });

  ipcMain.handle('lilith:preference-delete', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    return { deleted: await memoryService.deletePreference(payload?.id) };
  });

  // --- Selección segura de documentos locales (.txt / .md) ---
  ipcMain.handle('lilith:document-select', async (event) => {
    assertTrusted(event, allowedOriginPrefix);

    const picked = await dialog.showOpenDialog({
      title: 'Seleccionar documento local (TXT o MD)',
      properties: ['openFile'],
      filters: [{ name: 'Documentos de texto (*.txt, *.md)', extensions: ['txt', 'md'] }]
    });

    if (picked.canceled || !picked.filePaths?.length) {
      return null;
    }

    let doc;
    try {
      doc = fileReader.readAuthorizedDocument(picked.filePaths[0]);
    } catch (err) {
      await diagnostics.logSecurityEvent('document_rejected', 'blocked', err.message || 'Documento rechazado.');
      throw err;
    }

    if (!fileReader.isAllowedFileName(doc.name)) {
      await diagnostics.logSecurityEvent('document_rejected', 'blocked', 'Extensión no permitida tras selección.');
      throw new Error(NO_DOC_ERROR);
    }

    await diagnostics.logSecurityEvent('document_read', 'info', `Lectura autorizada (${doc.extension}, ${doc.sizeBytes} bytes).`);
    const docId = `doc_${Date.now()}`;
    if (authorizedDocs.size >= 3) {
      const oldestKey = authorizedDocs.keys().next().value;
      authorizedDocs.delete(oldestKey);
    }
    authorizedDocs.set(docId, doc);

    return {
      docId,
      name: doc.name,
      extension: doc.extension,
      sizeBytes: doc.sizeBytes,
      truncated: doc.truncated
    };
  });

  // --- Chat con streaming + persistencia PostgreSQL + memoria autorizada ---
  ipcMain.handle('lilith:chat-send', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);

    if (!payload || typeof payload !== 'object') {
      throw new Error('Solicitud de chat inválida.');
    }

    const requestId = typeof payload.requestId === 'string' && payload.requestId.length <= 64
      ? payload.requestId
      : `req_${Date.now()}`;
    const userMessage = typeof payload.message === 'string' ? payload.message.trim() : '';

    if (!userMessage || userMessage.length > 16000) {
      throw new Error('El mensaje debe tener entre 1 y 16,000 caracteres.');
    }

    const config = ollama.getOllamaConfig();
    const preflight = await ollama.checkStatus(config.model);
    if (!preflight.serviceRunning || !preflight.modelAvailable) {
      throw new Error(preflight.error || 'Ollama o el modelo solicitado no están disponibles.');
    }

    let conversationId = Number.isInteger(payload.conversationId) ? payload.conversationId : null;
    if (!conversationId) {
      const created = await conversation.createConversation('Nueva conversación', config.model);
      conversationId = created.id;
    }

    // Documento recién adjuntado (validado y leído en el backend) o ya activo en esta conversación.
    let newDoc = null;
    if (typeof payload.docId === 'string' && payload.docId) {
      newDoc = authorizedDocs.get(payload.docId) || null;
      if (!newDoc) {
        throw new Error('El documento adjunto ya no está disponible. Vuelve a adjuntarlo.');
      }
      if (!fileReader.isAllowedFileName(newDoc.name)) {
        await diagnostics.logSecurityEvent('document_rejected', 'blocked', 'Adjunto no autorizado o con extensión no permitida.');
        throw new Error(NO_DOC_ERROR);
      }
    }

    const [{ messages: dbHistory }, preferences, memories] = await Promise.all([
      conversation.getConversationMessages(conversationId, 40),
      memoryService.listPreferences(),
      memoryService.listMemories()
    ]);

    if (newDoc) {
      await conversation.saveConversationDocument(conversationId, newDoc);
      authorizedDocs.delete(payload.docId);
    }
    const activeDoc = newDoc || await conversation.getConversationDocument(conversationId);

    await conversation.addMessage({
      conversationId,
      role: 'user',
      content: userMessage,
      attachmentName: newDoc ? newDoc.name : null
    });

    const boundedMessages = ollama.buildBoundedHistory(dbHistory, userMessage);
    const promptContext = { preferences, memories: memories.slice(0, 12) };
    const numCtx = ollama.getEffectiveNumCtx(Boolean(activeDoc));
    const systemPrompt = ollama.buildSystemPrompt({
      ...promptContext,
      document: activeDoc ? ollama.fitDocumentToContext(activeDoc, promptContext, boundedMessages, numCtx) : null
    });

    const result = await ollama.streamChat({
      requestId,
      systemPrompt,
      messages: boundedMessages,
      numCtx,
      onToken: (token, fullText) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('lilith:chat-chunk', { requestId, token, fullText });
        }
      }
    });

    const finalAssistantText = result.content || (result.aborted ? '[Generación detenida]' : '');
    if (finalAssistantText) {
      await conversation.addMessage({
        conversationId,
        role: 'assistant',
        content: finalAssistantText,
        tokenEstimate: result.evalCount || 0
      });
    }

    return {
      ...result,
      conversationId,
      suggestedSave: memoryService.detectSaveSuggestion(userMessage)
    };
  });

  ipcMain.handle('lilith:chat-stop', async (event, payload) => {
    assertTrusted(event, allowedOriginPrefix);
    const requestId = typeof payload?.requestId === 'string' ? payload.requestId : undefined;
    return { stopped: ollama.stopGeneration(requestId) };
  });
}

module.exports = {
  registerIpcHandlers
};
