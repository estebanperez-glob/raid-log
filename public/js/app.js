// Projects list page.
(function () {
  if (!requireLogin()) return;
  document.getElementById('header-root').innerHTML = buildHeader('nav.projects');
  document.getElementById('footer-root').innerHTML = buildFooter();
  I18N.load().then(() => { wireHeader(); wireFooter(); });

  const grid = document.getElementById('projects-grid');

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
          <a class="btn small" href="/detail.html?id=${p.id}" data-i18n="projects.open"></a>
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
      try {
        const data = await API.post('/api/projects', { name, description, visibility });
        backdrop.remove();
        showToast('Project created');
        location.href = '/detail.html?id=' + data.id;
      } catch (err) {
        backdrop.querySelector('#np-error').textContent = err.message;
      }
    });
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

  I18N.load().then(() => {
    I18N.apply();
    loadProjects();
  });
})();
