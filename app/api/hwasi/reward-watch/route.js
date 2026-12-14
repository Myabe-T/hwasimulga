export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { getClientIp, grantAdWatchBonus } from '@/lib/redis';
import { encryptPayload } from '@/lib/crypto';

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'hwasimulga-super-secret-key-2024');

async function getUser(req) {
  const cookie = req.cookies.get('hwasi_token');
  if (!cookie?.value) return null;
  try {
    const { payload } = await jwtVerify(cookie.value, SECRET);
    return payload;
  } catch {
    return null;
  }
}

function makeGuestCookieId() {
  return 'g_' + Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// POST /api/hwasi/reward-watch — grant +2 extra free daily videos after watching a sponsor ad (once per 24h)
export async function POST(req) {
  const session = await getUser(req);
  let body = {};
  try {
    const raw = await req.json();
    if (raw && raw.cipher && raw.iv) {
      const { decryptPayload } = await import('@/lib/crypto');
      body = (await decryptPayload(raw.cipher, raw.iv)) || {};
    } else {
      body = raw || {};
    }
  } catch {}

  const ip = getClientIp(req);
  const existingGid = req.cookies.get('hwasi_gid')?.value || null;
  const guestCookieId = session ? null : (existingGid || makeGuestCookieId());
  const fingerprint = body.fingerprint || req.headers.get('x-dh-fp') || null;

  const result = await grantAdWatchBonus({
    session,
    ip,
    guestCookieId,
    fingerprint,
  });

  const res = NextResponse.json(await encryptPayload(result), {
    headers: { 'Cache-Control': 'no-store' },
  });
  if (!existingGid && guestCookieId) {
    const isHttps = req.url?.startsWith('https://') || req.headers.get('x-forwarded-proto') === 'https';
    res.cookies.set('hwasi_gid', guestCookieId, {
      httpOnly: true,
      secure: Boolean(isHttps),
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
      path: '/',
    });
  }
  return res;
}
