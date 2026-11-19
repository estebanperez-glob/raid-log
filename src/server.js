const express = require('express');
const path = require('path');
const db = require('./db');

const app = express();

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Route modules
require('./routes/auth').register(app);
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
    app.listen(PORT, () => console.log(`RAID Log running on port ${PORT}`));
  })
  .catch((err) => {
    console.error('Failed to init schema:', err);
    process.exit(1);
  });
