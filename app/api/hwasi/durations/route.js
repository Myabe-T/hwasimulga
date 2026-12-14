export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { redis } from '@/lib/redis';

const DURATIONS_KEY = 'hwasi:durations';
let cachedDurations = null;
let cachedExp = 0;

function parseHashResult(raw) {
  const map = {};
  if (!raw) return map;
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length - 1; i += 2) {
      const val = Number(raw[i + 1]);
      if (val > 0 && isFinite(val)) map[String(raw[i])] = Math.round(val);
    }
  } else if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const val = Number(v);
      if (val > 0 && isFinite(val)) map[String(k)] = Math.round(val);
    }
  }
  return map;
}

// GET /api/hwasi/durations — returns cached map of { videoId: seconds }
export async function GET() {
  try {
    const now = Date.now();
    if (cachedDurations && now < cachedExp) {
      return NextResponse.json({ durations: cachedDurations }, {
        headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' },
      });
    }
    const raw = await redis.hgetall(DURATIONS_KEY).catch(() => null);
    const map = parseHashResult(raw);
    cachedDurations = map;
    cachedExp = now + 30000;
    return NextResponse.json({ durations: map }, {
      headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' },
    });
  } catch {
    return NextResponse.json({ durations: {} });
  }
}

// POST /api/hwasi/durations — passively store discovered MP4 duration (3s..36000s) from loadedmetadata
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = String(body.id || '').trim();
    const duration = Math.round(Number(body.duration) || 0);
    if (!id || !/^\d+$/.test(id) || duration < 3 || duration > 36000) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    const existing = await redis.hget(DURATIONS_KEY, id).catch(() => null);
    if (existing && Math.abs(Number(existing) - duration) <= 2) {
      return NextResponse.json({ ok: true, id, duration: Number(existing), cached: true });
    }
    await redis.hset(DURATIONS_KEY, { [id]: String(duration) });
    if (cachedDurations) cachedDurations[id] = duration;
    return NextResponse.json({ ok: true, id, duration });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
