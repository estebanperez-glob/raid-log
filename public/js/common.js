// Common client utilities: API client, theme, i18n, toasts, modals, header.
// SSO return: capture token from fragment (#s=1&token=...) before anything else.
(function captureSsoFragment() {
  if (!location.hash.startsWith('#sso=1')) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('token');
  if (token) {
    localStorage.setItem('oca_token', token);
    history.replaceState(null, '', location.pathname + location.search);
  }
})();

const API = {
  async request(method, url, body) {
    const token = localStorage.getItem('oca_token');
    const headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  },
  get: (url) => API.request('GET', url),
  post: (url, body) => API.request('POST', url, body),
  put: (url, body) => API.request('PUT', url, body),
  del: (url) => API.request('DELETE', url),
};

// --- Theme (light/dark, persisted) ---
const Theme = {
  KEY: 'oca_theme',
  current() { return localStorage.getItem(Theme.KEY) || 'light'; },
  apply(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const btn = document.querySelector('.theme-toggle');
    if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  },
  toggle() {
    const next = Theme.current() === 'dark' ? 'light' : 'dark';
    localStorage.setItem(Theme.KEY, next);
    Theme.apply(next);
  },
  init() {
    Theme.apply(Theme.current());
    document.querySelector('.theme-toggle')?.addEventListener('click', () => Theme.toggle());
  },
};

// --- i18n (ES/EN) ---
const I18N = {
  dicts: {},
  lang: localStorage.getItem('oca_lang') || 'es',
  t(key) {
    const dict = I18N.dicts[I18N.lang] || {};
    return dict[key] || key;
  },
  setLang(lang) {
    I18N.lang = lang;
    localStorage.setItem('oca_lang', lang);
    I18N.apply();
  },
  apply() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = I18N.t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = I18N.t(el.getAttribute('data-i18n-placeholder'));
    });
  },
  async load() {
    try {
      const res = await fetch('/js/i18n.json');
      I18N.dicts = await res.json();
    } catch (e) {
      I18N.dicts = { es: {}, en: {} };
    }
    I18N.apply();
  },
  init() {
    const btn = document.querySelector('.lang-toggle');
    if (btn) {
      btn.textContent = I18N.lang === 'es' ? 'EN' : 'ES';
      btn.addEventListener('click', () => {
        I18N.setLang(I18N.lang === 'es' ? 'en' : 'es');
        btn.textContent = I18N.lang === 'es' ? 'EN' : 'ES';
      });
    }
  },
};

