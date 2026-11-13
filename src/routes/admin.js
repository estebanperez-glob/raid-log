// Admin routes: list users (admin+), manage roles/passwords/deletion (master only).
const crypto = require('crypto');
const db = require('../db');
const { ah, requireRole, hashPassword } = require('../helpers');

function register(app) {
  // List all users (admin+).
  app.get('/api/admin/users', requireRole('admin'), ah(async (req, res) => {
    const rows = await db.all(
      `SELECT u.id, u.username, u.role, u.created_at,
              (SELECT COUNT(*) FROM projects p WHERE p.owner_id = u.id) AS project_count
         FROM users u ORDER BY u.id`);
    res.json({ users: rows });
  }));

  // Create a user directly (master only) — for onboarding without self-registration.
  app.post('/api/admin/users', requireRole('master'), ah(async (req, res) => {
    const { username, password, role, security_question, security_answer } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
    if (String(username).trim().length < 3) return res.status(400).json({ error: 'Username must be at least 3 characters' });
    if (String(username).trim().length > 40) return res.status(400).json({ error: 'Username must be at most 40 characters' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (String(password).length > 100) return res.status(400).json({ error: 'Password must be at most 100 characters' });
    const userRole = ['user', 'admin'].includes(role) ? role : 'user';
    const existing = await db.get('SELECT id FROM users WHERE username = $1', [String(username).trim().toLowerCase()]);
    if (existing) return res.status(409).json({ error: 'Username already taken' });
    const info = await db.run(
      'INSERT INTO users (username, password_hash, security_question, security_answer_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [
        String(username).trim().toLowerCase(),
        hashPassword(password),
        security_question ? String(security_question).trim() : null,
        security_answer ? hashPassword(String(security_answer).trim().toLowerCase()) : null,
        userRole,
      ]);
    res.status(201).json({ id: Number(info.lastInsertRowid), username: String(username).trim().toLowerCase(), role: userRole });
  }));

  // Change a user's role (master only, cannot demote yourself).
  app.put('/api/admin/users/:id/role', requireRole('master'), ah(async (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });
    const { role } = req.body;
    if (!['user', 'admin', 'master'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (targetId === req.user.id && role !== 'master') {
      return res.status(400).json({ error: 'Masters cannot demote themselves' });
    }
    const target = await db.get('SELECT id FROM users WHERE id = $1', [targetId]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    await db.run('UPDATE users SET role = $1 WHERE id = $2', [role, targetId]);
    res.json({ ok: true });
  }));

  // Reset a user's password (master only). Kills their sessions.
  app.post('/api/admin/users/:id/reset-password', requireRole('master'), ah(async (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });
    const { new_password } = req.body;
    if (!new_password || new_password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const target = await db.get('SELECT id FROM users WHERE id = $1', [targetId]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    await db.run('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(new_password), targetId]);
    await db.run('DELETE FROM sessions WHERE user_id = $1', [targetId]);
    res.json({ ok: true });
  }));

  // Delete a user (master only, cannot delete yourself).
  app.delete('/api/admin/users/:id', requireRole('master'), ah(async (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'Masters cannot delete themselves' });
    const target = await db.get('SELECT id FROM users WHERE id = $1', [targetId]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    await db.run('DELETE FROM users WHERE id = $1', [targetId]);
    res.json({ ok: true });
  }));
}

module.exports = { register };
