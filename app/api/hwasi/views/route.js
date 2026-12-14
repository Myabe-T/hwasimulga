export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import {
  getPremium,
  getSettings,
  getVideoCdn,
  getCurated,
  isVideoDeleted,
  recordVideoView,
  recordDailyVisitor,
  getClientIp,
  consumeWatchLimit,
  getWatchWindowStatus,
} from '@/lib/redis';
import { isVideoPremiumLocked } from '@/lib/premiumLock';
import { signVideoId } from '@/lib/sign';
import { encryptPayload } from '@/lib/crypto';

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'hwasimulga-super-secret-key-2024');

async function getUser(req) {
  const cookie = req.cookies.get('hwasi_token');
  if (!cookie?.value) return null;
  try { const { payload } = await jwtVerify(cookie.value, SECRET); return payload; } catch { return null; }
}

function makeGuestCookieId() {
  return 'g_' + Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function attachPlayCookies(res, req, existingGid, guestCookieId, setVgate = false) {
  const isHttps = req.url?.startsWith('https://') || req.headers.get('x-forwarded-proto') === 'https';
  if (!existingGid && guestCookieId) {
    res.cookies.set('hwasi_gid', guestCookieId, {
      httpOnly: true,
      secure: Boolean(isHttps),
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
      path: '/',
    });
  }
  if (setVgate) {
    res.cookies.set('fz_vgate', '1', {
      httpOnly: true,
      secure: Boolean(isHttps),
      sameSite: 'lax',
      maxAge: 900,
      path: '/api/v',
    });
  }
  return res;
}

export async function POST(req) {
  const session = await getUser(req);

  // Support both encrypted (from secureFetch) and plain body
  let body = {};
  try {
    const raw = await req.json();
    if (raw && raw.cipher && raw.iv) {
      const { decryptPayload } = await import('@/lib/crypto');
      body = await decryptPayload(raw.cipher, raw.iv) || {};
    } else {
      body = raw || {};
    }
  } catch { body = {}; }

  const videoId = body.videoId;
  if (!videoId || isNaN(Number(videoId))) {
    return NextResponse.json(await encryptPayload({ error: 'Invalid videoId' }), { status: 400 });
  }

  // Block deleted videos
  if (await isVideoDeleted(videoId).catch(() => false)) {
    return NextResponse.json(await encryptPayload({
      allowed: false,
      code: 'VIDEO_DELETED',
      error: 'This video is no longer available.',
    }), { status: 404 });
  }

  const ip = getClientIp(req);
  const ua = req.headers.get('user-agent') || '';
  const existingGid = req.cookies.get('hwasi_gid')?.value || null;
  const guestCookieId = session ? null : (existingGid || makeGuestCookieId());
  const fingerprint = body.fingerprint || req.headers.get('x-dh-fp') || null;

  const [curatedData, settingsData] = await Promise.all([
    getCurated().catch(() => ({})),
    getSettings().catch(() => ({})),
  ]);
  const isPremiumVideo = isVideoPremiumLocked(videoId, settingsData, curatedData);

  // 1. Admin + Advisor always allowed
  if (session && ['admin', 'advisor'].includes(session.role)) {
    const cdnInfo = await getVideoCdn(videoId);
    const token = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
    const res = NextResponse.json(await encryptPayload({ allowed: true, isPremium: true, token }));
    return attachPlayCookies(res, req, 'skip', null, true);
  }

  // 2. Active Premium Subscriber — unlimited access
  if (session) {
    const sub = await getPremium(session.sub);
    if (sub) {
      const cdnInfo = await getVideoCdn(videoId);
      const token = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
      recordVideoView(videoId).catch(() => {});
      recordDailyVisitor(ip, ua).catch(() => {});
      const res = NextResponse.json(await encryptPayload({
        allowed: true,
        isPremium: true,
        plan: sub.plan,
        expiresAt: sub.expiresAt,
        token,
      }));
      return attachPlayCookies(res, req, 'skip', null, true);
    }
  }

  // 3. Premium / 60% Auto-VIP Video Lock: guests & free members are blocked before consuming free quota
  if (isPremiumVideo) {
    const res = NextResponse.json(await encryptPayload({
      allowed: false,
      code: 'PREMIUM_ONLY',
      isPremiumOnly: true,
      isGuest: !session,
      msg: '💎 Exclusive VIP Video. Upgrade to Premium to unlock instantly!',
    }));
    return attachPlayCookies(res, req, existingGid, guestCookieId, false);
  }

  // 4. Server-side Limit Check:
  //    - Guest: CGNAT-safe 2-of-3 layered matching (IP + Cookie + Light Fingerprint), 2/24h rolling
  //    - Free Logged-In User: User ID based (VPN-proof & CGNAT-safe), 5/24h (or 10/24h with 2 qualified referrals!)
  const limitResult = await consumeWatchLimit({
    session,
    ip,
    videoId,
    guestCookieId,
    fingerprint,
  });

  if (!limitResult.allowed) {
    const res = NextResponse.json(await encryptPayload({
      ...limitResult,
      isPremium: false,
    }));
    return attachPlayCookies(res, req, existingGid, guestCookieId, false);
  }

  // Short-lived signed URL token ONLY issued AFTER limit check succeeds
  const cdnInfo = await getVideoCdn(videoId);
  const token = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
  if (!limitResult.alreadyWatched) {
    recordVideoView(videoId).catch(() => {});
  }
  recordDailyVisitor(ip, ua).catch(() => {});

  const res = NextResponse.json(await encryptPayload({
    ...limitResult,
    allowed: true,
    isGuest: !session,
    isPremium: false,
    token,
  }), { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } });
  return attachPlayCookies(res, req, existingGid, guestCookieId, true);
}

export async function GET(req) {
  const session = await getUser(req);
  const ip = getClientIp(req);

  if (session && ['admin', 'advisor'].includes(session.role)) {
    return NextResponse.json(await encryptPayload({ allowed: true, isPremium: true, limit: 9999 }));
  }

  if (session) {
    const sub = await getPremium(session.sub);
    if (sub) {
      return NextResponse.json(await encryptPayload({
        allowed: true,
        isPremium: true,
        plan: sub.plan,
        expiresAt: sub.expiresAt,
        limit: 9999,
      }));
    }
  }

  const existingGid = req.cookies.get('hwasi_gid')?.value || null;
  const guestCookieId = session ? null : (existingGid || makeGuestCookieId());
  const url = new URL(req.url);
  const fingerprint = req.headers.get('x-dh-fp') || url.searchParams.get('fp') || null;

  const windowStatus = await getWatchWindowStatus({
    session,
    ip,
    guestCookieId,
    fingerprint,
  });

  const res = NextResponse.json(await encryptPayload({
    allowed: windowStatus.remaining > 0,
    isPremium: false,
    ...windowStatus,
  }), { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } });
  return attachPlayCookies(res, req, existingGid, guestCookieId, false);
}
