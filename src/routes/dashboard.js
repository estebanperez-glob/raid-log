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
