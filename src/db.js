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
-- Sliding inactivity timeout (SSDLC v3.2 §8.3): refreshed on each authenticated use.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_used_at TEXT;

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
  -- MoSCoW priority (order of attention for the team, orthogonal to severity).
  -- Nullable: optional field, legacy items have no priority.
  priority TEXT CHECK (priority IN ('must', 'should', 'could', 'wont') OR priority IS NULL),
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_raid_items_project ON raid_items(project_id);
CREATE INDEX IF NOT EXISTS idx_raid_items_owner ON raid_items(owner_id);

-- MoSCoW priority (order of attention, orthogonal to severity). Nullable:
-- optional field, legacy items have no priority.
ALTER TABLE raid_items ADD COLUMN IF NOT EXISTS priority TEXT CHECK (priority IN ('must', 'should', 'could', 'wont') OR priority IS NULL);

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

-- Status transitions per item (for the project trend chart). One row per
-- status change; created_at uses the same TEXT format as the rest.
CREATE TABLE IF NOT EXISTS item_status_history (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES raid_items(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_status_history_item ON item_status_history(item_id);
CREATE INDEX IF NOT EXISTS idx_status_history_project ON item_status_history(project_id);

-- In-app notifications (no email by design). kind:
--   overdue        -> an item assigned to me passed its due date
--   assigned       -> an item was assigned to me
--   comment        -> someone commented on an item I own
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES raid_items(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('overdue', 'assigned', 'comment')),
  message TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read);

-- API tokens for external integrations (Jira, CI/CD pipelines). The raw key
-- is shown once at creation; only its SHA-256 hash is stored. Tokens inherit
-- the owner's project access but are read-only by default.
CREATE TABLE IF NOT EXISTS api_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  read_only INTEGER NOT NULL DEFAULT 1,
  revoked INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

-- SSO (OIDC) state for CSRF protection. Rows are single-use with 10-min TTL.
CREATE TABLE IF NOT EXISTS sso_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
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
