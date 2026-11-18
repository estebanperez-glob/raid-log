// Projects: CRUD, visibility (private|org), join-code invitations, members.
const crypto = require('crypto');
const db = require('../db');
const { ah, requireUser, requireProjectAccess } = require('../helpers');
const { TEMPLATES } = require('../templates');

function logAudit(projectId, userId, action, entityType, entityId, detail) {
  return db.run(
    'INSERT INTO audit_log (project_id, user_id, action, entity_type, entity_id, detail) VALUES ($1, $2, $3, $4, $5, $6)',
    [projectId, userId, action, entityType, entityId, detail]);
}

function generateJoinCode() {
  return crypto.randomBytes(4).toString('hex'); // 8-char code
}

function register(app) {
  // List projects visible to the caller: owned + member + org-visible.
  app.get('/api/projects', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT p.*, u.username AS owner_username,
              (pm.role) AS my_role,
              (SELECT COUNT(*) FROM raid_items ri WHERE ri.project_id = p.id) AS item_count
         FROM projects p
         JOIN users u ON u.id = p.owner_id
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
         WHERE p.owner_id = $1
            OR (pm.user_id IS NOT NULL)
            OR (p.visibility = 'org')
         ORDER BY p.updated_at DESC`,
      [user.id]);
    // Annotate caller's role per project (owner / editor / viewer / org-viewer)
    const result = rows.map((p) => {
      let myRole = 'org-viewer';
      if (p.owner_id === user.id) myRole = 'owner';
      else if (p.my_role === 'editor') myRole = 'editor';
      else if (p.my_role === 'viewer') myRole = 'viewer';
      return {
        id: p.id, name: p.name, description: p.description,
        visibility: p.visibility, status: p.status,
        owner_id: p.owner_id, item_count: Number(p.item_count),
        my_role: myRole, updated_at: p.updated_at,
      };
    });
    res.json({ projects: result });
  }));

  app.post('/api/projects', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const { name, description, visibility, template } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Project name is required' });
    if (String(name).trim().length > 60) return res.status(400).json({ error: 'Project name must be at most 60 characters' });
    const vis = visibility === 'org' ? 'org' : 'private';
    const joinCode = crypto.randomBytes(4).toString('hex');
    const info = await db.run(
      'INSERT INTO projects (name, description, owner_id, visibility, join_code) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [String(name).trim(), description ? String(description).trim() : null, user.id, vis, joinCode]);
    const projectId = Number(info.lastInsertRowid);
    // Optional template: preload RAID items from a predefined template.
    // Language: 'es' or 'en' (defaults to Spanish, the app's default).
    if (template && TEMPLATES[template]) {
      const lang = req.body.lang === 'en' ? 'title_en' : 'title_es';
      for (const tpl of TEMPLATES[template]) {
        await db.run(
          `INSERT INTO raid_items
             (project_id, type, title, description, status, owner_id, due_date, action_plan,
              probability, impact, mitigation, validation_plan, severity, resolution, depends_on, decision_outcome, created_by)
           VALUES ($1,$2,$3,NULL,'open',NULL,NULL,NULL,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            projectId, tpl.type, tpl[lang] || tpl.title_es,
            tpl.probability ?? null, tpl.impact ?? null, tpl.mitigation ?? null,
            tpl.validation_plan ?? null, tpl.severity ?? null, tpl.resolution ?? null,
            tpl.depends_on ?? null, tpl.decision_outcome ?? null, user.id,
          ]);
      }
    }
    await logAudit(projectId, user.id, 'create', 'project', projectId, `Created project "${String(name).trim()}"${template ? ` from template "${template}"` : ''}`);
    res.status(201).json({ id: projectId, join_code: joinCode });
  }));

  app.get('/api/projects/:id', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const { project, role, user } = access;
    const members = await db.all(
      `SELECT pm.user_id, pm.role, u.username FROM project_members pm
       JOIN users u ON u.id = pm.user_id WHERE pm.project_id = $1 ORDER BY pm.created_at`,
      [project.id]);
    const ownerRow = await db.get('SELECT username FROM users WHERE id = $1', [project.owner_id]);
    res.json({
      project: {
        id: project.id, name: project.name, description: project.description,
        visibility: project.visibility, status: project.status,
        owner_id: project.owner_id, owner_username: ownerRow ? ownerRow.username : undefined,
        join_code: role === 'owner' ? project.join_code : undefined,
        my_role: role, my_user_id: user.id,
      },
      members,
    });
  }));

  app.put('/api/projects/:id', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'owner' });
    if (!access) return;
    const { project, user } = access;
    const { name, description, visibility, status } = req.body;
    const updates = [];
    const params = [];
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: 'Project name cannot be empty' });
      if (String(name).trim().length > 60) return res.status(400).json({ error: 'Project name must be at most 60 characters' });
      updates.push(`name = $${params.push(String(name).trim())}`);
    }
    if (description !== undefined) {
      updates.push(`description = $${params.push(String(description).trim() || null)}`);
    }
    if (visibility !== undefined) {
      if (!['private', 'org'].includes(visibility)) return res.status(400).json({ error: 'Invalid visibility' });
      updates.push(`visibility = $${params.push(visibility)}`);
    }
    if (status !== undefined) {
      if (!['active', 'closed'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
      updates.push(`status = $${params.push(status)}`);
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    updates.push(`updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`);
    await db.run(`UPDATE projects SET ${updates.join(', ')} WHERE id = $${params.push(project.id)}`, params);
    await logAudit(project.id, user.id, 'update', 'project', project.id, 'Updated project settings');
    res.json({ ok: true });
  }));

  app.delete('/api/projects/:id', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'owner' });
    if (!access) return;
    await db.run('DELETE FROM projects WHERE id = $1', [access.project.id]);
    res.json({ ok: true });
  }));

  // --- Duplicate project: copy the project with all its RAID items ---
  // Copies: name (+" (copy)"), description, visibility, items (all fields,
  // status reset to the type's default open state, owner cleared, comments
  // and audit history NOT copied). Caller becomes owner of the copy.
  app.post('/api/projects/:id/duplicate', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'editor' });
    if (!access) return;
    const { user, project } = access;
    const newName = (project.name + ' (copy)').slice(0, 60);
    const joinCode = crypto.randomBytes(4).toString('hex');
    const info = await db.run(
      `INSERT INTO projects (name, description, owner_id, visibility, join_code)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [newName, project.description, user.id, project.visibility, joinCode]);
    const newId = Number(info.lastInsertRowid);
    await db.run(
      `INSERT INTO raid_items
         (project_id, type, title, description, status, owner_id, due_date, action_plan,
          probability, impact, mitigation, validation_plan, severity, resolution, depends_on, decision_outcome, created_by)
       SELECT $1, type, title, description, status, NULL, due_date, action_plan,
              probability, impact, mitigation, validation_plan, severity, resolution, depends_on, decision_outcome, $2
         FROM raid_items WHERE project_id = $3`,
      [newId, user.id, project.id]);
    const copied = await db.get('SELECT COUNT(*) AS n FROM raid_items WHERE project_id = $1', [newId]);
    await logAudit(newId, user.id, 'create', 'project', newId, `Duplicated from project "${project.name}" (${project.id}) with ${copied.n} items`);
    res.status(201).json({ id: newId, name: newName, items_copied: Number(copied.n) });
  }));

  // --- Activity feed: recent audit entries for this project ---
  app.get('/api/projects/:id/activity', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    const rows = await db.all(
      `SELECT a.action, a.entity_type, a.entity_id, a.detail, a.created_at, u.username
         FROM audit_log a JOIN users u ON u.id = a.user_id
        WHERE a.project_id = $1
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 100`,
      [access.project.id]);
    res.json({ activity: rows });
  }));

  // --- Join by code (private project invitation) ---
  app.post('/api/join', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const { join_code } = req.body;
    if (!join_code) return res.status(400).json({ error: 'Join code is required' });
    const project = await db.get('SELECT id, name FROM projects WHERE join_code = $1', [String(join_code).trim()]);
    if (!project) return res.status(404).json({ error: 'Invalid join code' });
    const owner = await db.get('SELECT id FROM projects WHERE id = $1 AND owner_id = $2', [project.id, user.id]);
    if (owner) return res.status(400).json({ error: 'You already own this project' });
    await db.run(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'editor')
       ON CONFLICT (project_id, user_id) DO NOTHING`,
      [project.id, user.id]);
    res.json({ ok: true, project_id: project.id, project_name: project.name });
  }));

  // --- Members management (owner only) ---
  // Add member by username or email (avoids exposing the user directory to non-admins).
  app.post('/api/projects/:id/members', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'owner' });
    if (!access) return;
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const role = req.body.role === 'viewer' ? 'viewer' : 'editor';
    if (!username && !email) return res.status(400).json({ error: 'Username or email is required' });
    if (username && email) return res.status(400).json({ error: 'Provide username or email, not both' });
    let target;
    if (email) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Invalid email format' });
      target = await db.get('SELECT id, username FROM users WHERE lower(email) = $1', [email.toLowerCase()]);
      if (!target) return res.status(404).json({ error: 'No user found with email: ' + email });
    } else {
      if (username === access.user.username) return res.status(400).json({ error: 'You are already the project owner' });
      target = await db.get('SELECT id, username FROM users WHERE username = $1', [username]);
      if (!target) return res.status(404).json({ error: 'User not found: ' + username });
    }
    if (target.id === access.user.id) return res.status(400).json({ error: 'You are already the project owner' });
    await db.run(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [access.project.id, target.id, role]);
    await logAudit(access.project.id, access.user.id, 'update', 'member', target.id, `Added member "${target.username}" as ${role}`);
    res.status(201).json({ ok: true, user_id: target.id, username: target.username });
  }));

  app.put('/api/projects/:id/members/:userId', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'owner' });
    if (!access) return;
    const userId = Number(req.params.userId);
    const { role } = req.body;
    if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: 'Invalid user id' });
    if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'Invalid member role' });
    if (userId === access.user.id) return res.status(400).json({ error: 'Use visibility settings instead' });
    const target = await db.get('SELECT id FROM users WHERE id = $1', [userId]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    await db.run(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [access.project.id, userId, role]);
    res.json({ ok: true });
  }));

  app.delete('/api/projects/:id/members/:userId', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res, { minRole: 'owner' });
    if (!access) return;
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: 'Invalid user id' });
    await db.run('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [access.project.id, userId]);
    res.json({ ok: true });
  }));

  // Leave a project voluntarily (members only).
  app.post('/api/projects/:id/leave', ah(async (req, res) => {
    const access = await requireProjectAccess(req, res);
    if (!access) return;
    if (access.role === 'owner') return res.status(400).json({ error: 'Owners cannot leave their own project' });
    if (access.role === 'org-viewer') return res.status(400).json({ error: 'Not a member of this project' });
    await db.run('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [access.project.id, access.user.id]);
    res.json({ ok: true });
  }));
}

module.exports = { register };
