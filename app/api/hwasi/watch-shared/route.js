export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { encryptPayload } from '@/lib/crypto';
import {
  getPremium,
  getSettings,
  redis,
  getVideoCdn,
  getCurated,
  isVideoDeleted,
  getClientIp,
  consumeWatchLimit,
  recordVideoView,
  recordDailyVisitor,
} from '@/lib/redis';
import { isVideoPremiumLocked } from '@/lib/premiumLock';
import { signVideoId } from '@/lib/sign';

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'hwasimulga-super-secret-key-2024');

async function getUser(req) {
  const cookie = req.cookies.get('hwasi_token');
  if (!cookie?.value) return null;
  try { const { payload } = await jwtVerify(cookie.value, SECRET); return payload; } catch { return null; }
}

// POST /api/hwasi/watch-shared
export async function POST(req) {
  const session = await getUser(req);
  const ip = getClientIp(req);
  const ua = req.headers.get('user-agent') || '';

  let body;
  try {
    const raw = await req.json();
    if (raw && raw.cipher && raw.iv) {
      const { decryptPayload } = await import('@/lib/crypto');
      body = (await decryptPayload(raw.cipher, raw.iv)) || {};
    } else {
      body = raw;
    }
  } catch {
    return NextResponse.json(await encryptPayload({ error: 'Invalid request' }), { status: 400 });
  }

  const { shareToken, fingerprint } = body || {};
  if (!shareToken) return NextResponse.json(await encryptPayload({ error: 'Missing shareToken' }), { status: 400 });

  let stored = await redis.hget('hwasi:shares', shareToken);
  if (!stored) stored = await redis.get(`share:${shareToken}`).catch(() => null);
  if (!stored) {
    return NextResponse.json(await encryptPayload({ error: 'Invalid or expired share link' }), { status: 400 });
  }

  let videoId;
  try {
    const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored;
    if (parsed.expiresAt && parsed.expiresAt < Date.now()) {
      await redis.hdel('hwasi:shares', shareToken).catch(() => {});
      return NextResponse.json(await encryptPayload({ error: 'Share link has expired' }), { status: 400 });
    }
    videoId = parsed.id;
  } catch {
    return NextResponse.json(await encryptPayload({ error: 'Corrupted share data' }), { status: 400 });
  }

  if (!videoId || (await isVideoDeleted(videoId).catch(() => false))) {
    return NextResponse.json(await encryptPayload({ error: 'This shared video is unavailable' }), { status: 404 });
  }

  const cdnInfo = await getVideoCdn(videoId);

  if (session && ['admin', 'advisor'].includes(session.role)) {
    const streamToken = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
    return NextResponse.json(await encryptPayload({ allowed: true, token: streamToken, isPremium: true }));
  }

  const [curatedData, settingsData] = await Promise.all([
    getCurated().catch(() => ({})),
    getSettings().catch(() => ({})),
  ]);
  const isVipVideo = isVideoPremiumLocked(videoId, settingsData, curatedData);

  const sub = session ? await getPremium(session.sub) : null;

  if (sub) {
    const streamToken = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
    recordVideoView(videoId).catch(() => {});
    recordDailyVisitor(ip, ua).catch(() => {});
    return NextResponse.json(await encryptPayload({ allowed: true, token: streamToken, isPremium: true, plan: sub.plan }));
  }

  if (isVipVideo) {
    return NextResponse.json(await encryptPayload({
      allowed: false,
      code: 'PREMIUM_ONLY',
      msg: '💎 This VIP video is exclusive to Premium members. Upgrade to watch!',
    }), { status: 403 });
  }

  const guestCookieId = session ? null : (req.cookies.get('hwasi_gid')?.value || null);
  const limitResult = await consumeWatchLimit({
    session,
    ip,
    videoId,
    guestCookieId,
    fingerprint: fingerprint || req.headers.get('x-dh-fp') || null,
  });
  if (!limitResult.allowed) {
    return NextResponse.json(await encryptPayload({
      ...limitResult,
      isPremium: false,
    }));
  }

  if (!limitResult.alreadyWatched) {
    recordVideoView(videoId).catch(() => {});
  }
  recordDailyVisitor(ip, ua).catch(() => {});
  const streamToken = await signVideoId(videoId, cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
  return NextResponse.json(await encryptPayload({
    ...limitResult,
    allowed: true,
    token: streamToken,
    isPremium: false,
  }));
}
