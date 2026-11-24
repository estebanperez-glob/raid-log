// RAID items: CRUD with per-type theory validation, filters, comments, my-items.
const db = require('../db');
const { ah, requireUser, requireProjectAccess } = require('../helpers');

const ITEM_TYPES = ['risk', 'assumption', 'issue', 'dependency'];

// Statuses per item type (theory-aligned):
//   risk       -> open | mitigated | closed (occurred -> becomes an issue)
//   assumption -> open | validated | invalidated | closed
//   issue      -> open | in-progress | resolved | closed
//   dependency -> waiting | satisfied | closed
const STATUSES = {
  risk: ['open', 'mitigated', 'closed'],
  assumption: ['open', 'validated', 'invalidated', 'closed'],
  issue: ['open', 'in-progress', 'resolved', 'closed'],
  dependency: ['waiting', 'satisfied', 'closed'],
};

const LEVELS3 = ['low', 'medium', 'high'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
// MoSCoW: order of attention for the team (orthogonal to severity/impact).
const PRIORITIES = ['must', 'should', 'could', 'wont'];

function logAudit(projectId, userId, action, entityType, entityId, detail) {
  return db.run(
    'INSERT INTO audit_log (project_id, user_id, action, entity_type, entity_id, detail) VALUES ($1, $2, $3, $4, $5, $6)',
    [projectId, userId, action, entityType, entityId, detail]);
}

// Record a status transition (feeds the project trend chart).
function logStatusChange(projectId, itemId, userId, fromStatus, toStatus) {
  if (fromStatus === toStatus) return Promise.resolve();
  return db.run(
    'INSERT INTO item_status_history (item_id, project_id, from_status, to_status, user_id) VALUES ($1, $2, $3, $4, $5)',
    [itemId, projectId, fromStatus, toStatus, userId]);
}

// Create an in-app notification for a user (best-effort, never blocks).
function notify(userId, projectId, itemId, type, message) {
  return db.run(
    'INSERT INTO notifications (user_id, project_id, item_id, type, message) VALUES ($1, $2, $3, $4, $5)',
    [userId, projectId, itemId, type, message]).catch(() => {});
}

// Validate + normalize the item payload. Returns { errors, item } where item
// holds ONLY the provided fields (merged onto `existing` semantics by caller).
function validateItemPayload(body, { existing = null } = {}) {
  const errors = [];
  const item = {};
  const currentType = body.type || existing?.type;

  if (body.type !== undefined) {
    if (!ITEM_TYPES.includes(body.type)) errors.push('Invalid item type');
    else item.type = body.type;
  }
  if (body.title !== undefined) {
    const title = String(body.title).trim();
    if (!title) errors.push('Title is required');
    else if (title.length > 120) errors.push('Title must be at most 120 characters');
    else item.title = title;
  }
  if (body.description !== undefined) item.description = String(body.description ?? '').trim() || null;
  if (body.status !== undefined) {
    const allowed = STATUSES[currentType] || [];
    if (!allowed.includes(body.status)) errors.push(`Invalid status for type ${currentType || 'unknown'}`);
    else item.status = body.status;
  }
  if (body.owner_id !== undefined) {
    if (body.owner_id === null) item.owner_id = null;
    else {
      const ownerId = Number(body.owner_id);
      if (!Number.isInteger(ownerId) || ownerId <= 0) errors.push('Invalid owner id');
      else item.owner_id = ownerId;
    }
  }
  if (body.due_date !== undefined) item.due_date = String(body.due_date ?? '').trim() || null;
  if (body.action_plan !== undefined) item.action_plan = String(body.action_plan ?? '').trim() || null;
  // risk
  if (body.probability !== undefined) {
    if (body.probability !== null && !LEVELS3.includes(body.probability)) errors.push('Invalid probability');
    else item.probability = body.probability;
  }
  if (body.impact !== undefined) {
    if (body.impact !== null && !LEVELS3.includes(body.impact)) errors.push('Invalid impact');
    else item.impact = body.impact;
  }
  if (body.mitigation !== undefined) item.mitigation = String(body.mitigation ?? '').trim() || null;
  // assumption
  if (body.validation_plan !== undefined) item.validation_plan = String(body.validation_plan ?? '').trim() || null;
  // issue
  if (body.severity !== undefined) {
    if (body.severity !== null && !SEVERITIES.includes(body.severity)) errors.push('Invalid severity');
    else item.severity = body.severity;
  }
  if (body.resolution !== undefined) item.resolution = String(body.resolution ?? '').trim() || null;
  // dependency
  if (body.depends_on !== undefined) item.depends_on = String(body.depends_on ?? '').trim() || null;
  if (body.decision_outcome !== undefined) item.decision_outcome = String(body.decision_outcome ?? '').trim() || null;
  // MoSCoW priority (all types)
  if (body.priority !== undefined) {
    if (body.priority !== null && !PRIORITIES.includes(body.priority)) errors.push('Invalid priority');
    else item.priority = body.priority;
  }
  return { errors, item };
}

function register(app) {
  // List items of a project with filters: ?type=&status=&owner_id=&overdue=1
  app.get('/api/projects/:projectId/items', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project } = access;
    const clauses = ['project_id = $1'];
    const params = [project.id];
    if (req.query.type && ITEM_TYPES.includes(req.query.type)) {
      clauses.push(`type = $${params.push(req.query.type)}`);
    }
    if (req.query.status) {
      clauses.push(`status = $${params.push(String(req.query.status))}`);
    }
    if (req.query.owner_id) {
      if (req.query.owner_id === 'me') params.push(access.user.id);
      else params.push(Number(req.query.owner_id));
      clauses.push(`owner_id = $${params.length}`);
    }
    if (req.query.overdue === '1') {
      clauses.push(`due_date IS NOT NULL AND due_date <> '' AND due_date < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AND status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')`);
    }
    if (req.query.priority && PRIORITIES.includes(req.query.priority)) {
      clauses.push(`priority = $${params.push(req.query.priority)}`);
    }
    const rows = await db.all(
      `SELECT ri.*, u.username AS owner_username, cu.username AS created_by_username
         FROM raid_items ri
         LEFT JOIN users u ON u.id = ri.owner_id
         JOIN users cu ON cu.id = ri.created_by
         WHERE ${clauses.join(' AND ')}
         ORDER BY
           CASE WHEN ri.due_date IS NULL OR ri.due_date = '' THEN 1 ELSE 0 END,
           ri.due_date ASC,
           ri.id DESC`,
      params);
    res.json({ items: rows });
  }));

  app.post('/api/projects/:projectId/items', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    const { user, project } = access;
    const { errors, item } = validateItemPayload(req.body, { requireNew: true });
    if (errors.length) return res.status(400).json({ error: errors[0] });
    if (!item.title) return res.status(400).json({ error: 'Title is required' });
    if (!item.type) return res.status(400).json({ error: 'Item type is required' });
    if (item.owner_id !== null && item.owner_id !== undefined) {
      const owner = await db.get('SELECT id FROM users WHERE id = $1', [item.owner_id]);
      if (!owner) return res.status(400).json({ error: 'Owner user not found' });
    }
    const info = await db.run(
      `INSERT INTO raid_items
         (project_id, type, title, description, status, owner_id, due_date, action_plan,
          probability, impact, mitigation, validation_plan, severity, resolution, depends_on, decision_outcome, priority, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [
        project.id, item.type, item.title, item.description, item.status || 'open',
        item.owner_id ?? null, item.due_date ?? null, item.action_plan ?? null,
        item.probability ?? null, item.impact ?? null, item.mitigation ?? null,
        item.validation_plan ?? null, item.severity ?? null, item.resolution ?? null,
        item.depends_on ?? null, item.decision_outcome ?? null, item.priority ?? null, user.id,
      ]);
    const itemId = Number(info.lastInsertRowid);
    await logAudit(project.id, user.id, 'create', 'item', itemId, `Added ${item.type}: "${item.title}"`);
    // Notify the assignee (not the creator themselves).
    if (item.owner_id && item.owner_id !== user.id) {
      notify(item.owner_id, project.id, itemId, 'assigned', `${user.username} assigned you a ${item.type}: "${item.title}"`);
    }
    res.status(201).json({ id: itemId });
  }));

  app.get('/api/items/:id', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid item id' });
    const item = await db.get(
      `SELECT ri.*, u.username AS owner_username, cu.username AS created_by_username, p.name AS project_name
         FROM raid_items ri
         LEFT JOIN users u ON u.id = ri.owner_id
         JOIN users cu ON cu.id = ri.created_by
         JOIN projects p ON p.id = ri.project_id
        WHERE ri.id = $1`, [req.params.id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    // Access check via the parent project
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    res.json({ item });
  }));

  app.put('/api/items/:id', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid item id' });
    const item = await db.get('SELECT * FROM raid_items WHERE id = $1', [id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    const { errors, item: updates } = validateItemPayload(req.body, { existing: item });
    if (errors.length) return res.status(400).json({ error: errors[0] });
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    const sets = [];
    const params = [];
    for (const [key, value] of Object.entries(updates)) {
      sets.push(`${key} = $${params.push(value)}`);
    }
    sets.push(`updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`);
    await db.run(`UPDATE raid_items SET ${sets.join(', ')} WHERE id = $${params.push(id)}`, params);
    if (updates.status !== undefined) {
      await logStatusChange(item.project_id, id, user.id, item.status, updates.status);
    }
    // Notify the new assignee when ownership changes to someone else.
    if (updates.owner_id !== undefined && updates.owner_id && updates.owner_id !== item.owner_id && updates.owner_id !== user.id) {
      notify(updates.owner_id, item.project_id, id, 'assigned', `${user.username} assigned you a ${item.type}: "${item.title}"`);
    }
    await logAudit(item.project_id, user.id, 'update', 'item', id, `Updated ${item.type} "${item.title}"`);
    res.json({ ok: true });
  }));

  // Bulk update: apply the same field(s) to many items at once.
  // Body: { ids: number[], status?, due_date?, owner_id? } — at least one field.
  app.post('/api/projects/:projectId/items/bulk', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    const { user, project } = access;
    const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    if (!ids.length) return res.status(400).json({ error: 'At least one item id is required' });
    if (ids.length > 200) return res.status(400).json({ error: 'At most 200 items per bulk update' });

    // Validate each provided field. Status is type-specific, so it is checked
    // per item below (each item is validated against its own type).
    const updates = {};
    if (req.body.due_date !== undefined) {
      const due = String(req.body.due_date ?? '').trim();
      if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return res.status(400).json({ error: 'Invalid due date (expected YYYY-MM-DD)' });
      updates.due_date = due || null;
    }
    if (req.body.owner_id !== undefined) {
      if (req.body.owner_id === null) updates.owner_id = null;
      else {
        const ownerId = Number(req.body.owner_id);
        if (!Number.isInteger(ownerId) || ownerId <= 0) return res.status(400).json({ error: 'Invalid owner id' });
        const owner = await db.get('SELECT id FROM users WHERE id = $1', [ownerId]);
        if (!owner) return res.status(400).json({ error: 'Owner user not found' });
        updates.owner_id = ownerId;
      }
    }
    if (req.body.status !== undefined) updates.status = req.body.status;
    if (req.body.priority !== undefined) {
      if (req.body.priority !== null && !PRIORITIES.includes(req.body.priority)) return res.status(400).json({ error: 'Invalid priority' });
      updates.priority = req.body.priority;
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });

    // Load target items (must belong to this project).
    const placeholders = ids.map((_, i) => `$${i + 2}`).join(', ');
    const targets = await db.all(
      `SELECT id, type, title FROM raid_items WHERE project_id = $1 AND id IN (${placeholders})`,
      [project.id, ...ids]);
    if (!targets.length) return res.status(404).json({ error: 'No matching items in this project' });

    let updated = 0;
    for (const target of targets) {
      const fields = { ...updates };
      // Status is type-specific: skip items whose type does not accept it.
      if (fields.status !== undefined && !(STATUSES[target.type] || []).includes(fields.status)) {
        delete fields.status;
      }
      if (!Object.keys(fields).length) continue;
      const sets = [];
      const params = [];
      for (const [key, value] of Object.entries(fields)) {
        sets.push(`${key} = $${params.push(value)}`);
      }
      sets.push(`updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`);
      await db.run(`UPDATE raid_items SET ${sets.join(', ')} WHERE id = $${params.push(target.id)}`, params);
      await logAudit(project.id, user.id, 'update', 'item', target.id, `Bulk updated ${target.type} "${target.title}"`);
      updated++;
    }
    res.json({ ok: true, updated });
  }));

  app.delete('/api/items/:id', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid item id' });
    const item = await db.get('SELECT * FROM raid_items WHERE id = $1', [id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    await db.run('DELETE FROM raid_items WHERE id = $1', [id]);
    await logAudit(item.project_id, user.id, 'delete', 'item', id, `Deleted ${item.type} "${item.title}"`);
    res.json({ ok: true });
  }));

  // --- Duplicate item: copy within the same project ---
  // Copies all fields; title gets " (copy)" suffix; status reset to 'open';
  // owner cleared. Comments are NOT copied.
  app.post('/api/items/:id/duplicate', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid item id' });
    const item = await db.get('SELECT * FROM raid_items WHERE id = $1', [id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    const newTitle = (item.title + ' (copy)').slice(0, 120);
    const info = await db.run(
      `INSERT INTO raid_items
         (project_id, type, title, description, status, owner_id, due_date, action_plan,
          probability, impact, mitigation, validation_plan, severity, resolution, depends_on, decision_outcome, priority, created_by)
       VALUES ($1,$2,$3,$4,'open',NULL,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [
        item.project_id, item.type, newTitle, item.description, item.due_date, item.action_plan,
        item.probability, item.impact, item.mitigation, item.validation_plan,
        item.severity, item.resolution, item.depends_on, item.decision_outcome, item.priority, user.id,
      ]);
    const newId = Number(info.lastInsertRowid);
    await logAudit(item.project_id, user.id, 'create', 'item', newId, `Duplicated ${item.type} "${item.title}"`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }));

  // --- Comments per item ---
  app.get('/api/items/:id/comments', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const item = await db.get('SELECT project_id FROM raid_items WHERE id = $1', [req.params.id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const rows = await db.all(
      `SELECT c.*, u.username FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.item_id = $1 ORDER BY c.created_at ASC, c.id ASC`,
      [req.params.id]);
    res.json({ comments: rows });
  }));

  app.post('/api/items/:id/comments', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const item = await db.get('SELECT id, project_id, title, owner_id FROM raid_items WHERE id = $1', [req.params.id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    req.params.projectId = item.project_id;
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { body } = req.body;
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'Comment body is required' });
    if (String(body).length > 2000) return res.status(400).json({ error: 'Comment must be at most 2000 characters' });
    const info = await db.run(
      'INSERT INTO comments (item_id, user_id, body) VALUES ($1, $2, $3) RETURNING id',
      [item.id, access.user.id, String(body).trim()]);
    // Notify the item owner (not the commenter themselves).
    if (item.owner_id && item.owner_id !== access.user.id) {
      notify(item.owner_id, item.project_id, item.id, 'comment', `${access.user.username} commented on "${item.title}"`);
    }
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }));

  // --- Upcoming due items across all my visible projects (home widget) ---
  // Returns items due within the next 7 days (or already overdue), assigned
  // to anyone, in projects the caller can see.
  app.get('/api/upcoming', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT ri.id, ri.type, ri.title, ri.status, ri.due_date, ri.project_id, p.name AS project_name,
              (ri.due_date < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')) AS is_overdue
         FROM raid_items ri
         JOIN projects p ON p.id = ri.project_id
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
        WHERE ri.owner_id IS NOT NULL
          AND ri.due_date IS NOT NULL AND ri.due_date <> ''
          AND ri.due_date <= to_char(now() AT TIME ZONE 'UTC' + interval '7 days', 'YYYY-MM-DD')
          AND ri.status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')
          AND (p.owner_id = $1 OR pm.user_id IS NOT NULL OR p.visibility = 'org')
        ORDER BY ri.due_date ASC
        LIMIT 20`,
      [user.id]);
    res.json({ items: rows });
  }));

  // --- My Items: RAID items assigned to me across all my visible projects ---
  app.get('/api/my-items', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT ri.*, p.name AS project_name,
              (ri.due_date IS NOT NULL AND ri.due_date <> ''
               AND ri.due_date < to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')
               AND ri.status NOT IN ('closed', 'mitigated', 'validated', 'satisfied')) AS is_overdue
         FROM raid_items ri
         JOIN projects p ON p.id = ri.project_id
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
         WHERE ri.owner_id = $1
           AND (p.owner_id = $1 OR pm.user_id IS NOT NULL OR p.visibility = 'org')
         ORDER BY
           CASE WHEN ri.due_date IS NULL OR ri.due_date = '' THEN 1 ELSE 0 END,
           ri.due_date ASC
         LIMIT 200`,
      [user.id]);
    res.json({ items: rows });
  }));
}

module.exports = { register, STATUSES };
