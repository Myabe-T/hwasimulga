export const runtime = 'edge';

import { requireAuth } from '@/lib/auth';

// CDN sources — add more here for multi-CDN support
const CDNS = [
  { id: 'desimms', base: 'https://cdn.desimms.com.co' },
];

export async function GET(req, { params }) {
  const { error, status } = await requireAuth(['admin', 'advisor']);
  if (error) return new NextResponse(error, { status });
  
  const { id } = await params;
  // id format: desimms-51  OR  51 (defaults to desimms)
  let cdnBase = CDNS[0].base;
  let fileId = id;
  if (id.includes('-')) {
    const [cdnKey, ...rest] = id.split('-');
    const cdn = CDNS.find(c => c.id === cdnKey);
    if (cdn) { cdnBase = cdn.base; fileId = rest.join('-'); }
  }

  const url = `${cdnBase}/${fileId}.mp4`;
  // Bypass Vercel bandwidth by redirecting directly to CDN
  return NextResponse.redirect(url, 302);
}
