// Admin page: list users, create users directly, manage roles/passwords/deletion.
// Access: admin+ (list), master (create/role/reset/delete).
(function () {
  'use strict';

  if (!requireLogin()) return;
  document.getElementById('header-root').innerHTML = buildHeader('admin');
  document.getElementById('footer-root').innerHTML = buildFooter();
  I18N.load().then(() => { wireHeader(); wireFooter(); });

  const state = { users: [], me: null };

  // --- Guard: only admin+ can stay on this page ---
  async function init() {
    await I18N.load();
    try {
      const me = await API.get('/api/me');
      state.me = me.user;
      if (!state.me || !['admin', 'master'].includes(state.me.role)) {
        document.getElementById('main').innerHTML =
          '<p class="empty-state">' + escapeHtml(I18N.t('admin.noAccess')) + '</p>';
        return;
      }
    } catch (err) {
      location.href = '/index.html';
      return;
    }
    document.getElementById('new-user-btn').style.display =
      state.me.role === 'master' ? '' : 'none';
    document.getElementById('new-user-btn').addEventListener('click', openNewUserModal);
    loadUsers();
  }

  async function loadUsers() {
    try {
      const data = await API.get('/api/admin/users');
      state.users = data.users;
      renderUsers();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderUsers() {
    const grid = document.getElementById('users-grid');
    if (!state.users.length) {
      grid.innerHTML = '<p class="empty-state" data-i18n="admin.empty"></p>';
      I18N.apply();
      return;
    }
    const isMaster = state.me.role === 'master';
    grid.innerHTML = `
      <table class="raid-table">
        <thead>
          <tr>
            <th data-i18n="admin.colUser"></th>
            <th data-i18n="admin.colRole"></th>
            <th data-i18n="admin.colProjects"></th>
            <th data-i18n="admin.colCreated"></th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${state.users.map((u) => `
            <tr>
              <td><strong>${escapeHtml(u.username)}</strong></td>
              <td><span class="status-pill status-${u.role}">${escapeHtml(I18N.t('admin.role.' + u.role))}</span></td>
              <td>${u.project_count}</td>
              <td class="muted">${escapeHtml(u.created_at)}</td>
              <td class="row" style="gap:6px;justify-content:flex-end">
                ${isMaster && u.id !== state.me.id ? `
                  <button class="btn small secondary" data-act="role" data-id="${u.id}" data-role="${u.role}">${I18N.t('admin.changeRole')}</button>
                  <button class="btn small secondary" data-act="reset" data-id="${u.id}">${I18N.t('admin.resetPass')}</button>
                  <button class="btn small danger" data-act="delete" data-id="${u.id}" data-username="${escapeHtml(u.username)}">${I18N.t('common.delete')}</button>
                ` : ''}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>`;
    I18N.apply();
    wireRowButtons();
  }

  function wireRowButtons() {
    document.querySelectorAll('#users-grid [data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const user = state.users.find((u) => u.id === Number(btn.dataset.id));
        if (!user) return;
        if (btn.dataset.act === 'role') await changeRole(user);
        if (btn.dataset.act === 'reset') await resetPassword(user);
        if (btn.dataset.act === 'delete') await deleteUser(user);
      });
    });
  }

  // --- Change role ---
  async function changeRole(user) {
    const next = user.role === 'user' ? 'admin' : user.role === 'admin' ? 'master' : 'user';
    const labels = { user: 'admin.role.user', admin: 'admin.role.admin', master: 'admin.role.master' };
    const confirmed = confirm(I18N.t('admin.roleConfirm')
      .replace('{name}', user.username)
      .replace('{role}', I18N.t(labels[next])));
    if (!confirmed) return;
    try {
      await API.put('/api/admin/users/' + user.id + '/role', { role: next });
      showToast('Saved');
      loadUsers();
    } catch (err) { showToast(err.message, true); }
  }

  // --- Reset password ---
  async function resetPassword(user) {
    const newPassword = prompt(I18N.t('admin.resetPrompt').replace('{name}', user.username));
    if (newPassword === null) return;
    if (newPassword.length < 8) return showToast(I18N.t('admin.passTooShort'), true);
    try {
      await API.post('/api/admin/users/' + user.id + '/reset-password', { new_password: newPassword });
      showToast('Saved');
    } catch (err) { showToast(err.message, true); }
  }

  // --- Delete user ---
  async function deleteUser(user) {
    if (!confirm(I18N.t('admin.deleteConfirm').replace('{name}', user.username))) return;
    try {
      await API.del('/api/admin/users/' + user.id);
      showToast('Deleted');
      loadUsers();
    } catch (err) { showToast(err.message, true); }
  }

  // --- New user modal ---
  function openNewUserModal() {
    const backdrop = openModal(`
      <h3 data-i18n="admin.newUser"></h3>
      <label data-i18n="admin.username"></label>
      <input id="nu-username" maxlength="40" data-i18n-placeholder="admin.usernamePlaceholder">
      <label data-i18n="admin.password"></label>
      <input id="nu-password" type="password" maxlength="100">
      <div class="form-row">
        <div>
          <label data-i18n="admin.role"></label>
          <select id="nu-role">
            <option value="user" data-i18n="admin.role.user"></option>
            <option value="admin" data-i18n="admin.role.admin"></option>
          </select>
        </div>
      </div>
      <label data-i18n="admin.securityQuestion"></label>
      <input id="nu-question" maxlength="200" placeholder="¿Cuál es tu ciudad?">
      <label data-i18n="admin.securityAnswer"></label>
      <input id="nu-answer" maxlength="200">
      <p class="auth-error" id="nu-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn secondary" id="nu-cancel" data-i18n="common.cancel"></button>
        <button class="btn" id="nu-save" data-i18n="common.save"></button>
      </div>
    `);
    backdrop.querySelector('#nu-cancel').addEventListener('click', () => backdrop.remove());
    backdrop.querySelector('#nu-save').addEventListener('click', async () => {
      const saveBtn = backdrop.querySelector('#nu-save');
      saveBtn.disabled = true;
      saveBtn.textContent = I18N.t('common.saving');
      try {
        await API.post('/api/admin/users', {
          username: backdrop.querySelector('#nu-username').value,
          password: backdrop.querySelector('#nu-password').value,
          role: backdrop.querySelector('#nu-role').value,
          security_question: backdrop.querySelector('#nu-question').value,
          security_answer: backdrop.querySelector('#nu-answer').value,
        });
        backdrop.remove();
        showToast(I18N.t('admin.userCreated'));
        loadUsers();
      } catch (err) {
        backdrop.querySelector('#nu-error').textContent = err.message;
        saveBtn.disabled = false;
        saveBtn.textContent = I18N.t('common.save');
      }
    });
  }

  init();
})();
