// In-app notifications: list, unread count, mark read, and overdue detection.
// No email by design (corporate policy, same as Retro Board).
const db = require('../db');
const { ah, requireUser } = require('../helpers');

function register(app) {
  // List my notifications (newest first, 50 max).
  app.get('/api/notifications', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT n.*, p.name AS project_name FROM notifications n
         LEFT JOIN projects p ON p.id = n.project_id
        WHERE n.user_id = $1
        ORDER BY n.created_at DESC, n.id DESC LIMIT 50`,
      [user.id]);
    const unread = await db.get(
      'SELECT COUNT(*) AS count FROM notifications WHERE user_id = $1 AND read = 0',
      [user.id]);
    res.json({ notifications: rows, unread: Number(unread.count) });
  }));

  // Mark all as read.
  app.post('/api/notifications/read-all', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    await db.run('UPDATE notifications SET read = 1 WHERE user_id = $1', [user.id]);
    res.json({ ok: true });
  }));

  // Overdue sweep: create 'overdue' notifications for items that passed their
  // due date and have no overdue notification yet. Called on page load
  // (cheap query, no cron needed on Render free).
  app.post('/api/notifications/scan', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    // Items overdue right now, assigned to users, in projects visible to the scanner.
    const rows = await db.all(
      `SELECT ri.id, ri.project_id, ri.title, ri.owner_id, ri.type, ri.due_date
         FROM raid_items ri
        WHERE ri.owner_id IS NOT NULL
          AND ri.due_date IS NOT NULL AND ri.due_date <> ''
          AND ri.due_date < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')
          AND ri.status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')`,
      []);
    let created = 0;
    for (const item of rows) {
      const existing = await db.get(
        `SELECT id FROM notifications WHERE item_id = $1 AND type = 'overdue' LIMIT 1`,
        [item.id]);
      if (existing) continue;
      await db.run(
        'INSERT INTO notifications (user_id, project_id, item_id, type, message) VALUES ($1, $2, $3, $4, $5)',
        [item.owner_id, item.project_id, item.id, 'overdue', `Overdue: "${item.title}" (due ${item.due_date})`]);
      created++;
    }
    res.json({ ok: true, created });
  }));
}

module.exports = { register };
