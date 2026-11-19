// Projects list page.
(function () {
  if (!requireLogin()) return;
  document.getElementById('header-root').innerHTML = buildHeader('nav.projects');
  document.getElementById('footer-root').innerHTML = buildFooter();
  I18N.load().then(() => { wireHeader(); wireFooter(); });

  const grid = document.getElementById('projects-grid');
  const TYPE_KEYS = { risk: 'type.risk', assumption: 'type.assumption', issue: 'type.issue', dependency: 'type.dependency' };

  async function loadProjects() {
    try {
      const data = await API.get('/api/projects');
      renderProjects(data.projects);
    } catch (err) {
      if (String(err.message).includes('401')) location.href = '/index.html';
      else showToast(err.message, true);
    }
  }

  function renderProjects(projects) {
    grid.innerHTML = '';
    if (!projects.length) {
      grid.innerHTML = '<div class="empty-state card" data-i18n="projects.empty"></div>';
      I18N.apply();
      return;
    }
    for (const p of projects) {
      const card = document.createElement('div');
      card.className = 'card';
      const roleKey = 'projects.role.' + p.my_role;
      card.innerHTML = `
        <div class="row spread">
          <h3 style="margin:0">${escapeHtml(p.name)}</h3>
          <span class="pill">${I18N.t(roleKey)}</span>
        </div>
        <p class="muted">${escapeHtml(p.description || '')}</p>
        <div class="row spread">
          <span class="muted">${p.item_count} ${I18N.t('projects.items')}</span>
          <div class="row">
            <button class="btn small secondary dup-btn" data-id="${p.id}" data-name="${escapeHtml(p.name)}" title="${I18N.t('projects.duplicate')}">⧉</button>
            <a class="btn small" href="/detail.html?id=${p.id}" data-i18n="projects.open"></a>
          </div>
        </div>
      `;
      grid.appendChild(card);
    }
    I18N.apply();
  }

  document.getElementById('new-project-btn').addEventListener('click', () => {
    const backdrop = openModal(`
      <h3 data-i18n="projects.new"></h3>
      <label data-i18n="projects.name"></label>
      <input id="np-name" maxlength="60">
      <label data-i18n="projects.description"></label>
      <textarea id="np-description" rows="2"></textarea>
      <label data-i18n="projects.visibility"></label>
      <select id="np-visibility">
        <option value="private" data-i18n="projects.visibility.private"></option>
        <option value="org" data-i18n="projects.visibility.org"></option>
      </select>
      <label data-i18n="projects.template"></label>
      <select id="np-template">
        <option value="" data-i18n="projects.template.none"></option>
        <option value="cloud_migration" data-i18n="projects.template.cloud"></option>
        <option value="erp_implementation" data-i18n="projects.template.erp"></option>
        <option value="product_launch" data-i18n="projects.template.launch"></option>
      </select>
      <p class="muted" data-i18n="projects.templateHelp"></p>
      <p class="auth-error" id="np-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="np-cancel" data-i18n="common.cancel"></button>
        <button class="btn" id="np-create" data-i18n="projects.create"></button>
      </div>
    `);
    backdrop.querySelector('#np-create').addEventListener('click', async () => {
      const name = backdrop.querySelector('#np-name').value;
      const description = backdrop.querySelector('#np-description').value;
      const visibility = backdrop.querySelector('#np-visibility').value;
      const template = backdrop.querySelector('#np-template').value;
      try {
        const data = await API.post('/api/projects', { name, description, visibility, template: template || undefined, lang: I18N.lang });
        backdrop.remove();
        showToast('Project created');
        location.href = '/detail.html?id=' + data.id;
      } catch (err) {
        backdrop.querySelector('#np-error').textContent = err.message;
      }
    });
  });

  // Duplicate project from the card button.
  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.dup-btn');
    if (!btn) return;
    if (!confirm(I18N.t('projects.duplicateConfirm'))) return;
    try {
      const data = await API.post('/api/projects/' + btn.dataset.id + '/duplicate', {});
      showToast('Project duplicated');
      loadProjects();
    } catch (err) { showToast(err.message, true); }
  });

  document.getElementById('join-btn').addEventListener('click', () => {
    const backdrop = openModal(`
      <h3 data-i18n="projects.join"></h3>
      <label data-i18n="projects.joinCode"></label>
      <input id="join-code" placeholder="e.g. a1b2c3d4">
      <p class="auth-error" id="join-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="join-cancel" data-i18n="common.cancel"></button>
        <button class="btn" id="join-submit" data-i18n="projects.join"></button>
      </div>
    `);
    backdrop.querySelector('#join-submit').addEventListener('click', async () => {
      const join_code = backdrop.querySelector('#join-code').value.trim();
      try {
        const data = await API.post('/api/join', { join_code });
        showToast('Joined ' + data.project_name);
        backdrop.remove();
        loadProjects();
      } catch (err) {
        backdrop.querySelector('#join-error').textContent = err.message;
      }
    });
  });

  // --- API tokens (external integrations: Jira, CI/CD) ---
  document.getElementById('tokens-btn').addEventListener('click', () => {
    const backdrop = openModal(`
      <h3 data-i18n="tokens.title"></h3>
      <p class="muted" data-i18n="tokens.help"></p>
      <div id="tok-key"></div>
      <div id="tokens-list"></div>
      <hr>
      <h3 data-i18n="tokens.create"></h3>
      <label data-i18n="tokens.name"></label>
      <input id="tok-name" maxlength="60" placeholder="e.g. Jira polling">
      <div class="row" style="gap:1rem">
        <div>
          <label data-i18n="tokens.readOnly"></label>
          <select id="tok-readonly">
            <option value="1" data-i18n="tokens.readOnly.yes"></option>
            <option value="0" data-i18n="tokens.readOnly.no"></option>
        </select>
      </div>
      <div class="row" style="gap:1rem">
        <label data-i18n="tokens.expires"></label>
        <select id="tok-expires">
          <option value="" data-i18n="tokens.expires.never"></option>
          <option value="30">30</option>
          <option value="90">90</option>
          <option value="180">180</option>
        </select>
      </div>
      <p class="auth-error" id="tok-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="tok-cancel" data-i18n="common.cancel"></button>
        <button class="btn" id="tok-create" data-i18n="tokens.create"></button>
      </div>
    `);
    const listEl = backdrop.querySelector('#tokens-list');
    const keyEl = backdrop.querySelector('#tok-key');
    async function refreshList() {
      try {
        const data = await API.get('/api/tokens');
        if (!data.tokens.length) {
          listEl.innerHTML = '<p class="muted">—</p>';
          return;
        }
        listEl.innerHTML = data.tokens.map((t) => `
          <div class="activity-row">
            <strong>${escapeHtml(t.name)}</strong>
            <code class="muted">${escapeHtml(t.prefix)}…</code>
            <span class="pill ${t.revoked ? 'pill-overdue' : ''}">${t.revoked ? I18N.t('tokens.revoked') : (t.read_only ? I18N.t('tokens.readOnly') : I18N.t('tokens.rw'))}</span>
            <button class="btn small secondary tok-revoke" data-id="${t.id}" ${t.revoked ? 'disabled' : ''} data-i18n="tokens.revoke"></button>
          </div>`).join('');
        I18N.apply();
      } catch (err) { listEl.innerHTML = '<p class="muted">—</p>'; }
    }
    refreshList();
    listEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('.tok-revoke');
      if (!btn || btn.disabled) return;
      try {
        await API.del('/api/tokens/' + btn.dataset.id);
        showToast(I18N.t('tokens.revokedToast'));
        refreshList();
      } catch (err) { showToast(err.message, true); }
    });
    backdrop.querySelector('#tok-create').addEventListener('click', async () => {
      const name = backdrop.querySelector('#tok-name').value.trim();
      const readOnly = backdrop.querySelector('#tok-readonly').value === '1';
      const expiresSel = backdrop.querySelector('#tok-expires').value;
      try {
        const data = await API.post('/api/tokens', { name, read_only: readOnly, expires_in_days: expiresSel ? Number(expiresSel) : undefined });
        keyEl.innerHTML = `
          <div class="card" style="padding:0.75rem;margin-bottom:0.75rem">
            <p class="muted" data-i18n="tokens.showOnce"></p>
            <input readonly value="${escapeHtml(data.key)}" onclick="this.select()">
            <p class="muted" data-i18n="tokens.showOnceHelp"></p>
          </div>
        `;
        I18N.apply();
        refreshList();
      } catch (err) {
        backdrop.querySelector('#tok-error').textContent = err.message;
      }
    });
  });

  // Upcoming due items widget (next 7 days, across visible projects).
  async function loadUpcoming() {
    try {
      const data = await API.get('/api/upcoming');
      const list = document.getElementById('upcoming-list');
      if (!list) return;
      if (!data.items.length) {
        list.innerHTML = '<p class="muted">—</p>';
        return;
      }
      list.innerHTML = data.items.map((i) => `
        <div class="activity-row">
          <span class="pill ${i.is_overdue ? 'pill-overdue' : ''}">${escapeHtml(i.due_date)}</span>
          <strong>${escapeHtml(i.title)}</strong>
          <span class="muted">${I18N.t(TYPE_KEYS[i.type] || 'items.tab.all')} · ${escapeHtml(i.project_name)}</span>
          <a class="btn small secondary" href="/detail.html?id=${i.project_id}" style="margin-left:auto">${I18N.t('projects.open')}</a>
        </div>`).join('');
    } catch (err) { /* widget is optional */ }
  }

  I18N.load().then(() => {
    I18N.apply();
    loadProjects();
    loadUpcoming();
  });
})();
