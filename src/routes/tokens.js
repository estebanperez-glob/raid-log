// API token management: create (key shown once), list, revoke.
// Tokens let external tools (Jira polling script, CI/CD) read the RAID data
// their owner can read, without sharing a password or session.
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { ah, requireUser, sha256 } = require('../helpers');

module.exports.register = (app) => {
  // Create a token. Returns the raw key ONCE — it is never retrievable again.
  app.post('/api/tokens', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    if (user.viaApiToken) return res.status(403).json({ error: 'API tokens cannot manage tokens' });

    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 60) return res.status(400).json({ error: 'Name required (max 60 chars)' });
    const readOnly = req.body.read_only === false ? 0 : 1;
    const expiresInDays = req.body.expires_in_days == null ? null : Number(req.body.expires_in_days);
    if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
      return res.status(400).json({ error: 'expires_in_days must be an integer between 1 and 365' });
    }
    // Expiry date string (same TEXT format as the rest of the schema).
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * 86400000).toISOString().slice(0, 10)
      : null;

    const raw = 'raid_sk_' + crypto.randomBytes(24).toString('hex');
    const prefix = raw.slice(0, 16);
    const created = await db.get(
      `INSERT INTO api_tokens (user_id, name, token_hash, prefix, read_only, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
      [user.id, name.slice(0, 60), sha256(raw), prefix, readOnly, expiresAt]);

    res.status(201).json({
      token: {
        id: created.id,
        name,
        prefix,
        read_only: Boolean(readOnly),
        expires_at: expiresAt,
        created_at: created.created_at,
      },
      key: raw, // shown once
    });
  }));

  // List the caller's tokens (never includes the raw key).
  app.get('/api/tokens', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT id, name, prefix, read_only, revoked, expires_at, last_used_at, created_at
         FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
      [user.id]);
    res.json({ tokens: rows });
  }));

  // Revoke a token.
  app.delete('/api/tokens/:id', ah(async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const tokenId = Number(req.params.id);
    if (!Number.isInteger(tokenId) || tokenId <= 0) return res.status(400).json({ error: 'Invalid token id' });
    const result = await db.run(
      'UPDATE api_tokens SET revoked = 1 WHERE id = $1 AND user_id = $2 AND revoked = 0',
      [tokenId, user.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Token not found' });
    res.json({ ok: true });
  }));
};
