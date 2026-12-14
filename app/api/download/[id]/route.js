export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { signVideoId } from '@/lib/sign';
import { getPremium, getVideoCdn, isVideoDeleted } from '@/lib/redis';
import { decodeVideoId } from '@/lib/videoToken';

// GET /api/download/[id] — returns signed redirect to CDN for download (Premium only)
// Never proxies the file through Cloudflare (avoids bandwidth limits)
export async function GET(req, { params }) {
  const session = await getSession();
  if (!session) return new NextResponse('Unauthorized', { status: 401 });

  const isPrivileged = ['admin', 'advisor'].includes(session.role);
  if (!isPrivileged) {
    const sub = await getPremium(session.sub);
    if (!sub) {
      return NextResponse.redirect(new URL('/premium?reason=download', req.url), 302);
    }
  }

  const { id } = await params;
  const rawId = decodeVideoId(id) || id;
  if (!rawId || isNaN(Number(rawId)) || (await isVideoDeleted(rawId).catch(() => false))) {
    return new NextResponse('Video unavailable', { status: 404 });
  }
  const cdnInfo = await getVideoCdn(String(rawId));
  const token = await signVideoId(String(rawId), cdnInfo?.cdnId, cdnInfo?.cdnVideoId);
  const res = NextResponse.redirect(new URL(`/api/v/${token}?dl=1`, req.url), 302);
  const isHttps = req.url?.startsWith('https://') || req.headers.get('x-forwarded-proto') === 'https';
  res.cookies.set('fz_vgate', '1', { httpOnly: true, secure: Boolean(isHttps), sameSite: 'lax', maxAge: 900, path: '/api/v' });
  return res;
}
