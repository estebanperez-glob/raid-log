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
    priority: '',
    search: '',
    sort: '',
    sortDir: 'asc',
    project: null,
    myRole: 'viewer',
    members: [],
    ownerOptions: [],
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
    if (state.priority) params.set('priority', state.priority);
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
      // Owner options for inline selects: owner + members (deduplicated).
      const seen = new Set();
      state.ownerOptions = [
        { id: data.project.owner_id, username: data.project.owner_username },
        ...data.members.map((m) => ({ id: m.user_id, username: m.username })),
      ].filter((p) => p.id && p.username && !seen.has(p.id) && seen.add(p.id));
      loadDashboard();
      loadHistory();
      loadActivity();
      loadTrends();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  // Weekly trend chart (SVG): items created (line) vs closed (bars) per week.
  async function loadTrends() {
    try {
      const data = await API.get('/api/projects/' + projectId + '/trends');
      const { weeks, open_now: openNow } = data.trends;
      const el = document.getElementById('trends-chart');
      if (!el) return;
      if (!weeks.length) {
        el.innerHTML = '<p class="muted">—</p>';
        return;
      }
      const width = 640, height = 180;
      const maxVal = Math.max(1, ...weeks.map((w) => Math.max(w.created, w.closed)));
      const step = (width - 40) / Math.max(1, weeks.length - 1);
      const y = (v) => height - 30 - (height - 70) * (v / maxVal);
      const x = (i) => 20 + i * step;

      const linePts = weeks.map((w, i) => `${x(i)},${y(w.created)}`).join(' ');
      const areaPath = `M${x(0)},${height - 20} ` + weeks.map((w, i) => `L${x(i)},${y(w.created)}`).join(' ') + ` L${x(weeks.length - 1)},${height - 20} Z`;
      const bars = weeks.map((w, i) => {
        const bw = Math.min(14, step * 0.35);
        const ch = (height - 50) * (w.closed / maxVal);
        return `<rect x="${x(i) - bw / 2}" y="${height - 20 - ch}" width="${bw}" height="${ch}" rx="3" class="trend-bar"><title>${w.week}: ${w.closed} closed</title></rect>`;
      }).join('');
      const dots = weeks.map((w, i) => `<circle cx="${x(i)}" cy="${y(w.created)}" r="4" class="trend-dot"><title>${w.week}: ${w.created} created</title></circle>`).join('');
      const labels = weeks.map((w, i) => `<text x="${x(i)}" y="${height - 4}" text-anchor="middle" class="trend-label">${w.week.slice(5)}</text>`).join('');

      el.innerHTML = `
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Trend chart" style="width:100%;height:auto">
          <line x1="20" y1="${height - 20}" x2="${width - 20}" y2="${height - 20}" class="trend-axis"/>
          <path d="${areaPath}" class="trend-area"/>
          <polyline points="${linePts}" class="trend-line"/>
          ${bars}
          ${dots}
          ${labels}
          <text x="${width - 20}" y="16" text-anchor="end" class="trend-open">${I18N.t('dash.openNow')}: ${openNow}</text>
        </svg>`;
    } catch (err) { /* trends are optional */ }
  }

  // Activity feed: recent audit entries for this project.
  async function loadActivity() {
    try {
      const data = await API.get('/api/projects/' + projectId + '/activity');
      const list = document.getElementById('activity-list');
      if (!list) return;
      list.innerHTML = data.activity.length
        ? data.activity.map((a) => `
            <div class="activity-row">
              <strong>${escapeHtml(a.username)}</strong>
              <span class="muted">${escapeHtml(a.detail || a.action)}</span>
              <span class="muted activity-time">${a.created_at}</span>
            </div>`).join('')
        : '<p class="muted">—</p>';
    } catch (err) { /* activity is optional */ }
  }

  function renderMembers(members) {
    // Members are shown in the settings modal; nothing inline for now.
  }

  // Reload items + dashboard + history after any item mutation.
  function refreshAfterChange() {
    loadItems();
    loadDashboard();
    loadHistory();
    loadActivity();
    loadTrends();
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
      renderKanban(data.items);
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
      if (state.sort === 'priority') {
        // MoSCoW order (must first); unprioritized items go last.
        const order = { must: 0, should: 1, could: 2, wont: 3 };
        out = [...out].sort((a, b) => {
          const pa = a.priority ? order[a.priority] : 9;
          const pb = b.priority ? order[b.priority] : 9;
          return (pa - pb) * dir;
        });
      } else {
        out = [...out].sort((a, b) => {
          return a[state.sort] == null ? 1 : b[state.sort] == null ? -1
            : (a[state.sort] || '').toString().localeCompare(b[state.sort] || '') * dir;
        });
      }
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
      tbody.innerHTML = '<tr><td colspan="8" class="empty-state" data-i18n="items.empty"></td></tr>';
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
      const ownerCell = canEdit
        ? `<select class="owner-select" data-id="${item.id}" aria-label="${I18N.t('items.owner')}">
             <option value="" ${!item.owner_id ? 'selected' : ''}>${I18N.t('items.unassigned')}</option>
             ${state.ownerOptions.map((p) => `<option value="${p.id}" ${item.owner_id === p.id ? 'selected' : ''}>${escapeHtml(p.username)}</option>`).join('')}
           </select>`
        : (item.owner_username ? escapeHtml(item.owner_username) : '<span class="muted">' + I18N.t('items.unassigned') + '</span>');
      tr.innerHTML = `
        <td class="col-check">${canEdit ? `<input type="checkbox" class="row-check" data-id="${item.id}" style="width:auto">` : ''}</td>
        <td><span class="pill type-${item.type}">${I18N.t(TYPE_KEYS[item.type])}</span></td>
        <td>
          <strong>${escapeHtml(item.title)}</strong>
          ${item.description ? `<div class="muted">${escapeHtml(item.description)}</div>` : ''}
          ${extra}
        </td>
        <td>${item.priority ? `<span class="pill priority-${item.priority}">${I18N.t('priority.' + item.priority)}</span>` : '<span class="muted">—</span>'}</td>
        <td>${statusCell}</td>
        <td>${ownerCell}</td>
        <td>${item.due_date ? escapeHtml(item.due_date) + (isOverdue ? ' <span class="overdue-badge">' + I18N.t('items.overdue') + '</span>' : '') : ''}</td>
        <td>
          <div class="row-actions">
            ${canEdit ? `<button class="btn small secondary edit-btn" data-id="${item.id}" data-i18n="items.edit"></button>
            <button class="btn small secondary dup-item-btn" data-id="${item.id}" title="${I18N.t('items.duplicate')}">⧉</button>
            <button class="btn small danger delete-btn" data-id="${item.id}">✕</button>` : ''}
            <button class="btn small secondary comments-btn" data-id="${item.id}" data-title="${escapeHtml(item.title)}">${I18N.t('items.comments')}</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }
    I18N.apply();
    wireRowButtons();
    wireStatusSelects();
    wireOwnerSelects();
    wireRowChecks();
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

  // Inline owner change: save immediately on select change.
  function wireOwnerSelects() {
    document.querySelectorAll('#items-tbody .owner-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const itemId = Number(sel.dataset.id);
        const ownerId = sel.value === '' ? null : Number(sel.value);
        sel.disabled = true;
        try {
          await API.put('/api/items/' + itemId, { owner_id: ownerId });
          showToast(I18N.t('common.save'));
          refreshAfterChange();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          sel.disabled = false;
        }
      });
    });
  }

  // --- Row selection + bulk actions ---
  function selectedIds() {
    return [...document.querySelectorAll('#items-tbody .row-check:checked')].map((c) => Number(c.dataset.id));
  }

  function updateBulkBar() {
    const bar = document.getElementById('bulk-bar');
    if (!bar) return;
    const ids = selectedIds();
    bar.classList.toggle('hidden', !ids.length);
    if (ids.length) {
      document.getElementById('bulk-count').textContent = I18N.t('items.bulkSelected').replace('{n}', String(ids.length));
    }
  }

  function wireRowChecks() {
    document.querySelectorAll('#items-tbody .row-check').forEach((chk) => {
      chk.addEventListener('change', () => {
        updateBulkBar();
      });
    });
    const all = document.getElementById('check-all');
    if (all) {
      all.checked = false;
      all.addEventListener('change', () => {
        document.querySelectorAll('#items-tbody .row-check').forEach((cb) => { cb.checked = all.checked; });
        updateBulkBar();
      });
    }
  }

  async function applyBulk(fields) {
    const ids = selectedIds();
    if (!ids.length) return;
    try {
      const res = await API.post('/api/projects/' + projectId + '/items/bulk', { ids, ...fields });
      showToast(I18N.t('items.bulkDone').replace('{n}', String(res.updated)));
      // Clear selection so the bar hides and checks don't go stale.
      document.getElementById('check-all').checked = false;
      refreshAfterChange();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  // --- Bulk bar: status / due date / owner / priority applied to all selected items ---
  function populateBulkBar() {
    const statusSel = document.getElementById('bulk-status');
    const ownerSel = document.getElementById('bulk-owner');
    const prioritySel = document.getElementById('bulk-priority');
    if (!statusSel || statusSel.options.length) return;
    statusSel.innerHTML = `<option value="">${I18N.t('items.bulkNoChange')}</option>`
      + [...new Set(Object.values(STATUSES).flat())].map((s) => `<option value="${s}">${I18N.t('status.' + s)}</option>`).join('');
    ownerSel.innerHTML = `<option value="">${I18N.t('items.bulkNoChange')}</option>`
      + `<option value="none">${I18N.t('items.unassigned')}</option>`
      + state.ownerOptions.map((p) => `<option value="${p.id}">${escapeHtml(p.username)}</option>`).join('');
    if (prioritySel && !prioritySel.options.length) {
      prioritySel.innerHTML = `<option value="">${I18N.t('items.bulkNoChange')}</option>`
        + ['must', 'should', 'could', 'wont'].map((p) => `<option value="${p}">${I18N.t('priority.' + p)}</option>`).join('');
    }
  }

  function wireBulkBar() {
    const apply = document.getElementById('bulk-apply');
    if (!apply) return;
    apply.addEventListener('click', () => {
      const fields = {};
      const status = document.getElementById('bulk-status').value;
      const due = document.getElementById('bulk-due').value;
      const owner = document.getElementById('bulk-owner').value;
      const priority = document.getElementById('bulk-priority')?.value;
      if (status) fields.status = status;
      if (due) fields.due_date = due;
      if (owner) fields.owner_id = owner === 'none' ? null : Number(owner);
      if (priority) fields.priority = priority;
      if (!Object.keys(fields).length) {
        showToast(I18N.t('items.bulkNothing'), true);
        return;
      }
      applyBulk(fields);
    });
    document.getElementById('bulk-clear').addEventListener('click', () => {
      document.querySelectorAll('#items-tbody .row-check').forEach((cb) => { cb.checked = false; });
      document.getElementById('check-all').checked = false;
      updateBulkBar();
    });
  }

  // --- Kanban view ---
  // Columns: statuses of the active type tab; generic columns for 'all'.
  function kanbanColumns() {
    if (state.type !== 'all') return STATUSES[state.type] || [];
    return ['open', 'in-progress', 'waiting', 'closed'];
  }

  function renderKanban(items) {
    const boardEl = document.getElementById('kanban-board');
    if (!boardEl) return;
    const canEdit = ['owner', 'editor'].includes(state.myRole);
    const shown = visibleItems(items);
    const cols = kanbanColumns();
    boardEl.innerHTML = '';
    for (const status of cols) {
      const colEl = document.createElement('div');
      colEl.className = 'kanban-col';
      const cards = shown.filter((i) => i.status === status);
      colEl.innerHTML = `
        <div class="kanban-col-head">
          <span class="pill status-${status}">${I18N.t('status.' + status)}</span>
          <span class="muted">${cards.length}</span>
        </div>
        <div class="kanban-cards" data-status="${status}">
          ${cards.map((item) => `
            <div class="kanban-card" draggable="${canEdit}" data-id="${item.id}">
              <div class="kanban-card-title">${escapeHtml(item.title)}</div>
              <div class="kanban-card-meta">
                <span class="pill type-${item.type}">${I18N.t(TYPE_KEYS[item.type])}</span>
                ${item.priority ? `<span class="pill priority-${item.priority}">${I18N.t('priority.' + item.priority)}</span>` : ''}
                ${item.due_date ? `<span class="muted">${escapeHtml(item.due_date)}</span>` : ''}
                ${item.owner_username ? `<span class="muted">👤 ${escapeHtml(item.owner_username)}</span>` : ''}
              </div>
            </div>`).join('')}
        </div>`;
      boardEl.appendChild(colEl);
    }
    wireKanbanDnD(canEdit);
  }

  // Drag & drop: moving a card to another column changes its status.
  function wireKanbanDnD(canEdit) {
    if (!canEdit) return;
    const boardEl = document.getElementById('kanban-board');
    let draggedId = null;
    boardEl.querySelectorAll('.kanban-card[draggable="true"]').forEach((card) => {
      card.addEventListener('dragstart', () => {
        draggedId = Number(card.dataset.id);
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', () => {
        draggedId = null;
        card.classList.remove('dragging');
      });
    });
    boardEl.querySelectorAll('.kanban-cards').forEach((lane) => {
      lane.addEventListener('dragover', (e) => { e.preventDefault(); lane.classList.add('drag-over'); });
      lane.addEventListener('dragleave', () => { lane.classList.remove('drag-over'); });
      lane.addEventListener('drop', async (e) => {
        e.preventDefault();
        lane.classList.remove('drag-over');
        if (!draggedId) return;
        const itemId = draggedId;
        draggedId = null;
        const newStatus = lane.dataset.status;
        const item = (state.lastItems || []).find((i) => i.id === itemId);
        if (!item || item.status === newStatus) return;
        try {
          await API.put('/api/items/' + itemId, { status: newStatus });
          showToast(I18N.t('common.save'));
          refreshAfterChange();
        } catch (err) {
          showToast(err.message, true);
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
    document.querySelectorAll('.dup-item-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await API.post('/api/items/' + btn.dataset.id + '/duplicate', {});
          showToast('Duplicated');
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
      <div class="form-row">
        <div>
          <label data-i18n="items.priority"></label>
          <select id="it-priority">
            <option value="" data-i18n="items.priorityNone"></option>
            ${['must', 'should', 'could', 'wont'].map((p) => `<option value="${p}" ${editing?.priority === p ? 'selected' : ''}>${I18N.t('priority.' + p)}</option>`).join('')}
          </select>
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
      </div>
      <label data-i18n="items.dueDate"></label>
      <input id="it-due" type="date" value="${escapeHtml(editing?.due_date || '')}">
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
        priority: backdrop.querySelector('#it-priority').value || null,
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
            <div><input id="st-member-username" data-i18n-placeholder="projects.addMemberPlaceholder"></div>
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
        const value = backdrop.querySelector('#st-member-username').value.trim();
        const role = backdrop.querySelector('#st-member-role').value;
        const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        const payload = looksLikeEmail ? { email: value, role } : { username: value, role };
        try {
          await API.post('/api/projects/' + p.id + '/members', payload);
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

  // --- Duplicate project button (header) ---
  document.getElementById('dup-project-btn').addEventListener('click', async () => {
    if (!confirm(I18N.t('projects.duplicateConfirm'))) return;
    try {
      const data = await API.post('/api/projects/' + state.project.id + '/duplicate', {});
      showToast('Project duplicated');
      location.href = '/detail.html?id=' + data.id;
    } catch (err) { showToast(err.message, true); }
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
  document.getElementById('filter-priority').addEventListener('change', (e) => {
    state.priority = e.target.value;
    loadItems();
  });
  document.getElementById('filter-search').addEventListener('input', (e) => {
    state.search = e.target.value.trim();
    renderItems(state.lastItems || []);
    renderKanban(state.lastItems || []);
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
      renderKanban(state.lastItems || []);
    });
  });

  // --- View toggle: table / kanban ---
  function setView(view) {
    const tableCard = document.getElementById('table-card');
    const board = document.getElementById('kanban-board');
    const isKanban = view === 'kanban';
    tableCard.classList.toggle('hidden', isKanban);
    board.classList.toggle('hidden', !isKanban);
    document.getElementById('view-table-btn').classList.toggle('active', !isKanban);
    document.getElementById('view-kanban-btn').classList.toggle('active', isKanban);
    localStorage.setItem('raid_view', view);
  }
  document.getElementById('view-table-btn').addEventListener('click', () => setView('table'));
  document.getElementById('view-kanban-btn').addEventListener('click', () => setView('kanban'));

  // --- Saved views (localStorage, per project) ---
  const SAVED_VIEWS_KEY = 'raid_saved_views';
  function loadSavedViews() {
    try { return JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY) || '{}'); }
    catch (e) { return {}; }
  }
  function currentFilters() {
    return {
      type: state.type,
      status: state.status,
      owner: state.owner,
      overdue: state.overdue,
      priority: state.priority,
      search: state.search,
    };
  }
  function applyFilters(f) {
    state.type = f.type || 'all';
    state.status = f.status || '';
    state.owner = f.owner || '';
    state.overdue = Boolean(f.overdue);
    state.priority = f.priority || '';
    state.search = f.search || '';
    document.getElementById('filter-status').value = state.status;
    document.getElementById('filter-owner').value = state.owner;
    document.getElementById('filter-priority').value = state.priority;
    document.getElementById('filter-overdue').checked = state.overdue;
    document.getElementById('filter-search').value = state.search;
    document.querySelectorAll('#type-tabs button').forEach((b) => {
      b.classList.toggle('active', b.dataset.type === state.type);
    });
    loadItems();
  }
  function refreshSavedViewsUI() {
    const sel = document.getElementById('saved-views');
    const views = loadSavedViews()[projectId] || {};
    sel.innerHTML = `<option value="" data-i18n="items.savedViews"></option>`
      + Object.keys(views).map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    I18N.apply();
  }
  function wireSavedViews() {
    const sel = document.getElementById('saved-views');
    const saveBtn = document.getElementById('save-view-btn');
    const delBtn = document.getElementById('delete-view-btn');
    const clearBtn = document.getElementById('clear-filters-btn');
    sel.addEventListener('change', () => {
      const name = sel.value;
      delBtn.classList.toggle('hidden', !name);
      if (!name) return;
      const view = (loadSavedViews()[projectId] || {})[name];
      if (view) applyFilters(view);
    });
    saveBtn.addEventListener('click', () => {
      const backdrop = openModal(`
        <h3 data-i18n="items.saveViewTitle"></h3>
        <div class="form-field">
          <label for="view-name-input" data-i18n="items.saveViewPrompt"></label>
          <input type="text" id="view-name-input" maxlength="40" autocomplete="off">
        </div>
        <p class="form-error hidden" id="view-name-error"></p>
        <div class="modal-actions">
          <button class="btn secondary" id="save-view-cancel" data-i18n="common.cancel"></button>
          <button class="btn" id="save-view-confirm" data-i18n="items.saveView"></button>
        </div>
      `);
      const input = backdrop.querySelector('#view-name-input');
      const errEl = backdrop.querySelector('#view-name-error');
      const confirmBtn = backdrop.querySelector('#save-view-confirm');
      const showError = (msg) => {
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
        input.focus();
      };
      const commit = () => {
        const name = input.value.trim();
        if (!name) {
          showError(I18N.t('items.saveViewRequired'));
          return;
        }
        const all = loadSavedViews();
        all[projectId] = all[projectId] || {};
        if (all[projectId][name] && name !== sel.dataset.pendingOverwrite) {
          // Offer overwrite of an existing view with the same name.
          errEl.textContent = I18N.t('items.saveViewExists').replace('{name}', name);
          errEl.classList.remove('hidden');
          confirmBtn.textContent = I18N.t('items.overwriteView');
          sel.dataset.pendingOverwrite = name;
          return;
        }
        delete sel.dataset.pendingOverwrite;
        all[projectId][name] = currentFilters();
        localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(all));
        refreshSavedViewsUI();
        sel.value = name;
        delBtn.classList.remove('hidden');
        backdrop.remove();
        showToast(I18N.t('common.save'));
      };
      input.addEventListener('input', () => {
        errEl.classList.add('hidden');
        confirmBtn.textContent = I18N.t('items.saveView');
        delete sel.dataset.pendingOverwrite;
      });
      confirmBtn.addEventListener('click', commit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
      });
    });
    delBtn.addEventListener('click', () => {
      const name = sel.value;
      if (!name) return;
      const all = loadSavedViews();
      delete all[projectId][name];
      localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(all));
      refreshSavedViewsUI();
      showToast(I18N.t('common.delete'));
    });
    clearBtn.addEventListener('click', () => {
      sel.value = '';
      delBtn.classList.add('hidden');
      applyFilters({});
    });
  }

  // --- Export ---
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  document.getElementById('export-btn').addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem('oca_token');
      const res = await fetch('/api/projects/' + state.project.id + '/export', {
        headers: { Authorization: 'Bearer ' + token },
      });
      if (!res.ok) throw new Error('Export failed');
      downloadBlob(await res.blob(), 'raid-log-project-' + state.project.id + '.csv');
    } catch (err) { showToast(err.message, true); }
  });
  // PDF export: opens the print-friendly report page (new tab) which
  // triggers the browser print dialog -> "Save as PDF".
  document.getElementById('export-pdf-btn').addEventListener('click', (e) => {
    e.preventDefault();
    window.open('/report.html?id=' + state.project.id, '_blank');
  });
  // Audit log export: CSV of the last 1000 audit entries.
  document.getElementById('export-audit-btn').addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem('oca_token');
      const res = await fetch('/api/projects/' + state.project.id + '/history/export', {
        headers: { Authorization: 'Bearer ' + token },
      });
      if (!res.ok) throw new Error('Export failed');
      downloadBlob(await res.blob(), 'raid-log-project-' + state.project.id + '-audit.csv');
    } catch (err) { showToast(err.message, true); }
  });
  // Excel export: .xls via HTML table (opens natively in Excel, no deps).
  document.getElementById('export-excel-btn').addEventListener('click', () => {
    const items = visibleItems(state.lastItems || []);
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const headers = ['Type', 'Title', 'Description', 'Status', 'Owner', 'Due date', 'Action plan'];
    const rows = items.map((i) => [
      I18N.t(TYPE_KEYS[i.type]), i.title, i.description || '', I18N.t('status.' + i.status),
      i.owner_username || '', i.due_date || '', i.action_plan || '',
    ]);
    const table = `<table><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${
      rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"></head><body>${table}</body></html>`;
    downloadBlob(new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel' }),
      'raid-log-project-' + state.project.id + '.xls');
    showToast(I18N.t('common.save'));
  });

  // --- Init ---
  I18N.load().then(async () => {
    populateFilters();
    populateBulkBar();
    wireBulkBar();
    wireSavedViews();
    refreshSavedViewsUI();
    setView(localStorage.getItem('raid_view') || 'table');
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
