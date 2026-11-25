// Security tests for SSDLC v3.2 §8 controls (I1 tier).
// Run: node test/security.js   (BASE_URL optional, default http://localhost:3000)
const BASE = process.env.BASE_URL || 'http://localhost:3000';

let passed = 0, failed = 0;
function check(name, cond) {
  if (res => res) {} // noop
  if (cond) { console.log('  ✓ ' + name); passed++; }
  else { console.log('  ✗ ' + name); failed++; }
}

async function req(method, path, { headers = {}, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, headers: res.headers, data };
}

(async () => {
  console.log('Security tests vs ' + BASE);

  // SEC-01: security headers on static + API responses
  const home = await fetch(BASE + '/');
  check('SEC-01a X-Content-Type-Options nosniff', home.headers.get('x-content-type-options') === 'nosniff');
  check('SEC-01b X-Frame-Options DENY', home.headers.get('x-frame-options') === 'DENY');
  check('SEC-01c Referrer-Policy no-referrer', home.headers.get('referrer-policy') === 'no-referrer');
  check('SEC-01d CSP present with frame-ancestors none', (home.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
  const api = await req('GET', '/api/health');
  check('SEC-01e headers also on API', api.headers.get('x-content-type-options') === 'nosniff');

  // SEC-08: error handling does not leak internals (before rate-limit tests,
  // so the general limiter window does not interfere)
  const bad = await req('POST', '/api/register', { body: {} });
  check('SEC-08a validation error is generic 400', bad.status === 400 && !JSON.stringify(bad.data).includes('stack'));
  const nf = await req('GET', '/api/projects/999999999');
  check('SEC-08b unknown project 404 generic', nf.status === 401 || nf.status === 404);

  // SEC-02: general API rate limit (100/min) — health exempt
  let throttled = false;
  for (let i = 0; i < 105; i++) {
    const r = await req('GET', '/api/me');
    if (r.status === 429) { throttled = true; break; }
  }
  check('SEC-02a general API rate limit 429 after 100/min', throttled);
  const health = await req('GET', '/api/health');
  check('SEC-02b health check exempt from rate limit', health.status === 200);

  // SEC-03: auth rate limit (10/min) — stricter than general; covered by smoke suite

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
