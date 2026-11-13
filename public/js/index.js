// Login page: login, register, password reset via security question.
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

  function showTab(tab) {
    const isLogin = tab === 'login';
    loginTab.classList.toggle('active', isLogin);
    registerTab.classList.toggle('active', !isLogin);
    loginForm.classList.toggle('hidden', !isLogin);
    registerForm.classList.toggle('hidden', isLogin);
    resetSection.classList.add('hidden');
  }

  document.getElementById('login-tab').addEventListener('click', () => showTab('login'));
  document.getElementById('register-tab')?.addEventListener('click', () => showTab('register'));

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      const data = await API.post('/api/login', { username, password });
      localStorage.setItem('oca_token', data.token);
      localStorage.setItem('oca_username', data.username);
      localStorage.setItem('oca_role', data.role || 'user');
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
      location.href = '/app.html';
    } catch (err) {
      document.getElementById('register-error').textContent = err.message;
    }
  });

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
})();
