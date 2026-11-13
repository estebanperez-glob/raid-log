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
  const row = await db.get(
    `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.created_at >= to_char(now() AT TIME ZONE 'UTC' - interval '30 days', 'YYYY-MM-DD HH24:MI:SS')`,
    [token]);
  return row || null;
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
  authRateLimit, rateLimit, hasRole, requireRole,
};
