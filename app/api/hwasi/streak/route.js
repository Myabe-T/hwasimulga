export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getUserStreakStatus, recordDailyLoginStreak } from '@/lib/redis';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = String(session.sub || session.username);
  const status = await getUserStreakStatus(userId);
  return NextResponse.json({ ok: true, ...status });
}

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = String(session.sub || session.username);
  const result = await recordDailyLoginStreak(userId);
  return NextResponse.json({ ok: true, ...result });
}
