export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { redis, getWatchLimitConfig } from '@/lib/redis';
import { decryptPayload, encryptPayload } from '@/lib/crypto';

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'hwasimulga-super-secret-key-2024');

async function getUser(req) {
  const cookie = req.cookies.get('hwasi_token');
  if (!cookie?.value) return null;
  try { const { payload } = await jwtVerify(cookie.value, SECRET); return payload; } catch { return null; }
}

// GET — public: return current watch limit config (guestLimit + user limit + message)
export async function GET() {
  try {
    const cfg = await getWatchLimitConfig();
    return NextResponse.json({
      ok: true,
      limit: cfg.userLimit,
      guestLimit: cfg.guestLimit,
      msg: cfg.limitMsg,
    });
  } catch {
    return NextResponse.json({ ok: true, limit: 5, guestLimit: 2, msg: '' });
  }
}

// PUT — admin only: set free user limit, guest limit + optional message
export async function PUT(req) {
  const user = await getUser(req);
  if (!user) return NextResponse.json(await encryptPayload({ error: 'Unauthorized' }), { status: 401 });
  if (user.role !== 'admin') return NextResponse.json(await encryptPayload({ error: 'Forbidden' }), { status: 403 });
  try {
    const raw = await req.json();
    const body = (raw && raw.cipher && raw.iv) ? ((await decryptPayload(raw.cipher, raw.iv)) || {}) : raw;
    const { limit, guestLimit, msg } = body;

    const validLimit = Math.max(1, Math.min(999, Number(limit) || 5));
    const validGuestLimit = Math.max(1, Math.min(999, Number(guestLimit) || 2));

    await Promise.all([
      redis.set('hwasi:watch_limit', String(validLimit)),
      redis.set('hwasi:guest_watch_limit', String(validGuestLimit)),
      msg && msg.trim()
        ? redis.set('hwasi:watch_limit_msg', msg.trim())
        : redis.del('hwasi:watch_limit_msg'),
    ]);

    return NextResponse.json({ ok: true, limit: validLimit, guestLimit: validGuestLimit, msg: msg?.trim() || '' });
  } catch (e) {
    return NextResponse.json({ error: e.message || 'Server error' }, { status: 500 });
  }
}
