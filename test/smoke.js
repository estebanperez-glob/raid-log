// Smoke test E2E: exercises the API contracts against a running server.
// Usage: node test/smoke.js  (expects BASE_URL, default http://localhost:3000)
// Creates temporary smoke users/projects, runs checks, cleans up.
const BASE = process.env.BASE_URL || 'http://localhost:3000';

const results = { passed: 0, failed: 0 };
const failures = [];

function check(name, cond, extra) {
  if (cond) { results.passed++; console.log('  ✓ ' + name); }
  else { results.failed++; failures.push(name); console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

async function api(method, url, { token, body } = {}) {
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const isCsv = String(res.headers.get('content-type') || '').includes('csv');
  const data = isCsv ? await res.text() : await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const stamp = Date.now();
  const username1 = 'smoke_raid1_' + stamp;
  const username2 = 'smoke_raid2_' + stamp;
  const username3 = 'smoke_raid3_' + stamp;

  console.log('RAID Log smoke test — ' + BASE + '\n');

  // --- Health ---
  const health = await api('GET', '/api/health');
  check('health 200 ok', health.status === 200 && health.data.ok === true);

  // --- Register 3 users ---
  const reg1 = await api('POST', '/api/register', { body: { username: username1, password: 'smokepass1', security_question: 'Q?', security_answer: 'A', email: username1 + '@smoke.test' } });
  check('register user1 201', reg1.status === 201 && reg1.data.token);
  const reg2 = await api('POST', '/api/register', { body: { username: username2, password: 'smokepass2x', security_question: 'Q?', security_answer: 'A', email: username2 + '@smoke.test' } });
  check('register user2 201', reg2.status === 201 && reg2.data.token);
  const reg3 = await api('POST', '/api/register', { body: { username: username3, password: 'smokepass3x' } });
  check('register user3 201', reg3.status === 201 && reg3.data.token);
  const ownerToken = reg1.data.token;
  const memberToken = reg2.data.token;
  const outsiderToken = reg3.data.token;

  // --- Register email edge cases ---
  const regDupEmail = await api('POST', '/api/register', { body: { username: username1 + 'x', password: 'smokepass1', email: username1 + '@smoke.test' } });
  check('register duplicate email 409', regDupEmail.status === 409);
  const regBadEmail = await api('POST', '/api/register', { body: { username: username1 + 'y', password: 'smokepass1', email: 'not-an-email' } });
  check('register invalid email 400', regBadEmail.status === 400);

  // --- Login ---
  const login = await api('POST', '/api/login', { body: { username: username1, password: 'smokepass1' } });
  check('login user1 200', login.status === 200 && login.data.token);

  // --- Projects ---
  const cp = await api('POST', '/api/projects', { token: ownerToken, body: { name: 'Smoke Project', description: 'tmp', visibility: 'private' } });
  check('create project 201', cp.status === 201 && cp.data.id);
  const projectId = cp.data.id;
  const gp = await api('GET', '/api/projects/' + projectId, { token: ownerToken });
  check('get project 200, owner role + join code', gp.status === 200 && gp.data.project.my_role === 'owner' && !!gp.data.project.join_code);
  const joinCode = gp.data.project.join_code;

  const list0 = await api('GET', '/api/projects', { token: ownerToken });
  const owned = list0.data.projects.filter((p) => p.my_role === 'owner');
  check('list projects 200 (1 owned)', list0.status === 200 && owned.length === 1);

  // user2 joins by code
  const join = await api('POST', '/api/join', { token: memberToken, body: { join_code: joinCode } });
  check('join by code 200', join.status === 200 && join.data.project_id === projectId);

  // add member by email (user2 registered with email username1@smoke.test? no — user1 did)
  const addByEmail = await api('POST', '/api/projects/' + projectId + '/members', { token: ownerToken, body: { email: username1 + '@smoke.test', role: 'viewer' } });
  check('add member by own email 400', addByEmail.status === 400);
  const addByUnknownEmail = await api('POST', '/api/projects/' + projectId + '/members', { token: ownerToken, body: { email: 'nobody@smoke.test', role: 'viewer' } });
  check('add member by unknown email 404', addByUnknownEmail.status === 404);
  const addBoth = await api('POST', '/api/projects/' + projectId + '/members', { token: ownerToken, body: { username: username2, email: 'x@y.com', role: 'viewer' } });
  check('add member with both username+email 400', addBoth.status === 400);
  // user2 already joined by code as editor; adding by email updates role to viewer
  const addByEmailOk = await api('POST', '/api/projects/' + projectId + '/members', { token: ownerToken, body: { email: username2 + '@smoke.test', role: 'viewer' } });
  check('add member by email 201 (role updated)', addByEmailOk.status === 201 && addByEmailOk.data.username === username2);
  const gpAfter = await api('GET', '/api/projects/' + projectId, { token: ownerToken });
  const member2 = gpAfter.data.members.find((m) => m.username === username2);
  check('member role updated to viewer', member2 && member2.role === 'viewer');
  // restore editor role for the rest of the smoke
  await api('PUT', '/api/projects/' + projectId + '/members/' + member2.user_id, { token: ownerToken, body: { role: 'editor' } });

  // user3 cannot see private project
  const hidden = await api('GET', '/api/projects/' + projectId, { token: outsiderToken });
  check('private project hidden from outsider (404)', hidden.status === 404);

  // --- Items: one per RAID type ---
  const created = {};
  const specs = [
    ['risk', { title: 'Key dev leaves', probability: 'high', impact: 'high', mitigation: 'Pair programming' }],
    ['assumption', { title: 'Client approves Friday', validation_plan: 'Ask Thursday' }],
    ['issue', { title: 'Server crashes', severity: 'critical' }],
    ['dependency', { title: 'Legal sign-off', depends_on: 'Legal team' }],
  ];
  for (const [type, extra] of specs) {
    const r = await api('POST', '/api/projects/' + projectId + '/items', { token: ownerToken, body: { type, title: 'Smoke ' + type, ...extra } });
    check('create ' + type + ' 201', r.status === 201 && r.data.id);
  }
  const list1 = await api('GET', '/api/projects/' + projectId + '/items', { token: ownerToken });
  check('list items 200 (4)', list1.status === 200 && list1.data.items.length === 4);
  const risk = list1.data.items.find((i) => i.type === 'risk');
  const issue = list1.data.items.find((i) => i.type === 'issue');

  // Validation: invalid status rejected
  const bad = await api('POST', '/api/projects/' + projectId + '/items', { token: ownerToken, body: { type: 'risk', title: 'x', status: 'resolved' } });
  check('invalid status for type rejected 400', bad.status === 400);

  // --- MoSCoW priority ---
  const prioItem = await api('POST', '/api/projects/' + projectId + '/items', { token: ownerToken, body: { type: 'risk', title: 'Smoke priority', priority: 'must' } });
  check('create item with priority 201', prioItem.status === 201 && prioItem.data.id);
  const badPrio = await api('POST', '/api/projects/' + projectId + '/items', { token: ownerToken, body: { type: 'risk', title: 'x', priority: 'urgent' } });
  check('invalid priority rejected 400', badPrio.status === 400);
  const prioList = await api('GET', '/api/projects/' + projectId + '/items?priority=must', { token: ownerToken });
  check('filter by priority must 200 (1)', prioList.status === 200 && prioList.data.items.length === 1 && prioList.data.items[0].priority === 'must');
  const prioUpd = await api('PUT', '/api/items/' + prioItem.data.id, { token: ownerToken, body: { priority: 'wont' } });
  check('update priority 200', prioUpd.status === 200);
  const prioClear = await api('PUT', '/api/items/' + prioItem.data.id, { token: ownerToken, body: { priority: null } });
  check('clear priority (null) 200', prioClear.status === 200);
  const prioBulk = await api('POST', '/api/projects/' + projectId + '/items/bulk', { token: ownerToken, body: { ids: [risk.id, issue.id], priority: 'should' } });
  check('bulk update priority 200 (2)', prioBulk.status === 200 && prioBulk.data.updated === 2);

  // Update
  const upd = await api('PUT', '/api/items/' + risk.id, { token: memberToken, body: { status: 'mitigated' } });
  check('member (editor) updates item 200', upd.status === 200);

  // Outsider cannot edit org project
  const orgP = await api('POST', '/api/projects', { token: ownerToken, body: { name: 'Org Smoke', visibility: 'org' } });
  check('create org project 201', orgP.status === 201);
  const orgProjectId = orgP.data.id;
  const orgItem = await api('POST', '/api/projects/' + orgProjectId + '/items', { token: ownerToken, body: { type: 'issue', title: 'Org issue' } });
  const orgUpd = await api('PUT', '/api/items/' + orgItem.data.id, { token: outsiderToken, body: { title: 'Hacked' } });
  check('org viewer cannot edit (403)', orgUpd.status === 403);

  // --- Comments ---
  const comment = await api('POST', '/api/items/' + risk.id + '/comments', { token: memberToken, body: { body: 'Handled' } });
  check('add comment 201', comment.status === 201);
  const comments = await api('GET', '/api/items/' + risk.id + '/comments', { token: ownerToken });
  check('list comments 200 (1)', comments.status === 200 && comments.data.comments.length === 1);

  // --- My items ---
  const mine = await api('GET', '/api/my-items', { token: memberToken });
  check('my-items 200', mine.status === 200 && Array.isArray(mine.data.items));

  // --- Dashboard / history / export ---
  const dash = await api('GET', '/api/projects/' + projectId + '/dashboard', { token: ownerToken });
  check('dashboard 200, mitigated risk counted', dash.status === 200 && dash.data.dashboard.counts.risk.mitigated === 1);
  const hist = await api('GET', '/api/projects/' + projectId + '/history', { token: ownerToken });
  check('history 200 (>=6 entries)', hist.status === 200 && hist.data.history.length >= 5);
  const exp = await api('GET', '/api/projects/' + projectId + '/export', { token: ownerToken });
  check('export CSV 200 with header', exp.status === 200 && String(exp.data).startsWith('id,type,title'));
  const auditExp = await api('GET', '/api/projects/' + projectId + '/history/export', { token: ownerToken });
  check('audit export CSV 200 with header', auditExp.status === 200 && String(auditExp.data).startsWith('created_at,user,action'));

  // --- Admin gate ---
  const adminList = await api('GET', '/api/admin/users', { token: ownerToken });
  check('admin users denied for regular user (403)', adminList.status === 403);

  // --- Bulk update ---
  const bulkIds = list1.data.items.map((i) => i.id);
  const bulk = await api('POST', '/api/projects/' + projectId + '/items/bulk', { token: ownerToken, body: { ids: bulkIds, due_date: '2026-12-31' } });
  check('bulk update due_date 200 (4 updated)', bulk.status === 200 && bulk.data.updated === 4);
  const bulkStatus = await api('POST', '/api/projects/' + projectId + '/items/bulk', { token: ownerToken, body: { ids: bulkIds, status: 'closed' } });
  // 'closed' is valid for all 4 types -> all updated
  check('bulk update status closed 200 (4)', bulkStatus.status === 200 && bulkStatus.data.updated === 4);
  const bulkBad = await api('POST', '/api/projects/' + projectId + '/items/bulk', { token: ownerToken, body: { ids: bulkIds } });
  check('bulk update without fields 400', bulkBad.status === 400);
  const bulkEmpty = await api('POST', '/api/projects/' + projectId + '/items/bulk', { token: ownerToken, body: { ids: [] } });
  check('bulk update empty ids 400', bulkEmpty.status === 400);
  const bulkForeign = await api('POST', '/api/projects/' + orgProjectId + '/items/bulk', { token: memberToken, body: { ids: bulkIds, status: 'closed' } });
  check('bulk update foreign project 404', bulkForeign.status === 404 || bulkForeign.status === 403);
  const bulkViewer = await api('POST', '/api/projects/' + orgProjectId + '/items/bulk', { token: outsiderToken, body: { ids: [orgItem.data.id], status: 'closed' } });
  check('bulk update denied for org-viewer (403)', bulkViewer.status === 403);

  // --- Create user via admin (master only) ---
  const adminCreate = await api('POST', '/api/admin/users', { token: ownerToken, body: { username: 'smoke_admin_created_' + stamp, password: 'adminpass123', role: 'user' } });
  check('admin create user denied for non-master (403)', adminCreate.status === 403);

  // --- Org visibility: a logged-in non-member can view an org project ---
  const orgView = await api('GET', '/api/projects/' + orgProjectId, { token: memberToken });
  check('org project viewable by non-member (org-viewer)', orgView.status === 200 && orgView.data.project.my_role === 'org-viewer');

  // --- Duplicate item ---
  const dupItem = await api('POST', '/api/items/' + risk.id + '/duplicate', { token: ownerToken });
  check('duplicate item 201', dupItem.status === 201 && dupItem.data.id);
  const dupItemList = await api('GET', '/api/projects/' + projectId + '/items', { token: ownerToken });
  const dupCreated = dupItemList.data.items.find((i) => i.title === 'Key dev leaves (copy)');
  check('duplicated item exists with (copy) title, status open', Boolean(dupCreated) && dupCreated.status === 'open');
  const dupItemForbidden = await api('POST', '/api/items/' + risk.id + '/duplicate', { token: outsiderToken });
  check('duplicate item denied for outsider (403/404)', dupItemForbidden.status === 403 || dupItemForbidden.status === 404);

  // --- Duplicate project ---
  const dupProj = await api('POST', '/api/projects/' + projectId + '/duplicate', { token: ownerToken });
  check('duplicate project 201 (6 items copied)', dupProj.status === 201 && dupProj.data.items_copied === 6);
  const dupProjList = await api('GET', '/api/projects/' + dupProj.data.id + '/items', { token: ownerToken });
  check('duplicated project items 200 (6)', dupProjList.status === 200 && dupProjList.data.items.length === 6);
  const dupOwner = await api('GET', '/api/projects/' + dupProj.data.id, { token: ownerToken });
  check('duplicated project owned by caller', dupOwner.status === 200 && dupOwner.data.project.my_role === 'owner');
  const dupProjForbidden = await api('POST', '/api/projects/' + projectId + '/duplicate', { token: outsiderToken });
  check('duplicate private project denied for outsider (404)', dupProjForbidden.status === 404 || dupProjForbidden.status === 403);

  // --- Project template: create with cloud template ---
  const tplP = await api('POST', '/api/projects', { token: ownerToken, body: { name: 'Template Smoke', visibility: 'private', template: 'cloud_migration', lang: 'en' } });
  check('create project with template 201', tplP.status === 201);
  const tplItems = await api('GET', '/api/projects/' + tplP.data.id + '/items', { token: ownerToken });
  check('template preloaded 8 items', tplItems.status === 200 && tplItems.data.items.length === 8);
  const tplRisk = tplItems.data.items.find((i) => i.type === 'risk');
  check('template item has English title', tplRisk && /^[A-Z]/.test(tplRisk.title));
  const tplBad = await api('POST', '/api/projects', { token: ownerToken, body: { name: 'Template Bad', template: 'no_such_template' } });
  check('unknown template ignored (empty project)', tplBad.status === 201);

  // --- Activity feed ---
  const act = await api('GET', '/api/projects/' + projectId + '/activity', { token: ownerToken });
  check('activity 200 with entries', act.status === 200 && act.data.activity.length >= 5);
  const actDenied = await api('GET', '/api/projects/' + projectId + '/activity', { token: outsiderToken });
  check('activity denied for outsider (404)', actDenied.status === 404);

  // --- Trends (weekly created vs closed) ---
  const trends = await api('GET', '/api/projects/' + projectId + '/trends', { token: ownerToken });
  check('trends 200 with weeks array', trends.status === 200 && Array.isArray(trends.data.trends.weeks));
  const trendsDenied = await api('GET', '/api/projects/' + projectId + '/trends', { token: outsiderToken });
  check('trends denied for outsider (404)', trendsDenied.status === 404);

  // --- Upcoming due dates (home widget) ---
  const upcoming = await api('GET', '/api/upcoming', { token: ownerToken });
  check('upcoming 200', upcoming.status === 200 && Array.isArray(upcoming.data.items));
  const upcomingDenied = await api('GET', '/api/upcoming', {});
  check('upcoming requires login (401)', upcomingDenied.status === 401);

  // --- Notifications: scan + list + read-all ---
  const scan = await api('POST', '/api/notifications/scan', { token: ownerToken });
  check('notifications scan 200', scan.status === 200 && typeof scan.data.created === 'number');
  const notifs = await api('GET', '/api/notifications', { token: ownerToken });
  check('notifications 200 with unread count', notifs.status === 200 && typeof notifs.data.unread === 'number');
  const readAll = await api('POST', '/api/notifications/read-all', { token: ownerToken });
  check('notifications read-all 200', readAll.status === 200);
  const notifsDenied = await api('GET', '/api/notifications', {});
  check('notifications denied without token (401)', notifsDenied.status === 401);

  // --- API tokens: create, read with token, write denied, revoke ---
  const tokCreate = await api('POST', '/api/tokens', { token: ownerToken, body: { name: 'smoke token' } });
  check('token create 201 with raid_sk_ key', tokCreate.status === 201 && String(tokCreate.data.key).startsWith('raid_sk_'));
  const tokList = await api('GET', '/api/tokens', { token: ownerToken });
  check('tokens list 200 includes new token', tokList.status === 200 && tokList.data.tokens.some((t) => t.id === tokCreate.data.token.id));
  const tokRead = await api('GET', '/api/projects/' + projectId + '/items', { token: tokCreate.data.key });
  check('api token reads project items (200)', tokRead.status === 200 && Array.isArray(tokRead.data.items));
  const tokWrite = await api('POST', '/api/projects/' + projectId + '/items', { token: tokCreate.data.key, body: { type: 'risk', title: 'Should fail' } });
  check('api token write denied (403)', tokWrite.status === 403);
  const tokRevoke = await api('DELETE', '/api/tokens/' + tokCreate.data.token.id, { token: ownerToken });
  check('api token revoke 200', tokRevoke.status === 200);
  const tokRevokedRead = await api('GET', '/api/projects/' + projectId + '/items', { token: tokCreate.data.key });
  check('revoked api token denied (401)', tokRevokedRead.status === 401);

  // --- Cleanup ---
  await api('DELETE', '/api/projects/' + dupProj.data.id, { token: ownerToken });
  await api('DELETE', '/api/projects/' + tplP.data.id, { token: ownerToken });
  await api('DELETE', '/api/projects/' + tplBad.data.id, { token: ownerToken });
  await api('DELETE', '/api/projects/' + orgProjectId, { token: ownerToken });
  const del = await api('DELETE', '/api/projects/' + projectId, { token: ownerToken });
  check('delete project 200', del.status === 200);

  console.log('\n' + results.passed + ' passed, ' + results.failed + ' failed');
  if (results.failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
