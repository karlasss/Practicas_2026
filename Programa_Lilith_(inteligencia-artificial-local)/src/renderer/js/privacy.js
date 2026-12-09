'use strict';

window.LilithPrivacy = (() => {
  const els = {
    grid: document.getElementById('privacy-grid'),
    logsList: document.getElementById('privacy-logs-list'),
    btnRefresh: document.getElementById('btn-refresh-status'),
    btnClearHistory: document.getElementById('btn-clear-history'),
    clearConfirmBox: document.getElementById('clear-history-confirm'),
    btnConfirmClear: document.getElementById('btn-confirm-clear-history'),
    btnCancelClear: document.getElementById('btn-cancel-clear-history'),
    clearFeedback: document.getElementById('privacy-feedback')
  };

  function addRow(label, value, tone = '') {
    const row = document.createElement('div');
    row.className = 'diag-row';

    const labelEl = document.createElement('span');
    labelEl.className = 'diag-label';
    labelEl.textContent = label;

    const valueEl = document.createElement('span');
    valueEl.className = `diag-value ${tone}`.trim();
    valueEl.textContent = value;

    row.append(labelEl, valueEl);
    els.grid.appendChild(row);
  }

  function renderLogs(logs) {
    els.logsList.replaceChildren();
    if (!logs || logs.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted-text';
      p.textContent = 'No hay eventos registrados aún.';
      els.logsList.appendChild(p);
      return;
    }

    logs.forEach((log) => {
      const card = document.createElement('div');
      card.className = 'item-card';

      const main = document.createElement('div');
      main.className = 'item-main';

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = `[${log.severity}] ${log.event_type}`;

      const sub = document.createElement('span');
      sub.className = 'item-sub';
      sub.textContent = `${log.detail_summary} · ${new Date(log.created_at).toLocaleString()}`;

      main.append(title, sub);
      card.appendChild(main);
      els.logsList.appendChild(card);
    });
  }

  async function refresh() {
    els.grid.replaceChildren();
    try {
      const data = await window.lilith.getPrivacyOverview();
      const aiReady = Boolean(data.ollama?.serviceRunning && data.ollama?.modelAvailable);
      const dbReady = Boolean(data.database?.connected && data.database?.schemaReady);

      addRow('Estado de Ollama', aiReady ? `Activo (${data.ollama.host})` : (data.ollama?.error || 'Inactivo'), aiReady ? 'ok' : 'warn');
      addRow('Modelo activo', data.ollama?.targetModel || '—', data.ollama?.modelAvailable ? 'ok' : 'warn');
      addRow('Estado de PostgreSQL', dbReady ? 'Conectado y verificado' : (data.database?.error || 'Desconectado'), dbReady ? 'ok' : 'warn');
      addRow('Conexión local', data.localConnectionOnly ? 'Exclusiva en 127.0.0.1 (sin salida a internet)' : 'Desconocida', 'ok');
      addRow('Ubicación de datos', data.dataLocation);
      addRow('Datos guardados', `${data.counts.conversations} conversaciones · ${data.counts.memories} memorias · ${data.counts.preferences} preferencias`);
      addRow(
        'Consumo de RAM en sesión',
        `Electron/Node: ~${data.resources?.electronTotalMB || data.memoryMB} MB · Modelo activo en Ollama: ${data.resources?.modelRamMB ? `${data.resources.modelRamMB} MB` : 'en espera (0 MB)'}`
      );
      addRow('Permisos concedidos', data.grantedPermissions.join(' | '), 'ok');

      renderLogs(data.recentLogs);
    } catch (err) {
      addRow('Error en Panel de Privacidad', err.message || 'Error inesperado', 'warn');
    }
  }

  function init() {
    els.btnRefresh.addEventListener('click', refresh);

    els.btnClearHistory.addEventListener('click', () => {
      els.clearFeedback.textContent = '';
      els.clearConfirmBox.classList.remove('hidden');
    });

    els.btnCancelClear.addEventListener('click', () => {
      els.clearConfirmBox.classList.add('hidden');
    });

    els.btnConfirmClear.addEventListener('click', async () => {
      try {
        const res = await window.lilith.clearAllConversations(true);
        els.clearConfirmBox.classList.add('hidden');
        els.clearFeedback.textContent = `Historial borrado (${res.deletedCount} conversaciones eliminadas).`;
        window.LilithChat.resetConversation();
        window.LilithAppRefreshHistory?.();
        await refresh();
      } catch (err) {
        els.clearFeedback.textContent = err.message || 'No se pudo borrar el historial.';
      }
    });
  }

  return { init, refresh };
})();
