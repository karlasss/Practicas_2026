'use strict';

window.LilithChat = (() => {
  const state = {
    conversationId: null,
    messageCount: 0,
    attachedDoc: null,
    pendingSave: null,
    isStreaming: false,
    activeRequestId: null,
    activeBubble: null
  };

  const els = {
    welcome: document.getElementById('welcome-panel'),
    messages: document.getElementById('chat-messages'),
    typing: document.getElementById('typing-indicator'),
    errorBanner: document.getElementById('chat-error-banner'),
    confirmBanner: document.getElementById('memory-confirm-banner'),
    confirmText: document.getElementById('memory-confirm-text'),
    btnConfirmSave: document.getElementById('btn-confirm-save'),
    btnDismissSave: document.getElementById('btn-dismiss-save'),
    attachmentChip: document.getElementById('attachment-chip'),
    attachmentLabel: document.getElementById('attachment-label'),
    btnRemoveAttachment: document.getElementById('btn-remove-attachment'),
    form: document.getElementById('chat-form'),
    input: document.getElementById('chat-input'),
    btnSend: document.getElementById('btn-send'),
    btnStop: document.getElementById('btn-stop'),
    btnAttach: document.getElementById('btn-attach'),
    sessionInfo: document.getElementById('sidebar-session-info')
  };

  function showError(msg) {
    els.errorBanner.textContent = msg;
    els.errorBanner.classList.remove('hidden');
  }

  function clearError() {
    els.errorBanner.textContent = '';
    els.errorBanner.classList.add('hidden');
  }

  function clearPendingSave() {
    state.pendingSave = null;
    els.confirmBanner.classList.add('hidden');
    els.confirmText.textContent = '';
  }

  function showPendingSave(suggestion) {
    if (!suggestion) return;
    state.pendingSave = suggestion;
    const label = suggestion.type === 'preference' ? 'preferencia' : 'recuerdo personal';
    els.confirmText.textContent = `¿Autorizas guardar esta ${label} en PostgreSQL?: "${suggestion.content}"`;
    els.confirmBanner.classList.remove('hidden');
  }

  const ALLOWED_DOC_EXTENSIONS = ['.txt', '.md'];

  function hasAllowedExtension(fileName) {
    const lower = String(fileName || '').trim().toLowerCase();
    return ALLOWED_DOC_EXTENSIONS.some((ext) => lower.endsWith(ext) && lower.length > ext.length);
  }

  function setAttachment(doc) {
    if (doc && !hasAllowedExtension(doc.name)) {
      showError('Formato no permitido. Solo se aceptan archivos .txt y .md.');
      doc = null;
    }
    state.attachedDoc = doc;
    if (!doc) {
      els.attachmentChip.classList.add('hidden');
      els.attachmentLabel.textContent = '';
      return;
    }
    const kb = Math.max(1, Math.round(doc.sizeBytes / 1024));
    const truncNote = doc.truncated ? ' (extracto acotado)' : '';
    els.attachmentLabel.textContent = `Documento adjunto: ${doc.name} · ${kb} KB${truncNote}`;
    els.attachmentChip.classList.remove('hidden');
  }

  function appendMessage(role, content, attachmentName = null) {
    els.welcome.classList.add('hidden');

    const row = document.createElement('div');
    row.className = `msg-row ${role}`;

    const meta = document.createElement('span');
    meta.className = 'msg-meta';
    meta.textContent = role === 'user' ? 'Tú' : 'Lilith';

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (attachmentName) {
      const att = document.createElement('div');
      att.className = 'msg-attachment';
      att.textContent = `[Archivo: ${attachmentName}]`;
      bubble.appendChild(att);
    }

    const textNode = document.createElement('span');
    textNode.textContent = content;
    bubble.appendChild(textNode);

    row.append(meta, bubble);
    els.messages.appendChild(row);
    els.messages.scrollTop = els.messages.scrollHeight;
    return textNode;
  }

  function setStreamingUi(active) {
    state.isStreaming = active;
    els.btnSend.disabled = active;
    els.btnStop.classList.toggle('hidden', !active);
    els.typing.classList.toggle('hidden', !active);
  }

  function updateSessionInfo() {
    if (!state.conversationId) {
      els.sessionInfo.textContent = 'Nueva conversación local';
      return;
    }
    els.sessionInfo.textContent = `Conversación #${state.conversationId} · ${state.messageCount} mensajes`;
  }

  function resetConversation() {
    if (state.isStreaming && state.activeRequestId) {
      window.lilith.stopChat(state.activeRequestId).catch(() => {});
    }
    state.conversationId = null;
    state.messageCount = 0;
    state.activeRequestId = null;
    state.activeBubble = null;
    setAttachment(null);
    clearPendingSave();
    setStreamingUi(false);
    clearError();
    els.messages.replaceChildren();
    els.welcome.classList.remove('hidden');
    updateSessionInfo();
    els.input.focus();
  }

  async function loadConversation(conversationId) {
    if (state.isStreaming && state.activeRequestId) {
      window.lilith.stopChat(state.activeRequestId).catch(() => {});
      state.activeRequestId = null;
      state.activeBubble = null;
      setStreamingUi(false);
    }
    clearError();
    clearPendingSave();
    setAttachment(null);

    const data = await window.lilith.loadConversation(conversationId);
    state.conversationId = data.conversation.id;
    state.messageCount = data.messages.length;
    els.messages.replaceChildren();

    if (data.messages.length === 0) {
      els.welcome.classList.remove('hidden');
    } else {
      els.welcome.classList.add('hidden');
      data.messages.forEach((m) => {
        appendMessage(m.role, m.content, m.attachment_name);
      });
    }
    updateSessionInfo();
  }

  async function sendMessage(rawText) {
    const text = (rawText ?? els.input.value).trim();
    if (!text || state.isStreaming) return;

    clearError();
    clearPendingSave();
    els.input.value = '';
    els.input.style.height = 'auto';

    const docUsed = state.attachedDoc;
    appendMessage('user', text, docUsed ? docUsed.name : null);
    const assistantTextNode = appendMessage('assistant', '');

    const requestId = `chat_${Date.now()}`;
    state.activeRequestId = requestId;
    state.activeBubble = assistantTextNode;
    setStreamingUi(true);

    try {
      const result = await window.lilith.sendChat({
        requestId,
        conversationId: state.conversationId,
        docId: docUsed ? docUsed.docId : null,
        message: text
      });

      if (state.activeRequestId !== requestId) {
        // El usuario cambió de conversación mientras se generaba: no tocar la vista actual.
        if (typeof window.LilithAppRefreshHistory === 'function') window.LilithAppRefreshHistory();
        return;
      }

      state.conversationId = result.conversationId;
      const finalText = result.content || (result.aborted ? '[Generación detenida]' : '');
      assistantTextNode.textContent = finalText;
      state.messageCount += finalText ? 2 : 1;
      setAttachment(null);
      updateSessionInfo();

      if (result.suggestedSave) {
        showPendingSave(result.suggestedSave);
      }
      if (typeof window.LilithAppRefreshHistory === 'function') {
        window.LilithAppRefreshHistory();
      }
    } catch (err) {
      assistantTextNode.closest('.msg-row')?.remove();
      if (state.activeRequestId === requestId) {
        showError(err.message || 'No se pudo procesar el mensaje.');
      }
    } finally {
      if (state.activeRequestId === requestId) {
        state.activeRequestId = null;
        state.activeBubble = null;
        setStreamingUi(false);
        els.messages.scrollTop = els.messages.scrollHeight;
      }
    }
  }

  function init() {
    window.lilith.onChatChunk(({ requestId, fullText }) => {
      if (requestId === state.activeRequestId && state.activeBubble) {
        state.activeBubble.textContent = fullText;
        els.messages.scrollTop = els.messages.scrollHeight;
      }
    });

    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage();
    });

    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    els.input.addEventListener('input', () => {
      els.input.style.height = 'auto';
      els.input.style.height = `${Math.min(els.input.scrollHeight, 150)}px`;
    });

    els.btnStop.addEventListener('click', async () => {
      if (state.activeRequestId) {
        await window.lilith.stopChat(state.activeRequestId);
      }
    });

    els.btnAttach.addEventListener('click', async () => {
      clearError();
      try {
        const doc = await window.lilith.selectDocument();
        if (doc) setAttachment(doc);
      } catch (err) {
        showError(err.message || 'No se pudo leer el documento seleccionado.');
      }
    });

    els.btnRemoveAttachment.addEventListener('click', () => setAttachment(null));

    els.btnConfirmSave.addEventListener('click', async () => {
      if (!state.pendingSave) return;
      try {
        if (state.pendingSave.type === 'preference') {
          await window.lilith.savePreference({
            confirmed: true,
            key: state.pendingSave.key || 'estilo_respuesta',
            value: state.pendingSave.content
          });
        } else {
          await window.lilith.saveMemory({
            confirmed: true,
            category: state.pendingSave.category || 'general',
            content: state.pendingSave.content,
            sourceConversationId: state.conversationId
          });
        }
        clearPendingSave();
        window.LilithMemory?.refresh();
      } catch (err) {
        showError(err.message || 'No se pudo guardar la memoria.');
      }
    });

    els.btnDismissSave.addEventListener('click', clearPendingSave);

    document.querySelectorAll('.suggestion-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        sendMessage(chip.getAttribute('data-prompt') || '');
      });
    });

    updateSessionInfo();
  }

  return {
    getActiveConversationId: () => state.conversationId,
    init,
    loadConversation,
    resetConversation
  };
})();
