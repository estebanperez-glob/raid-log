// Login page: login, register, password reset via security question, join by code.
(function () {
  // Already logged in? go to projects
  if (localStorage.getItem('oca_token')) {
    location.href = '/app.html';
    return;
  }

  I18N.load();

  const loginTab = document.getElementById('login-tab');
  const registerTab = document.getElementById('register-tab');
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const resetSection = document.getElementById('reset-section');
  const joinSection = document.getElementById('join-section');
  const joinInput = document.getElementById('join-code-input');
  const joinError = document.getElementById('join-error');
  const joinResult = document.getElementById('join-result');

  function showTab(tab) {
    const isLogin = tab === 'login';
    loginTab.classList.toggle('active', isLogin);
    registerTab.classList.toggle('active', !isLogin);
    loginForm.classList.toggle('hidden', !isLogin);
    registerForm.classList.toggle('hidden', isLogin);
    resetSection.classList.add('hidden');
    joinSection.classList.add('hidden');
  }

  document.getElementById('login-tab').addEventListener('click', () => showTab('login'));
  document.getElementById('register-tab')?.addEventListener('click', () => showTab('register'));

  document.getElementById('forgot-link')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    if (!username) {
      document.getElementById('login-error').textContent = I18N.t('auth.username') + ' required';
      return;
    }
    try {
      const data = await API.get('/api/forgot-password/' + encodeURIComponent(username));
      document.getElementById('reset-question').textContent = data.security_question;
      loginForm.classList.add('hidden');
      registerForm.classList.add('hidden');
      resetSection.classList.remove('hidden');
    } catch (err) {
      document.getElementById('login-error').textContent = err.message;
    }
  });

  document.getElementById('reset-submit')?.addEventListener('click', async () => {
    const username = document.getElementById('login-username').value.trim();
    const security_answer = document.getElementById('reset-answer').value;
    const new_password = document.getElementById('reset-password').value;
    try {
      await API.post('/api/forgot-password/' + encodeURIComponent(username), { security_answer, new_password });
      showToast('Password updated. Log in with your new password.');
      resetSection.classList.add('hidden');
      showTab('login');
    } catch (err) {
      document.getElementById('reset-error').textContent = err.message;
    }
  });

  // --- Join by code (from the login screen) ---
  function showJoin() {
    loginForm.classList.add('hidden');
    registerForm.classList.add('hidden');
    resetSection.classList.add('hidden');
    joinSection.classList.remove('hidden');
    joinInput.focus();
  }

  // Support ?code= links: /index.html?code=a1b2c3d4 opens the join form pre-filled.
  const urlCode = new URLSearchParams(location.search).get('code');
  if (urlCode) {
    showJoin();
    joinInput.value = urlCode;
  }

  document.getElementById('join-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    showJoin();
  });

  document.getElementById('join-back').addEventListener('click', (e) => {
    e.preventDefault();
    showTab('login');
  });

  document.getElementById('join-submit').addEventListener('click', async () => {
    const code = joinInput.value.trim();
    if (!code) {
      joinError.textContent = I18N.t('auth.joinCodeRequired');
      return;
    }
    // Not logged in? stash the code and ask for credentials first.
    if (!localStorage.getItem('oca_token')) {
      sessionStorage.setItem('raid_pending_join', code);
      joinResult.textContent = I18N.t('auth.joinLoginFirst');
      showTab('login');
      return;
    }
    try {
      const data = await API.post('/api/join', { join_code: code });
      showToast(I18N.t('auth.joinedToast').replace('{name}', data.project_name));
      location.href = '/app.html';
    } catch (err) {
      joinError.textContent = err.message;
    }
  });

  // After login/register: if a code is pending, join before going to projects.
  async function consumePendingJoin() {
    const code = sessionStorage.getItem('raid_pending_join');
    if (!code) return;
    sessionStorage.removeItem('raid_pending_join');
    try {
      const data = await API.post('/api/join', { join_code: code });
      showToast(I18N.t('auth.joinedToast').replace('{name}', data.project_name));
    } catch (err) {
      showToast(err.message, true);
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      const data = await API.post('/api/login', { username, password });
      localStorage.setItem('oca_token', data.token);
      localStorage.setItem('oca_username', data.username);
      localStorage.setItem('oca_role', data.role || 'user');
      await consumePendingJoin();
      location.href = '/app.html';
    } catch (err) {
      document.getElementById('login-error').textContent = err.message;
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reg-username').value;
    const password = document.getElementById('reg-password').value;
    const security_question = document.getElementById('reg-question').value;
    const security_answer = document.getElementById('reg-answer').value;
    try {
      const data = await API.post('/api/register', { username, password, security_question, security_answer });
      localStorage.setItem('oca_token', data.token);
      localStorage.setItem('oca_username', data.username);
      localStorage.setItem('oca_role', data.role || 'user');
      await consumePendingJoin();
      location.href = '/app.html';
    } catch (err) {
      document.getElementById('register-error').textContent = err.message;
    }
  });
})();
