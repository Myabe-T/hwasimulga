export const runtime = 'edge';

import { NextResponse } from 'next/server';

const ALLOWED_VAST_HOSTS = [
  'magsrv.com',
  'exoclick.com',
  'exosrv.com',
  'realsrv.com',
  'trafficstars.com',
  'tsyndicate.com',
  'juicyads.com',
];

function isAllowedVastUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return ALLOWED_VAST_HOSTS.some((dom) => h === dom || h.endsWith('.' + dom));
  } catch {
    return false;
  }
}

function extractTagValue(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i');
  const m = xml.match(re);
  return m ? m[1].trim() : '';
}

/**
 * GET /api/hwasi/vast?url=<encodedVastTagUrl>
 * Fetches VAST XML server-side (SSRF-allowlisted to verified ad networks) and extracts MP4 + clickThrough + tracking URLs.
 */
export async function GET(req) {
  const reqUrl = new URL(req.url);
  const target = reqUrl.searchParams.get('url') || '';

  if (!target || !isAllowedVastUrl(target)) {
    return NextResponse.json({ ok: false, error: 'Unsupported or invalid VAST URL host' }, { status: 400 });
  }

  try {
    const ua = req.headers.get('user-agent') || 'Mozilla/5.0';
    const res = await fetch(target, {
      headers: {
        'User-Agent': ua,
        'Accept': 'application/xml, text/xml, */*',
        'Referer': 'https://fapzora.com/',
      },
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
    }

    const xml = await res.text();
    if (!xml || xml.length < 40 || !/<MediaFile/i.test(xml)) {
      return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
    }

    // Prefer MP4 MediaFiles cleanly
    const mediaMatches = [...xml.matchAll(/<MediaFile[^>]*type=["']([^"']+)["'][^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/MediaFile>/gi)];
    let mediaUrl = '';
    for (const m of mediaMatches) {
      const mime = (m[1] || '').toLowerCase();
      const urlCandidate = (m[2] || '').trim();
      if (mime.includes('mp4') && urlCandidate.startsWith('http')) {
        mediaUrl = urlCandidate;
        break;
      }
    }
    if (!mediaUrl && mediaMatches[0]?.[2]) {
      mediaUrl = mediaMatches[0][2].trim();
    }

    if (!mediaUrl || !/^https?:\/\//i.test(mediaUrl)) {
      return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
    }

    const clickThrough = extractTagValue(xml, 'ClickThrough');
    const impression = extractTagValue(xml, 'Impression');

    return NextResponse.json({
      ok: true,
      mediaUrl,
      clickThrough: /^https?:\/\//i.test(clickThrough) ? clickThrough : '',
      impression: /^https?:\/\//i.test(impression) ? impression : '',
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
  }
}
