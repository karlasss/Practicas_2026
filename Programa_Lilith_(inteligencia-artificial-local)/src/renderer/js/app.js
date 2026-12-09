'use strict';

(() => {
  const navButtons = document.querySelectorAll('.nav-item');
  const views = document.querySelectorAll('.view');

  function switchView(viewName) {
    navButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    views.forEach((view) => {
      view.classList.toggle('active', view.id === `view-${viewName}`);
    });
  }

  function renderDiagnosticRows(containerId, rows) {
    const container = document.getElementById(containerId);
    container.replaceChildren();

    rows.forEach(({ label, value, tone }) => {
      const row = document.createElement('div');
      row.className = 'diag-row';

      const labelEl = document.createElement('span');
      labelEl.className = 'diag-label';
      labelEl.textContent = label;

      const valueEl = document.createElement('span');
      valueEl.className = `diag-value ${tone || ''}`.trim();
      valueEl.textContent = value;

      row.append(labelEl, valueEl);
      container.appendChild(row);
    });
  }

  async function refreshHistory() {
    const listEl = document.getElementById('history-list');
    listEl.replaceChildren();

    try {
      const conversations = await window.lilith.listConversations();
      if (!conversations || conversations.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'muted-text';
        empty.textContent = 'Aún no hay conversaciones guardadas en PostgreSQL.';
        listEl.appendChild(empty);
        return;
      }

      conversations.forEach((conv) => {
        const card = document.createElement('div');
        card.className = 'item-card';

        const main = document.createElement('div');
        main.className = 'item-main';

        const title = document.createElement('span');
        title.className = 'item-title';
        title.textContent = conv.title;

        const sub = document.createElement('span');
        sub.className = 'item-sub';
        sub.textContent = `${conv.message_count} mensajes · ${conv.model_name} · ${new Date(conv.updated_at).toLocaleString()}`;

        main.append(title, sub);

        const actions = document.createElement('div');
        actions.className = 'item-actions';

        const openBtn = document.createElement('button');
        openBtn.className = 'btn-secondary';
        openBtn.type = 'button';
        openBtn.textContent = 'Abrir';
        openBtn.addEventListener('click', async () => {
          await window.LilithChat.loadConversation(conv.id);
          switchView('chat');
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'btn-ghost';
        delBtn.type = 'button';
        delBtn.textContent = 'Eliminar';
        delBtn.addEventListener('click', async () => {
          await window.lilith.deleteConversation(conv.id);
          if (window.LilithChat.getActiveConversationId() === conv.id) {
            window.LilithChat.resetConversation();
          }
          refreshHistory();
        });

        actions.append(openBtn, delBtn);
        card.append(main, actions);
        listEl.appendChild(card);
      });
    } catch (err) {
      const p = document.createElement('p');
      p.className = 'muted-text';
      p.textContent = err.message || 'Error leyendo el historial.';
      listEl.appendChild(p);
    }
  }

  async function refreshSystemStatus() {
    const barAi = document.getElementById('bar-ai-status');
    const barModel = document.getElementById('bar-model');
    const barDb = document.getElementById('bar-db-status');
    const dotAi = document.getElementById('dot-ai');
    const dotDb = document.getElementById('dot-db');

    try {
      const status = await window.lilith.getSystemStatus();
      const aiReady = Boolean(status.ollama?.serviceRunning && status.ollama?.modelAvailable);
      const dbReady = Boolean(status.database?.connected && status.database?.schemaReady);

      barAi.textContent = aiReady ? 'Activo' : 'No disponible';
      dotAi.className = `status-dot ${aiReady ? 'ok' : 'warn'}`;

      barModel.textContent = status.ollama?.targetModel || '—';

      barDb.textContent = dbReady ? 'Conectado' : 'Desconectado';
      dotDb.className = `status-dot ${dbReady ? 'ok' : 'warn'}`;

      if (Array.isArray(status.setupInstructions) && status.setupInstructions.length > 0) {
        const banner = document.getElementById('chat-error-banner');
        banner.textContent = `Configuración inicial requerida: ${status.setupInstructions.join(' ')}`;
        banner.classList.remove('hidden');
      }

      renderDiagnosticRows('settings-grid', [
        { label: 'Ruta ejecutable Ollama', value: status.ollama?.executablePath || 'No detectado' },
        { label: 'Modelos locales disponibles', value: (status.ollama?.availableModels || []).join(', ') || 'Ninguno' },
        { label: 'Versión PostgreSQL', value: status.database?.serverVersion || 'No disponible' },
        { label: 'RAM Electron (todos los procesos)', value: `${status.resources?.electronTotalMB ?? status.memoryMB} MB` },
        { label: 'RAM proceso Main (Node.js)', value: `${status.resources?.nodeMainRssMB ?? status.memoryMB} MB RSS` },
        {
          label: 'RAM Modelo IA cargado',
          value: status.resources?.modelRamMB ? `${status.resources.modelRamMB} MB` : '0 MB (se carga al chatear)'
        },
        {
          label: 'Comprobación de requisitos',
          value: status.setupInstructions?.length ? status.setupInstructions.join(' | ') : 'Todos los requisitos locales listos',
          tone: status.setupInstructions?.length ? 'warn' : 'ok'
        }
      ]);
    } catch (err) {
      barAi.textContent = 'Error';
      barDb.textContent = 'Error';
    }
  }

  window.LilithAppRefreshHistory = refreshHistory;

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
      if (btn.dataset.view === 'history') refreshHistory();
      if (btn.dataset.view === 'memory') window.LilithMemory.refresh();
      if (btn.dataset.view === 'privacy') window.LilithPrivacy.refresh();
      if (btn.dataset.view === 'settings') refreshSystemStatus();
    });
  });

  document.getElementById('btn-new-chat').addEventListener('click', () => {
    switchView('chat');
    window.LilithChat.resetConversation();
  });

  document.getElementById('btn-refresh-history').addEventListener('click', refreshHistory);

  window.LilithChat.init();
  window.LilithMemory.init();
  window.LilithPrivacy.init();
  refreshSystemStatus();
  refreshHistory();
  window.LilithMemory.refresh();
  window.LilithPrivacy.refresh();
})();
