export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth, getSession } from '@/lib/auth';
import { getSettings, redis, KEYS, invalidateSettingsCache } from '@/lib/redis';
import { encryptPayload } from '@/lib/crypto';

export async function GET() {
  await getSession().catch(() => null);
  let settings = await getSettings();
  while (typeof settings === 'string') {
    try { settings = JSON.parse(settings); } catch { break; }
  }
  if (settings && typeof settings === 'object') {
    delete settings.cipher;
    delete settings.iv;
  }
  const rawDeleted = await redis.smembers('hwasi:deleted:index').catch(() => []);
  const deletedIds = Array.from(rawDeleted || []).map(Number).filter(n => !isNaN(n));
  const autoPremiumPercent = settings?.autoPremiumPercent !== undefined && !isNaN(Number(settings.autoPremiumPercent))
    ? Number(settings.autoPremiumPercent)
    : 60;
  const payload = await encryptPayload({
    ...settings,
    start: Number(settings?.start) || 1,
    end: Number(settings?.end) || 1177,
    extraRanges: Array.isArray(settings?.extraRanges) ? settings.extraRanges : [],
    autoPremiumPercent,
    autoPremiumSeed: settings?.autoPremiumSeed || 'fapzora-vip-60',
    guestWatchLimit: Number(settings?.guestWatchLimit) || 2,
    referralsEnabled: settings?.referralsEnabled === true,
    deletedIds
  });
  return NextResponse.json({
    ...payload,
    allowAnyEmailDomain: Boolean(settings?.allowAnyEmailDomain),
    referralsEnabled: settings?.referralsEnabled === true,
  }, {
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
  });
}

export async function PUT(req) {
  const { error, status } = await requireAuth(['admin','advisor']);
  if (error) return NextResponse.json(await encryptPayload({ error }), { status });

  // Support both AES-encrypted body (from secureFetch) and plain JSON body
  let body = {};
  try {
    const raw = await req.json();
    if (raw && raw.cipher && raw.iv) {
      // Encrypted body from secureFetch — decrypt it
      const { decryptPayload } = await import('@/lib/crypto');
      body = await decryptPayload(raw.cipher, raw.iv) || {};
    } else {
      body = raw || {};
    }
  } catch { body = {}; }

  let cur = await getSettings();
  while (typeof cur === 'string') {
    try { cur = JSON.parse(cur); } catch { break; }
  }
  const rawAutoPct = body.autoPremiumPercent !== undefined ? body.autoPremiumPercent : cur?.autoPremiumPercent;
  const autoPremiumPercent = rawAutoPct !== undefined && !isNaN(Number(rawAutoPct))
    ? Math.max(0, Math.min(90, Number(rawAutoPct)))
    : 60;

  const updated = {
    ...cur,
    ...body,
    start: Number(body.start !== undefined ? body.start : cur.start) || 1,
    end: Number(body.end !== undefined ? body.end : cur.end) || 1177,
    extraRanges: Array.isArray(body.extraRanges !== undefined ? body.extraRanges : cur.extraRanges)
      ? (body.extraRanges !== undefined ? body.extraRanges : cur.extraRanges)
      : [],
    autoPremiumPercent,
    autoPremiumSeed: body.autoPremiumSeed || cur?.autoPremiumSeed || 'fapzora-vip-60',
    referralsEnabled: body.referralsEnabled !== undefined ? Boolean(body.referralsEnabled) : (cur?.referralsEnabled === true),
  };
  delete updated.cipher;
  delete updated.iv;
  await redis.set(KEYS.SETTINGS, JSON.stringify(updated));
  invalidateSettingsCache();
  return NextResponse.json(await encryptPayload(updated));
}