// --- HTML escaping (XSS-safe interpolation) ---
function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// --- Toast ---
function showToast(message, isError) {
  document.querySelectorAll('.toast').forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.setAttribute('role', 'status');
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// --- Modal ---
function openModal(innerHtml) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal">' + innerHtml + '</div>';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  // Auto-wire cancel/close buttons and the Escape key.
  backdrop.querySelectorAll('[id$="-cancel"], [id$="-close"]').forEach((btn) => {
    btn.addEventListener('click', () => backdrop.remove());
  });
  const onKey = (e) => {
    if (e.key === 'Escape') {
      backdrop.remove();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  // Modals are injected dynamically — translate their data-i18n labels now.
  I18N.apply();
  const first = backdrop.querySelector('input, select, textarea, button');
  if (first) first.focus();
  return backdrop;
}

// --- Login guard ---
function requireLogin() {
  if (!localStorage.getItem('oca_token')) {
    location.href = '/index.html';
    return false;
  }
  return true;
}

// --- Header ---
function buildHeader(active) {
  const links = [
    { href: '/app.html', key: 'nav.projects' },
    { href: '/my-items.html', key: 'nav.myItems' },
  ];
  const username = localStorage.getItem('oca_username') || '';
  const userRole = localStorage.getItem('oca_role') || 'user';
  const adminLink = ['admin', 'master'].includes(userRole)
    ? `<a href="/admin.html" class="${active === 'admin' ? 'active' : ''}" data-i18n="nav.admin"></a>`
    : '';
  return `
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="app-header">
      <a class="logo" href="/app.html"><span class="logo-mark">◆</span> RAID Log</a>
      <nav class="nav-links" aria-label="Main">
        ${links.map((l) => `<a href="${l.href}" class="${l.key === active ? 'active' : ''}" data-i18n="${l.key}"></a>`).join('')}
        ${adminLink}
      </nav>
      <div class="header-controls">
        <span class="nav-user">${escapeHtml(username)}</span>
        <button class="header-btn notif-btn" aria-label="Notifications">🔔<span class="notif-badge hidden" id="notif-badge"></span></button>
        <button class="header-btn theme-toggle" aria-label="Toggle theme">🌙</button>
        <button class="header-btn lang-toggle" aria-label="Change language">EN</button>
        <button class="header-btn logout-btn" data-i18n="nav.logout"></button>
      </div>
    </header>`;
}

// --- Notifications (in-app, no email) ---
const Notifs = {
  async load() {
    try { return await API.get('/api/notifications'); }
    catch (err) { return { notifications: [], unread: 0 }; }
  },
  async refreshBadge() {
    const data = await Notifs.load();
    const badge = document.getElementById('notif-badge');
    if (badge) {
      if (data.unread > 0) {
        badge.textContent = data.unread > 9 ? '9+' : String(data.unread);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
    return data;
  },
  async open() {
    // Overdue sweep first (best-effort, creates notifications server-side).
    try { await API.post('/api/notifications/scan', {}); } catch (e) { /* ignore */ }
    const data = await Notifs.refreshBadge();
    openModal(`
      <h3 data-i18n="notif.title"></h3>
      <div class="notif-list">
        ${data.notifications.length ? data.notifications.map((n) => `
          <div class="activity-row notif-row ${n.read ? '' : 'unread'}">
            <span class="notif-icon">${n.type === 'overdue' ? '⏰' : (n.type === 'assigned' ? '👤' : '💬')}</span>
            <div>
              <div>${escapeHtml(n.message)}</div>
              <span class="muted" style="font-size:0.8rem">${escapeHtml(n.project_name || '')} · ${n.created_at}</span>
            </div>
          </div>`).join('') : '<p class="muted" data-i18n="notif.empty"></p>'}
      </div>
      <div class="modal-actions">
        <button class="btn secondary" id="notif-read-all" data-i18n="notif.markAllRead"></button>
        <button class="btn secondary" id="notif-close">✕</button>
      </div>
    `);
    document.getElementById('notif-read-all')?.addEventListener('click', async () => {
      try {
        await API.post('/api/notifications/read-all', {});
        document.querySelector('.modal-backdrop')?.remove();
        Notifs.refreshBadge();
      } catch (err) { showToast(err.message, true); }
    });
  },
};

function wireHeader() {
  document.querySelector('.logout-btn')?.addEventListener('click', async () => {
    try { await API.post('/api/logout'); } catch (e) { /* ignore */ }
    localStorage.removeItem('oca_token');
    localStorage.removeItem('oca_username');
    localStorage.removeItem('oca_role');
    location.href = '/index.html';
  });
  // Notifications: initial badge load + open on click.
  if (document.querySelector('.notif-btn')) {
    Notifs.refreshBadge();
    document.querySelector('.notif-btn').addEventListener('click', () => Notifs.open());
  }
  Theme.init();
  I18N.init();
  I18N.apply();
}

// --- Footer (3 columns: Product / Account / brand) ---
function buildFooter() {
  return `
    <footer class="app-footer">
      <div class="footer-grid">
        <div class="footer-col">
          <h4 data-i18n="footer.product"></h4>
          <p class="footer-tagline" data-i18n="footer.tagline"></p>
          <ul>
            <li><a href="/app.html" data-i18n="nav.projects"></a></li>
            <li><a href="/my-items.html" data-i18n="nav.myItems"></a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4 data-i18n="footer.account"></h4>
          <ul>
            <li><a href="/my-items.html" data-i18n="nav.myItems"></a></li>
            <li><a href="/app.html" data-i18n="nav.projects"></a></li>
            <li><a href="/admin.html" class="footer-admin-link" data-i18n="nav.admin"></a></li>
          </ul>
        </div>
        <div class="footer-col footer-brand">
          <span class="footer-logo"><span class="logo-mark">◆</span> RAID Log</span>
          <p data-i18n="footer.brandLine"></p>
        </div>
      </div>
      <div class="footer-bottom">
        <span data-i18n="footer.copyright"></span>
      </div>
    </footer>`;
}

function wireFooter() {
  // Hide the Admin link in the footer for non-admin users.
  const userRole = localStorage.getItem('oca_role') || 'user';
  if (!['admin', 'master'].includes(userRole)) {
    document.querySelectorAll('.app-footer a[href="/admin.html"]').forEach((a) => a.remove());
  }
}
