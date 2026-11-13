// Project detail: RAID matrix with type tabs, filters, dashboard, history, export.
(function () {
  if (!requireLogin()) return;
  const projectId = new URLSearchParams(location.search).get('id');
  if (!projectId) { location.href = '/app.html'; return; }

  document.getElementById('header-root').innerHTML = buildHeader('nav.projects');
  document.getElementById('footer-root').innerHTML = buildFooter();
  I18N.load().then(() => { wireHeader(); wireFooter(); });

  const state = {
    type: 'all',
    status: '',
    owner: '',
    overdue: false,
    search: '',
    sort: '',
    sortDir: 'asc',
    project: null,
    myRole: 'viewer',
    members: [],
  };

  const TYPE_KEYS = { risk: 'type.risk', assumption: 'type.assumption', issue: 'type.issue', dependency: 'type.dependency' };
  const STATUS_KEYS = {
    open: 'status.open', mitigated: 'status.mitigated', validated: 'status.validated',
    invalidated: 'status.invalidated', 'in-progress': 'status.in-progress',
    resolved: 'status.resolved', waiting: 'status.waiting', closed: 'status.closed',
  };
  const LEVEL_KEYS = { low: 'level.low', medium: 'level.medium', high: 'level.high', critical: 'level.critical' };

  // Statuses available per type (theory-aligned)
  const STATUSES = {
    risk: ['open', 'mitigated', 'closed'],
    assumption: ['open', 'validated', 'invalidated', 'closed'],
    issue: ['open', 'in-progress', 'resolved', 'closed'],
    dependency: ['waiting', 'satisfied', 'closed'],
  };
  const LEVELS = ['low', 'medium', 'high'];
  const SEVERITIES = ['low', 'medium', 'high', 'critical'];

  function itemUrl() {
    const params = new URLSearchParams();
    if (state.type !== 'all') params.set('type', state.type);
    if (state.status) params.set('status', state.status);
    if (state.owner) params.set('owner_id', state.owner);
    if (state.overdue) params.set('overdue', '1');
    const qs = params.toString();
    return '/api/projects/' + projectId + '/items' + (qs ? '?' + qs : '');
  }

  async function loadProject() {
    try {
      const data = await API.get('/api/projects/' + projectId);
      state.project = data.project;
      state.myRole = data.project.my_role;
      document.getElementById('project-title').textContent = data.project.name;
      document.getElementById('project-description').textContent = data.project.description || '';
      loadDashboard();
      loadHistory();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderMembers(members) {
    // Members are shown in the settings modal; nothing inline for now.
  }

  // Reload items + dashboard + history after any item mutation.
  function refreshAfterChange() {
    loadItems();
    loadDashboard();
    loadHistory();
  }

  async function loadDashboard() {
    try {
      const data = await API.get('/api/projects/' + projectId + '/dashboard');
      const d = data.dashboard;
      const stats = document.getElementById('dashboard-stats');
      const scoreClass = d.health_score >= 80 ? 'health-high' : (d.health_score >= 50 ? 'health-score-mid' : 'health-score-low');
      stats.innerHTML = `
        <div class="card" style="padding:0.75rem">
          <div class="health-ring ${scoreClass}">${d.health_score}</div>
          <div class="muted">${I18N.t('dash.health')}</div>
        </div>
        <div class="card" style="padding:0.75rem">
          <div class="health-ring ${d.overdue_count ? 'health-score-low' : 'health-high'}">${d.overdue_count}</div>
          <div class="muted">${I18N.t('dash.overdue')}</div>
        </div>
        <div class="card" style="padding:0.75rem">
          <div class="health-ring">${d.open_issues}</div>
          <div class="muted">${I18N.t('dash.openIssues')}</div>
        </div>
        <div class="card" style="padding:0.75rem">
          <div class="health-ring">${d.open_risks}</div>
          <div class="muted">${I18N.t('dash.openRisks')}</div>
        </div>
      `;
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function loadHistory() {
    try {
      const data = await API.get('/api/projects/' + projectId + '/history?limit=30');
      const el = document.getElementById('history-list');
      if (!el) return;
      el.innerHTML = data.history.length
        ? data.history.map((h) => `<li><span class="muted">${escapeHtml(h.created_at)}</span> — ${escapeHtml(h.username)}: ${escapeHtml(h.detail || h.action)}</li>`).join('')
        : `<li class="muted">${I18N.t('dash.noHistory')}</li>`;
    } catch (err) { /* non-critical */ }
  }

  async function loadItems() {
    try {
      const data = await API.get(itemUrl());
      state.lastItems = data.items;
      renderItems(data.items);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  // Client-side search + sort over the fetched items.
  function visibleItems(items) {
    let out = items;
    if (state.search) {
      const q = state.search.toLowerCase();
      out = out.filter((i) =>
        (i.title || '').toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q) ||
        (i.owner_username || '').toLowerCase().includes(q));
    }
    if (state.sort) {
      const dir = state.sortDir === 'desc' ? -1 : 1;
      out = [...out].sort((a, b) => {
        return a[state.sort] == null ? 1 : b[state.sort] == null ? -1
          : (a[state.sort] || '').toString().localeCompare(b[state.sort] || '') * dir;
      });
    }
    return out;
  }

  function updateItemsCount() {
    const el = document.getElementById('items-count');
    if (!el) return;
    const shown = document.querySelectorAll('#items-tbody tr:not(.empty-row)').length;
    const total = (state.lastItems || []).length;
    el.textContent = state.search || state.sort
      ? `${shown} / ${total}`
      : String(total);
  }

  function renderItems(items) {
    const tbody = document.getElementById('items-tbody');
    tbody.innerHTML = '';
    const shown = visibleItems(items);
    updateItemsCount();
    if (!shown.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state" data-i18n="items.empty"></td></tr>';
      I18N.apply();
      return;
    }
    const canEdit = ['owner', 'editor'].includes(state.myRole);
    for (const item of shown) {
      const tr = document.createElement('tr');
      const isOverdue = item.due_date && item.due_date < todayStr() &&
        !['closed', 'mitigated', 'validated', 'satisfied'].includes(item.status);
      const extra = buildExtraCells(item);
      const statusCell = canEdit
        ? `<select class="status-select" data-id="${item.id}" data-type="${item.type}" aria-label="${I18N.t('items.status')}">
             ${(STATUSES[item.type] || []).map((s) => `<option value="${s}" ${s === item.status ? 'selected' : ''}>${I18N.t('status.' + s)}</option>`).join('')}
           </select>`
        : `<span class="pill status-${item.status}">${I18N.t('status.' + item.status)}</span>`;
      tr.innerHTML = `
        <td><span class="pill type-${item.type}">${I18N.t(TYPE_KEYS[item.type])}</span></td>
        <td>
          <strong>${escapeHtml(item.title)}</strong>
          ${item.description ? `<div class="muted">${escapeHtml(item.description)}</div>` : ''}
          ${extra}
        </td>
        <td>${statusCell}</td>
        <td>${item.owner_username ? escapeHtml(item.owner_username) : '<span class="muted">' + I18N.t('items.unassigned') + '</span>'}</td>
        <td>${item.due_date ? escapeHtml(item.due_date) + (isOverdue ? ' <span class="overdue-badge">' + I18N.t('items.overdue') + '</span>' : '') : ''}</td>
        <td>
          <div class="row-actions">
            ${canEdit ? `<button class="btn small secondary edit-btn" data-id="${item.id}" data-i18n="items.edit"></button>
            <button class="btn small danger delete-btn" data-id="${item.id}" data-i18n="items.delete"></button>` : ''}
            <button class="btn small secondary comments-btn" data-id="${item.id}" data-title="${escapeHtml(item.title)}">${I18N.t('items.comments')}</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }
    I18N.apply();
    wireRowButtons();
    wireStatusSelects();
  }

  // Inline status change: save immediately on select change.
  function wireStatusSelects() {
    document.querySelectorAll('#items-tbody .status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const itemId = Number(sel.dataset.id);
        const newStatus = sel.value;
        sel.disabled = true;
        try {
          await API.put('/api/items/' + itemId, { status: newStatus });
          showToast(I18N.t('common.save'));
          refreshAfterChange();
        } catch (err) {
          showToast(err.message, true);
          sel.value = sel.dataset.original || sel.value;
        } finally {
          sel.disabled = false;
        }
      });
    });
  }

  function buildExtraCells(item) {
    const parts = [];
    if (item.type === 'risk') {
      if (item.probability) parts.push(pill('level.' + item.probability, 'level-' + item.probability, 'P'));
      if (item.impact) parts.push(pill('level.' + item.impact, 'level-' + item.impact, 'I'));
      if (item.mitigation) parts.push('<div class="muted">🛡 ' + escapeHtml(item.mitigation) + '</div>');
    }
    if (item.type === 'assumption' && item.validation_plan) {
      parts.push('<div class="muted">✔ ' + escapeHtml(item.validation_plan) + '</div>');
    }
    if (item.type === 'issue') {
      if (item.severity) parts.push(pill('level.' + item.severity, 'level-' + item.severity));
      if (item.resolution) parts.push('<div class="muted">✅ ' + escapeHtml(item.resolution) + '</div>');
    }
    if (item.type === 'dependency') {
      if (item.depends_on) parts.push('<div class="muted">🔗 ' + escapeHtml(item.depends_on) + '</div>');
      if (item.decision_outcome) parts.push('<div class="muted">📌 ' + escapeHtml(item.decision_outcome) + '</div>');
    }
    return parts.join(' ');
  }

  function pill(labelKey, cls, prefix) {
    return `<span class="pill ${cls}">${prefix ? prefix + ': ' : ''}${I18N.t(labelKey)}</span>`;
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function wireRowButtons() {
    document.querySelectorAll('.edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => openItemModal(Number(btn.dataset.id)));
    });
    document.querySelectorAll('.delete-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm(I18N.t('common.delete') + '?')) return;
        try {
          await API.del('/api/items/' + btn.dataset.id);
          showToast('Deleted');
          refreshAfterChange();
        } catch (err) { showToast(err.message, true); }
      });
    });
    document.querySelectorAll('.comments-btn').forEach((btn) => {
      btn.addEventListener('click', () => openComments(btn.dataset.id, btn.dataset.title));
    });
  }

  // --- Add/Edit item modal ---
  function openItemModal(itemId) {
    const isEdit = Boolean(itemId);
    const canEdit = ['owner', 'editor'].includes(state.myRole);
    if (isEdit && !canEdit) return;
    const editing = isEdit ? (state.lastItems || []).find((i) => String(i.id) === String(itemId)) : null;
    const type = editing ? editing.type : (state.type !== 'all' ? state.type : 'risk');

    const statusOptions = (currentType) => (STATUSES[currentType] || [])
      .map((s) => `<option value="${s}" ${s === (editing?.status || 'open') ? 'selected' : ''}>${I18N.t('status.' + s)}</option>`).join('');

    const backdrop = openModal(`
      <h3>${isEdit ? I18N.t('items.edit') : I18N.t('items.add')}</h3>
      <div class="form-row">
        <div>
          <label data-i18n="items.type"></label>
          <select id="it-type" ${isEdit ? 'disabled' : ''}>
            ${['risk', 'assumption', 'issue', 'dependency'].map((t) => `<option value="${t}" ${t === type ? 'selected' : ''}>${I18N.t('type.' + t)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label data-i18n="items.status"></label>
          <select id="it-status">${statusOptions(type)}</select>
        </div>
      </div>
      <label data-i18n="items.field.title"></label>
      <input id="it-title" maxlength="120" value="${escapeHtml(editing?.title || '')}">
      <label data-i18n="items.description"></label>
      <textarea id="it-description" rows="2">${escapeHtml(editing?.description || '')}</textarea>
      <div class="form-row">
        <div>
          <label data-i18n="items.owner"></label>
          <select id="it-owner"><option value="" data-i18n="items.unassigned"></option></select>
        </div>
        <div>
          <label data-i18n="items.dueDate"></label>
          <input id="it-due" type="date" value="${escapeHtml(editing?.due_date || '')}">
        </div>
      </div>
      <label data-i18n="items.actionPlan"></label>
      <textarea id="it-action" rows="2">${escapeHtml(editing?.action_plan || '')}</textarea>
      <div id="it-type-fields"></div>
      <p class="auth-error" id="it-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="it-cancel" data-i18n="common.cancel"></button>
        <button class="btn" id="it-save" data-i18n="items.save"></button>
      </div>
    `);

    const typeSel = backdrop.querySelector('#it-type');
    const statusSel = backdrop.querySelector('#it-status');

    function renderTypeFields() {
      const t = typeSel.value;
      const box = backdrop.querySelector('#it-type-fields');
      let html = '';
      if (t === 'risk') {
        html = `
          <div class="form-row">
            <div><label data-i18n="items.probability"></label>
              <select id="it-probability"><option value=""></option>${LEVELS.map((l) => `<option value="${l}" ${editing?.probability === l ? 'selected' : ''}>${I18N.t('level.' + l)}</option>`).join('')}</select></div>
            <div><label data-i18n="items.impact"></label>
              <select id="it-impact"><option value=""></option>${LEVELS.map((l) => `<option value="${l}" ${editing?.impact === l ? 'selected' : ''}>${I18N.t('level.' + l)}</option>`).join('')}</select></div>
          </div>
          <label data-i18n="items.mitigation"></label>
          <textarea id="it-mitigation" rows="2">${escapeHtml(editing?.mitigation || '')}</textarea>`;
      } else if (t === 'assumption') {
        html = `
          <label data-i18n="items.validationPlan"></label>
          <textarea id="it-validation" rows="2">${escapeHtml(editing?.validation_plan || '')}</textarea>`;
      } else if (t === 'issue') {
        html = `
          <label data-i18n="items.severity"></label>
          <select id="it-severity"><option value=""></option>${SEVERITIES.map((s) => `<option value="${s}" ${editing?.severity === s ? 'selected' : ''}>${I18N.t('level.' + s)}</option>`).join('')}</select>
          <label data-i18n="items.resolution"></label>
          <textarea id="it-resolution" rows="2">${escapeHtml(editing?.resolution || '')}</textarea>`;
      } else {
        html = `
          <label data-i18n="items.dependsOn"></label>
          <input id="it-depends" value="${escapeHtml(editing?.depends_on || '')}">
          <label data-i18n="items.decisionOutcome"></label>
          <textarea id="it-outcome" rows="2">${escapeHtml(editing?.decision_outcome || '')}</textarea>`;
      }
      box.innerHTML = html;
      // Type-specific fields are injected dynamically — translate their labels now.
      I18N.apply();
    }

    // Owner options: project owner + members (deduplicated by id)
    (async () => {
      try {
        const data = await API.get('/api/projects/' + state.project.id);
        const ownerSel = backdrop.querySelector('#it-owner');
        const seen = new Set();
        const people = [
          { id: state.project.owner_id, username: state.project.owner_username },
          ...data.members.map((m) => ({ id: m.user_id, username: m.username })),
        ];
        for (const person of people) {
          if (!person.id || !person.username || seen.has(person.id)) continue;
          seen.add(person.id);
          const opt = document.createElement('option');
          opt.value = person.id;
          opt.textContent = person.username;
          if (editing?.owner_id === person.id) opt.selected = true;
          ownerSel.appendChild(opt);
        }
      } catch (e) { /* owner filter optional */ }
    })();

    typeSel.addEventListener('change', () => {
      statusSel.innerHTML = statusOptions(typeSel.value);
      renderTypeFields();
    });
    renderTypeFields();

    backdrop.querySelector('#it-cancel').addEventListener('click', () => backdrop.remove());

    backdrop.querySelector('#it-save').addEventListener('click', async () => {
      const saveBtn = backdrop.querySelector('#it-save');
      saveBtn.disabled = true;
      saveBtn.textContent = I18N.t('items.saving');
      const ownerSel = backdrop.querySelector('#it-owner');
      const dueInput = backdrop.querySelector('#it-due');
      const actionInput = backdrop.querySelector('#it-action');
      const payload = {
        type: typeSel.value,
        title: backdrop.querySelector('#it-title').value,
        description: backdrop.querySelector('#it-description').value,
        status: statusSel.value,
        owner_id: ownerSel.value ? Number(ownerSel.value) : null,
        due_date: dueInput.value || null,
        action_plan: actionInput.value,
      };
      const t = typeSel.value;
      if (t === 'risk') {
        payload.probability = backdrop.querySelector('#it-probability')?.value || null;
        payload.impact = backdrop.querySelector('#it-impact')?.value || null;
        payload.mitigation = backdrop.querySelector('#it-mitigation')?.value || null;
      } else if (t === 'assumption') {
        payload.validation_plan = backdrop.querySelector('#it-validation')?.value || null;
      } else if (t === 'issue') {
        payload.severity = backdrop.querySelector('#it-severity')?.value || null;
        payload.resolution = backdrop.querySelector('#it-resolution')?.value || null;
      } else {
        payload.depends_on = backdrop.querySelector('#it-depends')?.value || null;
        payload.decision_outcome = backdrop.querySelector('#it-outcome')?.value || null;
      }
      try {
        if (isEdit) await API.put('/api/items/' + itemId, payload);
        else await API.post('/api/projects/' + state.project.id + '/items', payload);
        backdrop.remove();
        showToast('Saved');
        refreshAfterChange();
      } catch (err) {
        backdrop.querySelector('#it-error').textContent = err.message;
        saveBtn.disabled = false;
        saveBtn.textContent = I18N.t('items.save');
      }
    });
  }

  // --- Comments modal ---
  async function openComments(itemId, title) {
    const backdrop = openModal(`
      <h3>💬 ${escapeHtml(title || '')}</h3>
      <div id="comments-list" class="mb"></div>
      <textarea id="comment-body" rows="2" placeholder="${I18N.t('items.addComment')}"></textarea>
      <p class="auth-error" id="comment-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="comment-cancel" data-i18n="common.close"></button>
        <button class="btn" id="comment-submit" data-i18n="items.addComment"></button>
      </div>
    `);
    const list = backdrop.querySelector('#comments-list');

    async function loadComments() {
      try {
        const data = await API.get('/api/items/' + itemId + '/comments');
        list.innerHTML = data.comments.length
          ? data.comments.map((c) => `<div class="mt" style="border-top:1px solid var(--border);padding-top:0.5rem"><strong>${escapeHtml(c.username)}</strong> <span class="muted">${c.created_at}</span><div>${escapeHtml(c.body)}</div></div>`).join('')
          : '<p class="muted">—</p>';
      } catch (err) { showToast(err.message, true); }
    }

    backdrop.querySelector('#comment-submit').addEventListener('click', async () => {
      const body = backdrop.querySelector('#comment-body').value;
      try {
        await API.post('/api/items/' + itemId + '/comments', { body });
        backdrop.querySelector('#comment-body').value = '';
        loadComments();
      } catch (err) {
        backdrop.querySelector('#comment-error').textContent = err.message;
      }
    });

    loadComments();
  }

  // --- Settings modal (owner) ---
  document.getElementById('settings-btn').addEventListener('click', async () => {
    try {
      const data = await API.get('/api/projects/' + state.project.id);
      const p = data.project;
      const isOwner = p.my_role === 'owner';
      const backdrop = openModal(`
        <h3 data-i18n="projects.settings"></h3>
        <label data-i18n="projects.name"></label>
        <input id="st-name" value="${escapeHtml(p.name)}" maxlength="60" ${isOwner ? '' : 'disabled'}>
        <label data-i18n="projects.description"></label>
        <textarea id="st-description" rows="2" ${isOwner ? '' : 'disabled'}>${escapeHtml(p.description || '')}</textarea>
        ${isOwner ? `
          <label data-i18n="projects.visibility"></label>
          <select id="st-visibility">
            <option value="private" ${p.visibility === 'private' ? 'selected' : ''} data-i18n="projects.visibility.private"></option>
            <option value="org" ${p.visibility === 'org' ? 'selected' : ''} data-i18n="projects.visibility.org"></option>
          </select>
          <label data-i18n="projects.joinCode"></label>
          <div class="row"><input id="st-join-code" value="${p.join_code || ''}" readonly><button class="btn small secondary" id="st-copy">📋</button></div>
          <p class="muted" data-i18n="projects.joinCodeHelp"></p>
          <h4 data-i18n="projects.members"></h4>
          <div id="st-members"></div>
          <label data-i18n="projects.addMember"></label>
          <div class="form-row">
            <div><input id="st-member-username" placeholder="username"></div>
            <div style="max-width:130px"><select id="st-member-role"><option value="editor">Editor</option><option value="viewer">Viewer</option></select></div>
            <div style="flex:0"><button class="btn small" id="st-add-member">+</button></div>
          </div>
          <p class="auth-error" id="st-error" role="alert"></p>
          <div class="modal-actions">
            <button class="btn danger" id="st-delete" data-i18n="projects.delete"></button>
          </div>
        ` : ''}
        <div class="modal-actions">
          <button class="btn secondary" id="st-close" data-i18n="common.close"></button>
        </div>
      `);
      backdrop.querySelector('#st-close').addEventListener('click', () => backdrop.remove());
      if (!isOwner) return;

      // Members list
      const membersEl = backdrop.querySelector('#st-members');
      function renderMembers() {
        membersEl.innerHTML = data.members.map((m) => `
          <div class="row spread" style="border-top:1px solid var(--border);padding:0.3rem 0">
            <span>${escapeHtml(m.username)} <span class="pill">${m.role}</span></span>
            <button class="btn small secondary remove-member" data-uid="${m.user_id}">✕</button>
          </div>`).join('') || '<p class="muted">—</p>';
        membersEl.querySelectorAll('.remove-member').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await API.del('/api/projects/' + p.id + '/members/' + btn.dataset.uid);
              showToast('Removed');
              backdrop.remove();
            } catch (err) { showToast(err.message, true); }
          });
        });
      }
      renderMembers();

      backdrop.querySelector('#st-copy')?.addEventListener('click', () => {
        navigator.clipboard.writeText(backdrop.querySelector('#st-join-code').value);
        showToast('Copied');
      });

      backdrop.querySelector('#st-add-member')?.addEventListener('click', async () => {
        const username = backdrop.querySelector('#st-member-username').value.trim();
        const role = backdrop.querySelector('#st-member-role').value;
        try {
          await API.post('/api/projects/' + p.id + '/members', { username, role });
          showToast('Member added');
          backdrop.remove();
        } catch (err) {
          backdrop.querySelector('#st-error').textContent = err.message;
        }
      });

      backdrop.querySelector('#st-delete')?.addEventListener('click', async () => {
        if (!confirm(I18N.t('projects.deleteConfirm'))) return;
        try {
          await API.del('/api/projects/' + p.id);
          location.href = '/app.html';
        } catch (err) { showToast(err.message, true); }
      });

      // Save settings on close if owner changed something: simple approach — save button
      const saveBar = document.createElement('div');
      saveBar.className = 'modal-actions';
      saveBar.innerHTML = '<button class="btn" id="st-save" data-i18n="common.save"></button>';
      backdrop.querySelector('.modal').appendChild(saveBar);
      backdrop.querySelector('#st-save').addEventListener('click', async () => {
        try {
          await API.put('/api/projects/' + p.id, {
            name: backdrop.querySelector('#st-name').value,
            description: backdrop.querySelector('#st-description').value,
            visibility: backdrop.querySelector('#st-visibility').value,
          });
          showToast('Saved');
          backdrop.remove();
          loadProject();
        } catch (err) { showToast(err.message, true); }
      });
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // --- Add item button ---
  document.getElementById('add-item-btn').addEventListener('click', () => {
    if (!['owner', 'editor'].includes(state.myRole)) {
      showToast(I18N.t('items.viewOnly'), true);
      return;
    }
    openItemModal();
  });

  // --- Tabs & filters ---
  document.querySelectorAll('#type-tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#type-tabs button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.type = btn.dataset.type;
      loadItems();
    });
  });
  document.getElementById('filter-status').addEventListener('change', (e) => {
    state.status = e.target.value;
    loadItems();
  });
  document.getElementById('filter-owner').addEventListener('change', (e) => {
    state.owner = e.target.value;
    loadItems();
  });
  document.getElementById('filter-overdue').addEventListener('change', (e) => {
    state.overdue = e.target.checked;
    loadItems();
  });
  document.getElementById('filter-search').addEventListener('input', (e) => {
    state.search = e.target.value.trim();
    renderItems(state.lastItems || []);
  });
  document.querySelectorAll('.sort-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.sort;
      if (state.sort === col) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sort = col;
        state.sortDir = 'asc';
      }
      document.querySelectorAll('.sort-btn').forEach((b) => {
        b.textContent = I18N.t(b.dataset.sort === 'title' ? 'items.field.title' : 'items.dueDate')
          + (b.dataset.sort === state.sort ? (state.sortDir === 'asc' ? ' ▲' : ' ▼') : '');
      });
      renderItems(state.lastItems || []);
    });
  });

  // --- Export ---
  document.getElementById('export-btn').addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem('oca_token');
      const res = await fetch('/api/projects/' + state.project.id + '/export', {
        headers: { Authorization: 'Bearer ' + token },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'raid-log-project-' + state.project.id + '.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { showToast(err.message, true); }
  });

  // --- Init ---
  I18N.load().then(async () => {
    populateFilters();
    // Load project first: renderItems needs state.myRole to show edit buttons.
    await loadProject();
    loadItems();
  });

  // Populate status filter options (after i18n is loaded)
  function populateFilters() {
    const statusSel = document.getElementById('filter-status');
    const statuses = ['open', 'in-progress', 'waiting', 'mitigated', 'validated', 'invalidated', 'resolved', 'satisfied', 'closed'];
    for (const s of statuses) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = I18N.t('status.' + s);
      statusSel.appendChild(opt);
    }
  }
})();
