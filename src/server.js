const express = require('express');
const path = require('path');
const db = require('./db');
const { rateLimit } = require('./helpers');

const app = express();

app.set('trust proxy', 1);

// --- Security headers (SSDLC v3.2 §8.6) ---
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// --- General API rate limit: 100 req/min per IP (SSDLC v3.2 §8.9.3) ---
// Health check is exempt so Render probes are never throttled.
const apiRateLimit = rateLimit({ windowMs: 60000, max: 100 });
app.use('/api', (req, res, next) => (req.path === '/health' ? next() : apiRateLimit(req, res, next)));

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Route modules
require('./routes/auth').register(app);
require('./routes/sso').register(app); // dormant unless SSO_ENABLED=true
require('./routes/projects').register(app);
require('./routes/items').register(app);
require('./routes/dashboard').register(app);
require('./routes/admin').register(app);
require('./routes/notifications').register(app);
require('./routes/tokens').register(app);

// --- Health check ---
app.get('/api/health', (req, res) => {
  db.get('SELECT 1')
    .then(() => res.json({ ok: true }))
    .catch(() => res.status(503).json({ ok: false }));
});

// --- Error handler ---
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;

db.initSchema()
  .then(() => {
    require('./helpers').startSessionPurge(); // sessions >30d / audit >365d
    app.listen(PORT, () => console.log(`RAID Log running on port ${PORT}`));
  })
  .catch((err) => {
    console.error('Failed to init schema:', err);
    process.exit(1);
  });
