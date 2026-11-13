require('dotenv').config();
// Neon CLI pulls service env vars into .env.local — load it too if present.
require('dotenv').config({ path: '.env.local', override: false });

const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required (e.g. postgres://user:pass@host/db?sslmode=require)');
  process.exit(1);
}

// Neon requires TLS. Same treatment as retro-board: uselibpqcompat=true
// silences the pg-connection-string v2.14 deprecation warning.
const connectionString = (() => {
  const url = process.env.DATABASE_URL;
  if (/uselibpqcompat=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'uselibpqcompat=true';
})();

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  security_question TEXT,
  security_answer_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

-- Role-based access (Retro Board / OCAssistant style): 'user' < 'admin' < 'master'.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';

-- Email for member invitations by email (unique, nullable for legacy users).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT UNIQUE;

-- A project groups one RAID log. visibility: 'private' (owner + invited
-- members only) or 'org' (any logged-in user can view; members can edit).
CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'org')),
  join_code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);

-- Membership for private projects (owner is implicit; this table holds invited
-- collaborators). role: 'editor' | 'viewer'.
CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('editor', 'viewer')),
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  UNIQUE(project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);

-- One RAID item. type follows the theory:
--   risk        -> potential future event (probability, impact, mitigation)
--   assumption  -> condition believed true without proof (validation, status)
--   issue       -> active problem blocking progress now (severity, resolution)
--   dependency  -> external input needed before work continues / decision made
CREATE TABLE IF NOT EXISTS raid_items (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('risk', 'assumption', 'issue', 'dependency')),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date TEXT,
  action_plan TEXT,
  -- risk-specific
  probability TEXT CHECK (probability IN ('low', 'medium', 'high') OR probability IS NULL),
  impact TEXT CHECK (impact IN ('low', 'medium', 'high') OR impact IS NULL),
  mitigation TEXT,
  -- assumption-specific
  validation_plan TEXT,
  -- issue-specific
  severity TEXT CHECK (severity IN ('low', 'medium', 'high', 'critical') OR severity IS NULL),
  resolution TEXT,
  -- dependency-specific
  depends_on TEXT,
  decision_outcome TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_raid_items_project ON raid_items(project_id);
CREATE INDEX IF NOT EXISTS idx_raid_items_owner ON raid_items(owner_id);

-- Comments per RAID item.
CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES raid_items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_id);

-- Audit trail: every create/update/delete of items and projects is recorded
-- for the history view and post-project review.
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_log(project_id);
`;

async function initSchema() {
  await pool.query(SCHEMA);
}

async function close() {
  await pool.end();
}

async function all(sql, params = []) {
  const res = await pool.query(sql, params);
  return res.rows;
}

async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0];
}

async function run(sql, params = []) {
  const res = await pool.query(sql, params);
  return { lastInsertRowid: res.rows[0]?.id ?? null, rowCount: res.rowCount };
}

module.exports = { pool, initSchema, all, get, run, close };
