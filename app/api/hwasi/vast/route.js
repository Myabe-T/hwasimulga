export const runtime = 'edge';

import { NextResponse } from 'next/server';

const ALLOWED_VAST_HOSTS = [
  'magsrv.com',
  'pemsrv.com',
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

function isSafeWrapperHopUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    // Block raw IPv4 / IPv6 literals for SSRF defense
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

function cleanCdata(raw) {
  return String(raw || '').replace(/^\s*<!\[CDATA\[/i, '').replace(/\]\]>\s*$/i, '').trim();
}

function extractTagValue(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = xml.match(re);
  return m ? cleanCdata(m[1]) : '';
}

function extractAllTagUrls(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out = [];
  for (const m of xml.matchAll(re)) {
    const u = cleanCdata(m[1]);
    if (/^https?:\/\//i.test(u) && !out.includes(u)) out.push(u);
  }
  return out;
}

function extractTrackingEvents(xml, trackingEvents = {}) {
  const events = ['start', 'firstQuartile', 'midpoint', 'thirdQuartile', 'complete', 'skip'];
  for (const ev of events) {
    if (!trackingEvents[ev]) trackingEvents[ev] = [];
  }
  const re = /<Tracking\b([^>]*)>([\s\S]*?)<\/Tracking>/gi;
  for (const m of String(xml || '').matchAll(re)) {
    const ev = getAttr(m[1], 'event');
    const url = cleanCdata(m[2]);
    if (ev && trackingEvents[ev] && /^https?:\/\//i.test(url) && !trackingEvents[ev].includes(url)) {
      trackingEvents[ev].push(url);
    }
  }
  return trackingEvents;
}

function parseSkipSeconds(xml) {
  const m = String(xml || '').match(/skipoffset=["'](\d{2}):(\d{2}):(\d{2})["']/i);
  if (!m) return 11;
  const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Math.max(5, Math.min(15, sec || 11));
}

function getAttr(tagStr, attr) {
  const m = String(tagStr || '').match(new RegExp(`${attr}=["']([^"']+)["']`, 'i'));
  return m ? m[1] : '';
}

/**
 * GET /api/hwasi/vast?url=<encodedVastTagUrl>
 * Server-side VAST 2.0/3.0 parser (SSRF-allowlisted) supporting:
 * - Multi-hop VAST <Wrapper><VASTAdTagURI> resolution (used by ExoClick RTB!)
 * - <Linear> <MediaFile> pre-roll MP4 videos
 * - <NonLinear> & <Companion> In-Video Pause Banners (StaticResource / IFrameResource / HTMLResource)
 */
export async function GET(req) {
  const reqUrl = new URL(req.url);
  const target = reqUrl.searchParams.get('url') || '';
  const wrapperUrl = reqUrl.searchParams.get('wrapperUrl') || '';

  if (!target || !isAllowedVastUrl(target)) {
    return NextResponse.json({ ok: false, error: 'Unsupported or invalid VAST URL host' }, { status: 400 });
  }
  if (wrapperUrl && !isSafeWrapperHopUrl(wrapperUrl)) {
    return NextResponse.json({ ok: false, error: 'Unsupported wrapper URL' }, { status: 400 });
  }

  try {
    const ua = req.headers.get('user-agent') || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const impressions = [];
    const clickTrackings = [];
    const trackingEvents = {};
    let currentUrl = wrapperUrl || target;
    let xml = '';

    // Resolve up to 4 Wrapper hops (with browser headers & wrapperUrl handoff support)
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(currentUrl, {
        headers: {
          'User-Agent': ua,
          'Accept': 'application/xml, text/xml, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': 'https://fapzora.com/',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) {
        return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
      }
      xml = await res.text();
      if (!xml || xml.length < 40) {
        return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
      }

      for (const imp of extractAllTagUrls(xml, 'Impression')) {
        if (!impressions.includes(imp)) impressions.push(imp);
      }
      for (const ct of extractAllTagUrls(xml, 'ClickTracking')) {
        if (!clickTrackings.includes(ct)) clickTrackings.push(ct);
      }
      extractTrackingEvents(xml, trackingEvents);

      const wrapperUri = extractTagValue(xml, 'VASTAdTagURI');
      if (wrapperUri && isSafeWrapperHopUrl(wrapperUri)) {
        currentUrl = wrapperUri;
        continue;
      }
      break;
    }

    // 1. Check <Linear> MediaFile (MP4 pre-roll video) — use \b so <MediaFiles> container is skipped
    const mediaMatches = [...xml.matchAll(/<MediaFile\b([^>]*)>([\s\S]*?)<\/MediaFile>/gi)];
    let mediaUrl = '';
    for (const m of mediaMatches) {
      const mime = getAttr(m[1], 'type').toLowerCase();
      const urlCandidate = cleanCdata(m[2]);
      if (mime.includes('mp4') && /^https?:\/\//i.test(urlCandidate)) {
        mediaUrl = urlCandidate;
        break;
      }
    }
    if (!mediaUrl && mediaMatches[0]?.[2]) {
      const cand = cleanCdata(mediaMatches[0][2]);
      if (/^https?:\/\//i.test(cand)) mediaUrl = cand;
    }

    if (mediaUrl) {
      const clickThrough = extractTagValue(xml, 'ClickThrough');
      return NextResponse.json({
        ok: true,
        kind: 'video',
        mediaUrl,
        skipSeconds: Math.max(11, parseSkipSeconds(xml)),
        clickThrough: /^https?:\/\//i.test(clickThrough) ? clickThrough : '',
        impression: impressions[0] || '',
        impressions,
        clickTrackings,
        trackingEvents,
      }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // 2. Check <NonLinear> / <Companion> for In-Video Pause Banner VAST
    const nonLinearMatch = xml.match(/<NonLinear([^>]*)>([\s\S]*?)<\/NonLinear>/i) || xml.match(/<Companion([^>]*)>([\s\S]*?)<\/Companion>/i);
    if (nonLinearMatch) {
      const attrs = nonLinearMatch[1] || '';
      const inner = nonLinearMatch[2] || '';
      const width = Number(getAttr(attrs, 'width')) || 300;
      const height = Number(getAttr(attrs, 'height')) || 250;
      const staticRes = extractTagValue(inner, 'StaticResource');
      const iframeRes = extractTagValue(inner, 'IFrameResource');
      const htmlRes = extractTagValue(inner, 'HTMLResource');
      const nlClick = extractTagValue(inner, 'NonLinearClickThrough') || extractTagValue(inner, 'CompanionClickThrough') || extractTagValue(xml, 'ClickThrough');
      for (const nlCt of extractAllTagUrls(inner, 'NonLinearClickTracking')) {
        if (!clickTrackings.includes(nlCt)) clickTrackings.push(nlCt);
      }

      if (/^https?:\/\//i.test(staticRes) || /^https?:\/\//i.test(iframeRes) || htmlRes) {
        return NextResponse.json({
          ok: true,
          kind: 'banner',
          width,
          height,
          imageUrl: /^https?:\/\//i.test(staticRes) ? staticRes : '',
          iframeUrl: /^https?:\/\//i.test(iframeRes) ? iframeRes : '',
          html: htmlRes || '',
          clickThrough: /^https?:\/\//i.test(nlClick) ? nlClick : '',
          impression: impressions[0] || '',
          impressions,
          clickTrackings,
        }, {
          headers: { 'Cache-Control': 'no-store' },
        });
      }
    }

    return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: false, noFill: true }, { status: 200 });
  }
}
