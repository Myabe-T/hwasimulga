export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { ensureUserReferralCode, getWatchLimitConfig, getEffectiveUserLimit, getSettings } from '@/lib/redis';

export async function GET(req) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userId = String(session.sub || session.username);
  const [meta, cfg, settings] = await Promise.all([
    ensureUserReferralCode(userId, session.username || ''),
    getWatchLimitConfig(),
    getSettings().catch(() => null),
  ]);
  const referralsEnabled = settings?.referralsEnabled === true;
  const eff = await getEffectiveUserLimit(userId, cfg.userLimit);
  const qualifiedCount = Array.isArray(meta.qualifiedIds) ? meta.qualifiedIds.length : 0;
  const origin = new URL(req.url).origin;

  return NextResponse.json({
    ok: true,
    referralsEnabled,
    code: meta.code,
    referralUrl: referralsEnabled ? `${origin}/register?ref=${meta.code}` : '',
    totalReferred: Array.isArray(meta.referredIds) ? meta.referredIds.length : 0,
    qualifiedCount,
    target: 2,
    bonusUnlocked: eff.referralBonus,
    effectiveLimit: eff.limit,
    baseLimit: cfg.userLimit,
  });
}
