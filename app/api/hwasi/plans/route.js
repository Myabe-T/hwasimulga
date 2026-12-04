export const runtime = 'edge';
import { NextResponse } from 'next/server';
import { getPlans, savePlans } from '@/lib/redis';
import { requireAuth } from '@/lib/auth';

export async function GET() {
  const plans = await getPlans();
  return NextResponse.json({ plans }, {
    headers: {
      'Cache-Control': 'public, max-age=15, s-maxage=15, stale-while-revalidate=60',
      'CDN-Cache-Control': 'public, max-age=15',
    }
  });
}

export async function PUT(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });
  const body = await req.json();
  const plansToSave = body?.plans || (body?.basic || body?.trial ? body : null);
  if (!plansToSave) return NextResponse.json({ error: 'Missing plans' }, { status: 400 });
  await savePlans(plansToSave);
  return NextResponse.json({ ok: true, plans: plansToSave });
}
