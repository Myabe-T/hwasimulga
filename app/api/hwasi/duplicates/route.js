export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { redis, KEYS, getVideoTitles, getCurated } from '@/lib/redis';

async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// GET /api/hwasi/duplicates — returns active (non-deleted) thumbnail IDs + metadata index
export async function GET() {
  const { error, status } = await requireAuth(['admin', 'advisor']);
  if (error) return NextResponse.json({ error }, { status });

  const [thumbKeys, rawDeleted, titles, curated] = await Promise.all([
    redis.hkeys(KEYS.THUMBS).catch(() => []),
    redis.smembers('hwasi:deleted:index').catch(() => []),
    getVideoTitles().catch(() => ({})),
    getCurated().catch(() => ({})),
  ]);

  const deletedSet = new Set((rawDeleted || []).map(String));
  const activeIds = (thumbKeys || [])
    .map(String)
    .filter((id) => /^\d+$/.test(id) && !deletedSet.has(id))
    .map(Number)
    .sort((a, b) => a - b);

  return NextResponse.json({
    ok: true,
    activeIds,
    totalThumbs: activeIds.length,
    titles,
    curated,
  });
}

// POST /api/hwasi/duplicates — batch fetch thumbnails + exact SHA-256 hashes (max 60 IDs/batch)
export async function POST(req) {
  const { error, status } = await requireAuth(['admin', 'advisor']);
  if (error) return NextResponse.json({ error }, { status });

  let body = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.map((x) => String(x)).filter((s) => /^\d+$/.test(s)).slice(0, 60)
    : [];

  if (ids.length === 0) {
    return NextResponse.json({ ok: true, items: [] });
  }

  const values = await redis.hmget(KEYS.THUMBS, ...ids).catch(() => []);
  const items = await Promise.all(
    ids.map(async (id, idx) => {
      const raw = values?.[idx];
      if (!raw || typeof raw !== 'string') return null;
      const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
      if (!b64 || b64.length < 100) return null;
      const exactHash = await sha256Hex(b64);
      const dataUrl = raw.startsWith('data:') ? raw : `data:image/jpeg;base64,${b64}`;
      return {
        id: Number(id),
        exactHash,
        size: b64.length,
        dataUrl,
      };
    })
  );

  return NextResponse.json({
    ok: true,
    items: items.filter(Boolean),
  });
}
