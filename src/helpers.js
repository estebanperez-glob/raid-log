// Shared helpers: auth primitives and per-project access enforcement.
const crypto = require('crypto');
const db = require('./db');

// Wrap async route handlers so rejections reach the Express error handler.
function ah(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// --- Auth: scrypt password hashing + Bearer token sessions (30-day expiry) ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

async function getUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;

  // API tokens (raid_sk_...) resolve to their owner and are read-only by
  // default: they can read anything the owner can read, but never mutate.
  if (token.startsWith('raid_sk_')) {
    const hash = sha256(token);
    const row = await db.get(
      `SELECT u.id, u.username, u.role, t.read_only, t.id AS token_id
        FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.revoked = 0
         AND (t.expires_at IS NULL OR t.expires_at > to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))`,
      [hash]);
    if (!row) return null;
    // Fire-and-forget last-used stamp (never blocks the request).
    db.run('UPDATE api_tokens SET last_used_at = to_char(now() AT TIME ZONE \'UTC\', \'YYYY-MM-DD HH24:MI:SS\') WHERE id = $1', [row.token_id]).catch(() => {});
    return { id: row.id, username: row.username, role: row.role, viaApiToken: true, apiTokenReadOnly: Boolean(row.read_only) };
  }

  const row = await db.get(
    `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.created_at >= to_char(now() AT TIME ZONE 'UTC' - interval '30 days', 'YYYY-MM-DD HH24:MI:SS')
       AND (s.last_used_at IS NULL OR s.last_used_at >= to_char(now() AT TIME ZONE 'UTC' - interval '7 days', 'YYYY-MM-DD HH24:MI:SS'))`,
    [token]);
  if (row) touchSession(token); // fire-and-forget sliding timeout refresh
  return row || null;
}

// --- Session hygiene (SSDLC v3.2 §8.3/§8.4) ---
// Sliding inactivity timeout: a session unused for 7 days is rejected and
// purged; active sessions refresh last_used_at. Absolute expiry stays 30 days.
const SESSION_INACTIVITY_DAYS = 7;

async function touchSession(token) {
  try {
    await db.run(
      `UPDATE sessions SET last_used_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
       WHERE token = $1`, [token]);
  } catch (e) { /* non-fatal */ }
}

// Purge expired sessions (>30 days) and audit entries older than 365 days.
// Runs at startup and then every 24h. audit_log retention (>=90 days required)
// is kept well above the minimum.
function startSessionPurge() {
  const purge = async () => {
    try {
      await db.run(`DELETE FROM sessions WHERE created_at < to_char(now() AT TIME ZONE 'UTC' - interval '30 days', 'YYYY-MM-DD HH24:MI:SS')`);
      await db.run(`DELETE FROM sessions WHERE last_used_at IS NOT NULL AND last_used_at < to_char(now() AT TIME ZONE 'UTC' - interval '7 days', 'YYYY-MM-DD HH24:MI:SS')`);
      await db.run(`DELETE FROM audit_log WHERE created_at < to_char(now() AT TIME ZONE 'UTC' - interval '365 days', 'YYYY-MM-DD HH24:MI:SS')`);
    } catch (e) { console.error('Purge job error:', e.message); }
  };
  purge();
  return setInterval(purge, 24 * 60 * 60 * 1000);
}

// --- API tokens for external integrations ---
function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

// Rate limiter for API-token requests: per token id, 120 req/min.
const apiTokenHits = new Map();
function apiTokenRateLimit(req, res, next) {
  const header = req.headers.authorization || '';
  const key = header.startsWith('Bearer raid_sk_') ? header.slice(7, 27) : (req.ip || 'unknown');
  const now = Date.now();
  const entry = apiTokenHits.get(key) || { count: 0, reset: now + 60000 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 60000; }
  entry.count += 1;
  apiTokenHits.set(key, entry);
  if (entry.count > 120) return res.status(429).json({ error: 'Too many requests, try again later' });
  next();
}

// --- Per-project access control ---
// Returns the session user, or null after sending 401.
async function requireUser(req, res) {
  const user = await getUser(req);
  if (!user) res.status(401).json({ error: 'Login required' });
  return user;
}

// Resolve the project AND the caller's relationship to it:
//   owner            -> full control
//   editor (member)  -> can edit items
//   viewer (member)  -> read-only
//   org-reader       -> logged-in user, project visibility 'org' (read-only)
// Private projects are only visible to owner + members. There is no admin
// bypass for private projects by design.
async function requireProjectAccess(req, res, { minRole = 'org-viewer' } = {}) {
  const user = await getUser(req);
  if (!user) {
    res.status(401).json({ error: 'Login required' });
    return null;
  }
  const projectId = Number(req.params.projectId || req.params.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    res.status(400).json({ error: 'Invalid project id' });
    return null;
  }
  const project = await db.get('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  let role = null;
  if (project.owner_id === user.id) {
    role = 'owner';
  } else {
    const member = await db.get(
      'SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2',
      [project.id, user.id]);
    if (member) role = member.role;
  }
  if (!role && project.visibility === 'org') role = 'org-viewer';
  if (!role) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const LEVELS = { 'org-viewer': 0, viewer: 1, editor: 2, owner: 3 };
  if ((LEVELS[role] || 0) < (LEVELS[minRole] || 0)) {
    res.status(403).json({ error: 'Insufficient permissions' });
    return null;
  }
  // API tokens are read-only by default: any write-level access is denied.
  if (user.viaApiToken && user.apiTokenReadOnly && (LEVELS[minRole] || 0) > LEVELS.viewer) {
    res.status(403).json({ error: 'API token is read-only' });
    return null;
  }
  return { user, project, role };
}

// Simple in-memory rate limiter (per IP) for auth endpoints.
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const entry = hits.get(key) || { count: 0, reset: now + windowMs };
    if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
    entry.count += 1;
    hits.set(key, entry);
    if (entry.count > max) return res.status(429).json({ error: 'Too many requests, try again later' });
    next();
  };
}

const authRateLimit = rateLimit({ windowMs: 60000, max: 10 });

// Role hierarchy: user < admin < master. Masters can do everything admins can.
const ROLE_LEVELS = { user: 0, admin: 1, master: 2 };

function hasRole(user, role) {
  return (ROLE_LEVELS[user?.role] || 0) >= (ROLE_LEVELS[role] || 0);
}

// Middleware factory: requires the session user to have at least `role`.
function requireRole(role) {
  return async (req, res, next) => {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ error: 'Login required' });
    if (!hasRole(user, role)) return res.status(403).json({ error: 'Insufficient permissions' });
    req.user = user;
    next();
  };
}

module.exports = {
  ah, hashPassword, verifyPassword, getUser, requireUser, requireProjectAccess,
  authRateLimit, rateLimit, hasRole, requireRole, sha256, apiTokenRateLimit,
  startSessionPurge,
};
