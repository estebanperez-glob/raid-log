// SSO (OIDC Authorization Code flow) — dormant unless SSO_ENABLED=true.
// No new dependencies: discovery, token exchange and JWKS validation use fetch + crypto.
const crypto = require('crypto');
const db = require('../db');
const { ah } = require('../helpers');

const SSO_ENABLED = process.env.SSO_ENABLED === 'true';
const SSO_ISSUER = process.env.SSO_ISSUER || '';
const SSO_CLIENT_ID = process.env.SSO_CLIENT_ID || '';
const SSO_CLIENT_SECRET = process.env.SSO_CLIENT_SECRET || '';
const SSO_REDIRECT_URI = process.env.SSO_REDIRECT_URI || '';
const SSO_ALLOWED_DOMAIN = process.env.SSO_ALLOWED_DOMAIN || 'globant.com';

// --- Discovery document cache (1h) ---
let discoveryCache = null; // { data, fetchedAt }
async function getDiscovery() {
  if (discoveryCache && Date.now() - discoveryCache.fetchedAt < 3600 * 1000) return discoveryCache.data;
  const res = await fetch(SSO_ISSUER + '/.well-known/openid-configuration');
  if (!res.ok) throw new Error('SSO discovery failed');
  const data = await res.json();
  discoveryCache = { data, fetchedAt: Date.now() };
  return data;
}

// --- JWKS cache (1h) ---
let jwksCache = null; // { data, fetchedAt }
async function getJwks(jwksUri) {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < 3600 * 1000) return jwksCache.data;
  const res = await fetch(jwksUri);
  if (!res.ok) throw new Error('SSO JWKS fetch failed');
  const data = await res.json();
  jwksCache = { data, fetchedAt: Date.now() };
  return data;
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

// Validates the ID token: signature (RS256 via JWKS), iss, aud, nonce, exp.
async function validateIdToken(idToken, expectedNonce) {
  const [h64, p64, sig] = idToken.split('.');
  const header = b64urlJson(h64);
  const payload = b64urlJson(p64);
  const discovery = await getDiscovery();
  const jwks = await getJwks(discovery.jwks_uri);
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown signing key');
  const keyObject = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify('rsa-sha256', Buffer.from(`${h64}.${p64}`), keyObject, Buffer.from(sig, 'base64url'));
  if (!ok) throw new Error('invalid signature');
  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== SSO_ISSUER) throw new Error('invalid issuer');
  if (payload.aud !== SSO_CLIENT_ID) throw new Error('invalid audience');
  if (payload.nonce !== expectedNonce) throw new Error('invalid nonce');
  if (payload.exp < now) throw new Error('token expired');
  return payload;
}

function register(app) {
  if (!SSO_ENABLED) return; // SSO off: no routes, app unchanged

  // Step 1: redirect to IDP authorize endpoint with state + nonce (CSRF protection)
  app.get('/api/auth/sso/login', ah(async (req, res) => {
    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    await db.run('INSERT INTO sso_states (state, nonce) VALUES ($1, $2)', [state, nonce]);
    // Housekeeping: drop states older than 10 minutes
    await db.run(
      `DELETE FROM sso_states WHERE created_at < to_char(now() AT TIME ZONE 'UTC' - interval '10 minutes', 'YYYY-MM-DD HH24:MI:SS')`);
    const discovery = await getDiscovery();
    const params = new URLSearchParams({
      response_type: 'authorization_code',
      client_id: SSO_CLIENT_ID,
      scope: 'openid email profile',
      redirect_uri: SSO_REDIRECT_URI,
      state,
      nonce,
    });
    res.redirect(`${discovery.authorization_endpoint}?${params.toString()}`);
  }));

  // Step 2: callback — validate state, exchange code, validate ID token,
  // auto-provision user, create session, redirect with token in fragment.
  app.get('/api/auth/sso/callback', ah(async (req, res) => {
    const { code, state } = req.query;
    if (!code || !state) return res.status(400).send('Missing code or state');
    const stateRow = await db.get('SELECT nonce, created_at FROM sso_states WHERE state = $1', [state]);
    if (!stateRow) return res.status(400).send('Invalid state');
    await db.run('DELETE FROM sso_states WHERE state = $1', [state]); // single-use
    if (Date.now() - Date.parse(stateRow.created_at + 'Z') > 10 * 60 * 1000) {
      return res.status(400).send('Expired state');
    }
    const discovery = await getDiscovery();
    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: SSO_REDIRECT_URI,
        client_id: SSO_CLIENT_ID,
        client_secret: SSO_CLIENT_SECRET,
      }),
    });
    if (!tokenRes.ok) return res.status(401).send('SSO token exchange failed');
    const tokens = await tokenRes.json();
    const claims = await validateIdToken(tokens.id_token, stateRow.nonce);
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || !email.endsWith('@' + SSO_ALLOWED_DOMAIN)) {
      return res.status(403).send('Only ' + SSO_ALLOWED_DOMAIN + ' accounts are allowed');
    }
    // Auto-provision user (username = email, unusable password hash — SSO-only)
    let user = await db.get('SELECT id FROM users WHERE username = $1', [email]);
    let userId;
    if (!user) {
      const info = await db.run(
        'INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id',
        [email, 'sso:' + crypto.randomBytes(32).toString('hex')]);
      userId = Number(info.lastInsertRowid);
    } else {
      userId = user.id;
    }
    const sessionToken = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [sessionToken, userId]);
    // Token in fragment (#) — never in query string (not sent to servers/logs)
    res.redirect('/app.html#sso=1&token=' + sessionToken);
  }));
}

module.exports = { register };
