export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { redis, KEYS, getPremium, getVideoCdn, isVideoDeleted } from '@/lib/redis';
import { getSession } from '@/lib/auth';

// In-memory cache for instaviral curated list to eliminate 200-300ms Redis latency on preview requests
let cachedInstaviralIds = null;
let lastInstaviralFetch = 0;

async function getInstaviralIds() {
  const now = Date.now();
  if (cachedInstaviralIds && (now - lastInstaviralFetch < 60000)) {
    return cachedInstaviralIds;
  }
  try {
    const rawCurated = await redis.get(KEYS.CURATED);
    let curated = rawCurated;
    while (typeof curated === 'string') curated = JSON.parse(curated);
    cachedInstaviralIds = new Set((curated?.instaviral || []).map(Number));
    lastInstaviralFetch = now;
  } catch (_) {
    if (!cachedInstaviralIds) cachedInstaviralIds = new Set();
  }
  return cachedInstaviralIds;
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, User-Agent, Origin, Accept, Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  });
}

export async function GET(req, { params }) {
  // 1. Block automated download managers and scrapers (IDM, wget, curl, etc.)
  const userAgent = req.headers.get('user-agent') || '';
  if (/idm|internet\s*download\s*manager|idman|download\s*accelerator|wget|curl|python-requests|aria2|jdownloader/i.test(userAgent)) {
    return new NextResponse('Access Denied: External download managers are blocked on FapZora.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const { id } = await params;
  const num = Number(id);
  if (!num || isNaN(num)) return new NextResponse('Bad Request', { status: 400 });

  // 2. Insta Viral Protection: Check if this video is premium-only (cached in memory)
  try {
    const instaviralIds = await getInstaviralIds();
    if (instaviralIds.has(num)) {
      const session = await getSession();
      if (!session) {
        return new NextResponse('Login and Premium required to preview Insta Viral videos.', { status: 403 });
      }
      if (session.role !== 'admin' && session.role !== 'advisor') {
        const prem = await getPremium(session.sub || session.id);
        if (!prem) {
          return new NextResponse('Premium membership required for Insta Viral videos.', { status: 403 });
        }
      }
    }
  } catch (_) {}

  // 3. Check deleted & route to correct CDN via getVideoCdn
  if (await isVideoDeleted(num).catch(() => false)) {
    return new NextResponse('Not Found', { status: 404 });
  }
  const cdnInfo = await getVideoCdn(String(num)).catch(() => null);
  const cdnId = cdnInfo?.cdnId || (num >= 10000 ? 'hindibf' : 'desimms');
  const cdnVid = cdnInfo?.cdnVideoId || (num >= 10000 ? String(num - 10000) : String(num));
  const videoUrl = cdnId === 'hindibf'
    ? `https://cdn.hindibf.com.co/${cdnVid}.mp4`
    : `https://cdn.desimms.com.co/${cdnVid}.mp4`;

  const reqUrl = new URL(req.url);
  const isAdminCapture = reqUrl.searchParams.get('admin') === '1';
  let maxSliceBytes = 524287;
  let initSliceBytes = 393215;
  if (isAdminCapture) {
    const admSess = await getSession().catch(() => null);
    if (admSess && ['admin', 'advisor'].includes(admSess.role)) {
      maxSliceBytes = 2097151;  // 2MB fast chunk for Admin D1 sprite builder
      initSliceBytes = 1572863; // 1.5MB initial header + first 5s in 1 request
    }
  }

  let range = req.headers.get('Range') || req.headers.get('range');

  // Initial request with no range or bytes=0- -> cap to fast slice
  if (!range || range === 'bytes=0-') {
    range = `bytes=0-${initSliceBytes}`;
  } else if (/^bytes=-\d+$/.test(range)) {
    // Suffix range allowed as-is (used by MP4 demuxer to find tail moov)
  } else {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? parseInt(match[2], 10) : start + maxSliceBytes;
      const cappedEnd = Math.min(end, start + maxSliceBytes);
      range = `bytes=${start}-${cappedEnd}`;
    }
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (compatible; FapZoraBot/1.0)',
    ...(range ? { Range: range } : {}),
  };

  try {
    const upstream = await fetch(videoUrl, {
      headers,
      signal: AbortSignal.timeout(12000),
      cf: {
        cacheTtl: 604800,
        cacheEverything: true,
      },
    });
    if (!upstream.ok && upstream.status !== 206) {
      return new NextResponse('Not found', { status: upstream.status });
    }

    const responseHeaders = new Headers();
    responseHeaders.set('Content-Type', 'video/mp4');
    responseHeaders.set('Accept-Ranges', 'bytes');
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    responseHeaders.set('Content-Disposition', 'inline');
    responseHeaders.set('X-Content-Type-Options', 'nosniff');
    // Strong edge caching for fast repeat loads across Cloudflare POPs
    responseHeaders.set('Cache-Control', 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400');
    responseHeaders.set('CDN-Cache-Control', 'public, max-age=604800');

    if (upstream.headers.has('Content-Range')) {
      responseHeaders.set('Content-Range', upstream.headers.get('Content-Range'));
    }
    if (upstream.headers.has('Content-Length')) {
      responseHeaders.set('Content-Length', upstream.headers.get('Content-Length'));
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return new NextResponse('Preview Unavailable', { status: 500 });
  }
}
