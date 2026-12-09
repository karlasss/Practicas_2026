'use strict';

window.LilithMemory = (() => {
  const els = {
    form: document.getElementById('form-add-memory'),
    type: document.getElementById('memory-type'),
    key: document.getElementById('memory-key'),
    content: document.getElementById('memory-content'),
    authCheck: document.getElementById('memory-auth-check'),
    formMsg: document.getElementById('memory-form-msg'),
    prefsList: document.getElementById('preferences-list'),
    memsList: document.getElementById('memories-list'),
    btnRefresh: document.getElementById('btn-refresh-memory')
  };

  function createEmptyNotice(text) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = text;
    return p;
  }

  function renderList(container, items, emptyMsg, formatItem, onDelete) {
    container.replaceChildren();
    if (!items || items.length === 0) {
      container.appendChild(createEmptyNotice(emptyMsg));
      return;
    }

    items.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'item-card';

      const main = document.createElement('div');
      main.className = 'item-main';

      const { title, sub } = formatItem(item);
      const titleEl = document.createElement('span');
      titleEl.className = 'item-title';
      titleEl.textContent = title;

      const subEl = document.createElement('span');
      subEl.className = 'item-sub';
      subEl.textContent = sub;

      main.append(titleEl, subEl);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn-ghost';
      delBtn.type = 'button';
      delBtn.textContent = 'Eliminar';
      delBtn.addEventListener('click', () => onDelete(item.id));

      card.append(main, delBtn);
      container.appendChild(card);
    });
  }

  async function refresh() {
    try {
      const data = await window.lilith.listMemories();

      renderList(
        els.prefsList,
        data.preferences,
        'No hay preferencias autorizadas guardadas.',
        (p) => ({
          title: `${p.pref_key}: ${p.pref_value}`,
          sub: `Autorizada: ${new Date(p.authorized_at).toLocaleString()}`
        }),
        async (id) => {
          await window.lilith.deletePreference(id);
          refresh();
        }
      );

      renderList(
        els.memsList,
        data.memories,
        'No hay recuerdos personales guardados.',
        (m) => ({
          title: m.content,
          sub: `Categoría: ${m.category} · ${new Date(m.authorized_at).toLocaleString()}`
        }),
        async (id) => {
          await window.lilith.deleteMemory(id);
          refresh();
        }
      );
    } catch (err) {
      els.prefsList.replaceChildren(createEmptyNotice(err.message || 'No se pudo cargar PostgreSQL.'));
      els.memsList.replaceChildren();
    }
  }

  function init() {
    els.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      els.formMsg.textContent = '';

      if (!els.authCheck.checked) {
        els.formMsg.textContent = 'Debes marcar la casilla de autorización explícita antes de guardar.';
        return;
      }

      const content = els.content.value.trim();
      const keyOrCat = els.key.value.trim();
      if (!content) {
        els.formMsg.textContent = 'Escribe el contenido antes de guardar.';
        return;
      }

      try {
        if (els.type.value === 'preference') {
          await window.lilith.savePreference({
            confirmed: true,
            key: keyOrCat || 'preferencia_general',
            value: content
          });
        } else {
          await window.lilith.saveMemory({
            confirmed: true,
            category: keyOrCat || 'general',
            content
          });
        }

        els.content.value = '';
        els.key.value = '';
        els.authCheck.checked = false;
        els.formMsg.textContent = 'Guardado con autorización en PostgreSQL.';
        await refresh();
      } catch (err) {
        els.formMsg.textContent = err.message || 'Error guardando en memoria.';
      }
    });

    els.btnRefresh.addEventListener('click', refresh);
  }

  return { init, refresh };
})();
