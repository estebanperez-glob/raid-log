// Dashboard: project health snapshot, history (audit log), CSV export.
const db = require('../db');
const { ah, requireProjectAccess } = require('../helpers');

function register(app) {
  // Health snapshot for one project.
  app.get('/api/projects/:projectId/dashboard', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project } = access;

    // Counts by type/status + overdue per group, in one query.
    const rows = await db.all(
      `SELECT type, status, COUNT(*) AS count,
              SUM(CASE WHEN due_date IS NOT NULL AND due_date <> ''
                   AND due_date < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')
                   AND status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')
                  THEN 1 ELSE 0 END) AS overdue
         FROM raid_items WHERE project_id = $1
        GROUP BY type, status`,
      [project.id]);

    const counts = { risk: {}, assumption: {}, issue: {}, dependency: {} };
    let overdueCount = 0;
    for (const r of rows) {
      counts[r.type][r.status] = Number(r.count);
      overdueCount += Number(r.overdue);
    }

    const openIssues = await db.get(
      `SELECT COUNT(*) AS count FROM raid_items
        WHERE project_id = $1 AND type = 'issue' AND status IN ('open', 'in-progress')`,
      [project.id]);
    const highIssues = await db.get(
      `SELECT COUNT(*) AS count FROM raid_items
        WHERE project_id = $1 AND type = 'issue' AND status IN ('open', 'in-progress')
          AND severity IN ('high', 'critical')`,
      [project.id]);
    const openRisks = await db.get(
      `SELECT COUNT(*) AS count FROM raid_items
        WHERE project_id = $1 AND type = 'risk' AND status = 'open'`,
      [project.id]);
    const invalidatedAssumptions = await db.get(
      `SELECT COUNT(*) AS count FROM raid_items
        WHERE project_id = $1 AND type = 'assumption' AND status = 'invalidated'`,
      [project.id]);

    // Health score: start at 100, subtract penalties.
    const healthScore = Math.max(0, Math.min(100,
      100
      - Math.min(30, overdueCount * 10)
      - Number(highIssues.count) * 10
      - Number(invalidatedAssumptions.count) * 5
    ));

    res.json({
      dashboard: {
        counts,
        overdue_count: overdueCount,
        open_issues: Number(openIssues.count),
        high_issues: Number(highIssues.count),
        open_risks: Number(openRisks.count),
        invalidated_assumptions: Number(invalidatedAssumptions.count),
        health_score: healthScore,
      },
    });
  }));

  // Weekly trend for one project: items created vs resolved per week,
  // plus current open count. Uses item_status_history (status changes) and
  // raid_items.created_at. Returns the last 8 weeks.
  app.get('/api/projects/:projectId/trends', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project } = access;

    // Created per week (ISO week label = Monday date).
    const created = await db.all(
      `SELECT to_char(date_trunc('week', to_timestamp(created_at, 'YYYY-MM-DD HH24:MI:SS')), 'YYYY-MM-DD') AS week,
              COUNT(*) AS count
         FROM raid_items WHERE project_id = $1
       GROUP BY 1 ORDER BY 1`,
      [project.id]);

    // "Closed" = first transition into a done status per item.
    const closed = await db.all(
      `SELECT to_char(date_trunc('week', to_timestamp(h.created_at, 'YYYY-MM-DD HH24:MI:SS')), 'YYYY-MM-DD') AS week,
              COUNT(DISTINCT h.item_id) AS count
         FROM item_status_history h
        WHERE h.project_id = $1
          AND h.to_status IN ('closed', 'mitigated', 'validated', 'satisfied', 'resolved', 'invalidated')
       GROUP BY 1 ORDER BY 1`,
      [project.id]);

    // Current open count (not in a terminal status).
    const openNow = await db.get(
      `SELECT COUNT(*) AS count FROM raid_items
        WHERE project_id = $1 AND status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')`,
      [project.id]);

    // Merge into a continuous weekly series for the last 8 weeks.
    const weeks = {};
    for (const r of closed) {
      weeks[r.week] = weeks[r.week] || { week: r.week, created: 0, closed: 0 };
      weeks[r.week].closed = Number(r.count);
    }
    for (const r of created) {
      if (!weeks[r.week]) weeks[r.week] = { week: r.week, created: 0, closed: 0 };
      weeks[r.week].created = Number(r.count);
    }
    const list = Object.values(weeks).sort((a, b) => a.week.localeCompare(b.week)).slice(-8);
    res.json({ trends: { weeks: list, open_now: Number(openNow.count) } });
  }));

  // History (audit log) for one project.
  app.get('/api/projects/:projectId/history', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    const rows = await db.all(
      `SELECT a.*, u.username FROM audit_log a JOIN users u ON u.id = a.user_id
       WHERE a.project_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT $2`,
      [access.project.id, limit]);
    res.json({ history: rows });
  }));

  // CSV export of the audit log (auditoría exportable).
  app.get('/api/projects/:projectId/history/export', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project } = access;
    const rows = await db.all(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.detail, a.created_at, u.username AS user
         FROM audit_log a JOIN users u ON u.id = a.user_id
        WHERE a.project_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 1000`,
      [project.id]);
    const headers = ['created_at', 'user', 'action', 'entity_type', 'entity_id', 'detail'];
    const escapeCsv = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/\"/g, '""') + '"' : s;
    };
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="raid-log-project-${project.id}-audit.csv"`);
    res.send(csv);
  }));

  // CSV export of the full RAID log.
  app.get('/api/projects/:projectId/export', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project } = access;
    const rows = await db.all(
      `SELECT ri.id, ri.type, ri.title, ri.description, ri.status,
              u.username AS owner, ri.due_date, ri.action_plan,
              ri.probability, ri.impact, ri.mitigation,
              ri.validation_plan, ri.severity, ri.resolution,
              ri.depends_on, ri.decision_outcome,
              cu.username AS created_by, ri.created_at, ri.updated_at
         FROM raid_items ri
         LEFT JOIN users u ON u.id = ri.owner_id
         JOIN users cu ON cu.id = ri.created_by
        WHERE ri.project_id = $1 ORDER BY ri.type, ri.id`,
      [project.id]);
    const headers = [
      'id', 'type', 'title', 'description', 'status', 'owner', 'due_date',
      'action_plan', 'probability', 'impact', 'mitigation', 'validation_plan',
      'severity', 'resolution', 'depends_on', 'decision_outcome', 'created_by',
      'created_at', 'updated_at',
    ];
    const escapeCsv = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="raid-log-project-${project.id}.csv"`);
    res.send(csv);
  }));
}

module.exports = { register };
