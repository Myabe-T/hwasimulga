export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { verifyVideoToken } from '@/lib/sign';
import { getSession } from '@/lib/auth';
import { getPremium } from '@/lib/redis';

const CDN_BASES = {
  desimms: 'https://cdn.desimms.com.co',
  hindibf: 'https://cdn.hindibf.com.co',
};
const DEFAULT_CDN = CDN_BASES.desimms;

function isAllowedReferer(referer) {
  if (!referer) return false;
  try {
    const h = new URL(referer).hostname.toLowerCase();
    return h === 'fapzora.com' || h.endsWith('.fapzora.com') || h === 'localhost' || h === '127.0.0.1';
  } catch {
    return false;
  }
}

/**
 * GET /api/v/[token]
 * Strict anti-IDM & anti-hotlink playback gate:
 * - Blocks HEAD probes (IDM size probes)
 * - Blocks downloader User-Agents
 * - For browser UAs during playback, requires `Sec-Fetch-Dest: video` + same-site Referer + `fz_vgate` cookie
 * - `?dl=1` requires authenticated Premium / Admin / Advisor session
 */
export async function GET(req, { params }) {
  const userAgent = req.headers.get('user-agent') || '';
  if (/idm|internet\s*download\s*manager|idman|download\s*accelerator|wget|curl|python-requests|aria2|1dm|adm|fdm|flashget|jdownloader|yt-dlp|youtube-dl|streamlink|ffmpeg|mister\s*download|flashgot/i.test(userAgent)) {
    return new NextResponse('Access Denied: External download managers are blocked on FapZora.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const reqOrigin = (req.headers.get('origin') || '').toLowerCase();
  const rawReferer = (req.headers.get('referer') || '').toLowerCase();
  if (/^(chrome|moz|safari|ms-browser)-?extension:\/\//i.test(reqOrigin) || /^(chrome|moz|safari|ms-browser)-?extension:\/\//i.test(rawReferer)) {
    return new NextResponse('Forbidden: Browser download extensions are blocked on FapZora.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const isDownload = new URL(req.url).searchParams.get('dl') === '1';

  if (isDownload) {
    const session = await getSession().catch(() => null);
    if (!session) return new NextResponse('Unauthorized download', { status: 401 });
    if (!['admin', 'advisor'].includes(session.role)) {
      const sub = await getPremium(session.sub).catch(() => null);
      if (!sub) return new NextResponse('VIP required for downloads', { status: 403 });
    }
  } else {
    // External downloader apps spoof Chrome/Firefox UA but lack Sec-Fetch-Dest: video and/or fz_vgate cookie
    const secDest = (req.headers.get('sec-fetch-dest') || '').toLowerCase();
    const isModernBrowserUa = /(chrome|crios|edg|firefox|opr)\//i.test(userAgent);
    if (isModernBrowserUa && secDest !== 'video') {
      return new NextResponse('Forbidden: Playback allowed inside FapZora video player only.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
    if (secDest && secDest !== 'video') {
      return new NextResponse('Forbidden: Invalid fetch destination.', { status: 403 });
    }

    const referer = req.headers.get('referer') || '';
    const vgateCookie = req.cookies.get('fz_vgate')?.value;
    if (!isAllowedReferer(referer) && vgateCookie !== '1') {
      return new NextResponse('Forbidden: Direct video access blocked.', { status: 403 });
    }
  }

  const { token } = await params;
  const result = await verifyVideoToken(token);
  if (!result) {
    return new NextResponse('Link expired. Please go back and click play again.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const { id, cdn, cid } = result;
  const cdnBase = (cdn && CDN_BASES[cdn]) ? CDN_BASES[cdn] : DEFAULT_CDN;
  const cdnVideoId = cid || id;
  const cdnUrl = `${cdnBase}/${cdnVideoId}.mp4`;

  return NextResponse.redirect(cdnUrl, {
    status: 302,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

export async function HEAD() {
  return new NextResponse('Forbidden', { status: 403 });
}
