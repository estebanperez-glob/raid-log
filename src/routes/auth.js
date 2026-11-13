// Auth routes: register, login, logout, me, password reset via security question.
const crypto = require('crypto');
const db = require('../db');
const { ah, hashPassword, verifyPassword, getUser, authRateLimit } = require('../helpers');

function register(app) {
  app.post('/api/register', authRateLimit, ah(async (req, res) => {
    const { username, password, security_question, security_answer, email } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
    if (username.trim().length < 3) return res.status(400).json({ error: 'Username must be at least 3 characters' });
    if (username.trim().length > 40) return res.status(400).json({ error: 'Username must be at most 40 characters' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (password.length > 100) return res.status(400).json({ error: 'Password must be at most 100 characters' });
    const emailNorm = email ? String(email).trim().toLowerCase() : null;
    if (emailNorm) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) return res.status(400).json({ error: 'Invalid email format' });
      const emailTaken = await db.get('SELECT id FROM users WHERE lower(email) = $1', [emailNorm]);
      if (emailTaken) return res.status(409).json({ error: 'Email already registered' });
    }
    const existing = await db.get('SELECT id FROM users WHERE username = $1', [username.trim().toLowerCase()]);
    if (existing) return res.status(409).json({ error: 'Username already taken' });
    const info = await db.run(
      'INSERT INTO users (username, password_hash, security_question, security_answer_hash, email) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [
        username.trim().toLowerCase(),
        hashPassword(password),
        security_question ? String(security_question).trim() : null,
        security_answer ? hashPassword(String(security_answer).trim().toLowerCase()) : null,
        emailNorm,
      ]);
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, Number(info.lastInsertRowid)]);
    res.status(201).json({ token, username: username.trim().toLowerCase(), role: 'user' });
  }));

  app.post('/api/login', authRateLimit, ah(async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
    const user = await db.get('SELECT id, password_hash, role FROM users WHERE username = $1', [username.trim().toLowerCase()]);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, user.id]);
    res.json({ token, username: username.trim().toLowerCase(), role: user.role || 'user' });
  }));

  app.post('/api/logout', ah(async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (token) await db.run('DELETE FROM sessions WHERE token = $1', [token]);
    res.json({ ok: true });
  }));

  app.get('/api/me', ah(async (req, res) => {
    const user = await getUser(req);
    if (user) {
      res.json({ user: { id: user.id, username: user.username, role: user.role } });
    } else {
      res.json({ user: null });
    }
  }));

  // --- Password reset via security question (no email needed) ---
  // GET is anti-enumeration: always returns a generic question shape.
  app.get('/api/forgot-password/:username', ah(async (req, res) => {
    const user = await db.get('SELECT security_question FROM users WHERE username = $1', [req.params.username.trim().toLowerCase()]);
    if (!user || !user.security_question) {
      return res.json({ security_question: 'What is your favorite color?' });
    }
    res.json({ security_question: user.security_question });
  }));

  app.post('/api/forgot-password/:username', authRateLimit, ah(async (req, res) => {
    const { security_answer, new_password } = req.body;
    if (!security_answer || !new_password) return res.status(400).json({ error: 'Answer and new password are required' });
    if (new_password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const user = await db.get('SELECT id, security_answer_hash FROM users WHERE username = $1', [req.params.username.trim().toLowerCase()]);
    if (!user || !user.security_answer_hash || !verifyPassword(String(security_answer).trim().toLowerCase(), user.security_answer_hash)) {
      return res.status(401).json({ error: 'Incorrect answer to the security question' });
    }
    await db.run('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(new_password), user.id]);
    await db.run('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    res.json({ ok: true });
  }));
}

module.exports = { register };
