import { getRequestContext } from '@cloudflare/next-on-pages';

function getD1Env() {
  try {
    const ctx = getRequestContext();
    if (ctx?.env) return ctx.env;
  } catch {}
  return process.env;
}

function getBinding() {
  const env = getD1Env();
  if (env?.DB && typeof env.DB.prepare === 'function') {
    return { mode: 'binding', db: env.DB };
  }
  const accountId = env?.CF_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
  const dbId = env?.CF_D1_DATABASE_ID || process.env.CF_D1_DATABASE_ID;
  const apiToken = env?.CF_API_TOKEN || process.env.CF_API_TOKEN;
  if (accountId && dbId && apiToken) {
    return { mode: 'rest', accountId, dbId, apiToken };
  }
  return null;
}

export function isD1Configured() {
  return Boolean(getBinding());
}

let tableEnsured = false;

async function d1Query(sql, params = []) {
  const conn = getBinding();
  if (!conn) return null;

  if (conn.mode === 'binding') {
    const stmt = params.length ? conn.db.prepare(sql).bind(...params) : conn.db.prepare(sql);
    const res = await stmt.all();
    return res?.results || [];
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${conn.accountId}/d1/database/${conn.dbId}/query`;
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
  });
  if (!r.ok) {
    throw new Error(`D1 REST error ${r.status}`);
  }
  const data = await r.json();
  return data?.result?.[0]?.results || [];
}

async function ensurePreviewTable() {
  if (tableEnsured || !getBinding()) return;
  await d1Query(`
    CREATE TABLE IF NOT EXISTS video_previews (
      id INTEGER PRIMARY KEY,
      cols INTEGER NOT NULL DEFAULT 4,
      rows INTEGER NOT NULL DEFAULT 4,
      frames INTEGER NOT NULL DEFAULT 16,
      sprite_b64 TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  tableEnsured = true;
}

export async function getPreviewSprite(id) {
  const numId = Number(id);
  if (!numId || isNaN(numId) || !getBinding()) return null;
  await ensurePreviewTable();
  const rows = await d1Query(
    'SELECT id, cols, rows, frames, sprite_b64, updated_at FROM video_previews WHERE id = ? LIMIT 1',
    [numId]
  );
  if (!rows || rows.length === 0) return null;
  const row = rows[0];
  return {
    id: Number(row.id),
    cols: Number(row.cols) || 4,
    rows: Number(row.rows) || 4,
    frames: Number(row.frames) || 16,
    dataUrl: String(row.sprite_b64 || ''),
    updatedAt: Number(row.updated_at) || 0,
  };
}

export async function savePreviewSprite(id, { cols = 4, rows = 4, frames = 16, spriteB64 }) {
  const numId = Number(id);
  if (!numId || isNaN(numId) || !spriteB64 || !getBinding()) return false;
  await ensurePreviewTable();
  await d1Query(
    `INSERT INTO video_previews (id, cols, rows, frames, sprite_b64, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       cols = excluded.cols,
       rows = excluded.rows,
       frames = excluded.frames,
       sprite_b64 = excluded.sprite_b64,
       updated_at = excluded.updated_at`,
    [numId, cols, rows, frames, String(spriteB64), Date.now()]
  );
  return true;
}

export async function listPreviewSpriteIds() {
  if (!getBinding()) return { configured: false, ids: [], hdIds: [] };
  await ensurePreviewTable();
  const rows = await d1Query('SELECT id, cols FROM video_previews ORDER BY id DESC');
  const ids = [];
  const hdIds = [];
  for (const r of rows || []) {
    const id = Number(r.id);
    if (!id) continue;
    ids.push(id);
    if (Number(r.cols) >= 5) hdIds.push(id);
  }
  return {
    configured: true,
    ids,
    hdIds,
  };
}
