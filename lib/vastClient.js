function cleanCdata(raw) {
  return String(raw || '').replace(/^\s*<!\[CDATA\[/i, '').replace(/\]\]>\s*$/i, '').trim();
}

function extractTagValue(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(xml || '').match(re);
  return m ? cleanCdata(m[1]) : '';
}

function extractAllTagUrls(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out = [];
  for (const m of String(xml || '').matchAll(re)) {
    const u = cleanCdata(m[1]);
    if (/^https?:\/\//i.test(u) && !out.includes(u)) out.push(u);
  }
  return out;
}

function getAttr(tagStr, attr) {
  const m = String(tagStr || '').match(new RegExp(`${attr}=["']([^"']+)["']`, 'i'));
  return m ? m[1] : '';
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

function parseVastXml(xml, impressions = [], clickTrackings = [], trackingEvents = {}) {
  for (const imp of extractAllTagUrls(xml, 'Impression')) {
    if (!impressions.includes(imp)) impressions.push(imp);
  }
  for (const ct of extractAllTagUrls(xml, 'ClickTracking')) {
    if (!clickTrackings.includes(ct)) clickTrackings.push(ct);
  }
  extractTrackingEvents(xml, trackingEvents);

  const wrapperUri = extractTagValue(xml, 'VASTAdTagURI');
  if (wrapperUri && /^https:\/\//i.test(wrapperUri)) {
    return { wrapperUri, impressions, clickTrackings, trackingEvents };
  }

  // 1. Linear MediaFile — use \b so <MediaFiles> container is never matched
  const mediaMatches = [...String(xml || '').matchAll(/<MediaFile\b([^>]*)>([\s\S]*?)<\/MediaFile>/gi)];
  let mediaUrl = '';
  for (const m of mediaMatches) {
    const mime = getAttr(m[1], 'type').toLowerCase();
    const cand = cleanCdata(m[2]);
    if (mime.includes('mp4') && /^https?:\/\//i.test(cand)) {
      mediaUrl = cand;
      break;
    }
  }
  if (!mediaUrl && mediaMatches[0]?.[2]) {
    const cand = cleanCdata(mediaMatches[0][2]);
    if (/^https?:\/\//i.test(cand)) mediaUrl = cand;
  }
  if (mediaUrl) {
    const clickThrough = extractTagValue(xml, 'ClickThrough');
    return {
      ok: true,
      kind: 'video',
      mediaUrl,
      skipSeconds: 11,
      clickThrough: /^https?:\/\//i.test(clickThrough) ? clickThrough : '',
      impression: impressions[0] || '',
      impressions,
      clickTrackings,
      trackingEvents,
    };
  }

  // 2. NonLinear / Companion Banner
  const nonLinearMatch =
    String(xml || '').match(/<NonLinear([^>]*)>([\s\S]*?)<\/NonLinear>/i) ||
    String(xml || '').match(/<Companion([^>]*)>([\s\S]*?)<\/Companion>/i);
  if (nonLinearMatch) {
    const attrs = nonLinearMatch[1] || '';
    const inner = nonLinearMatch[2] || '';
    const width = Number(getAttr(attrs, 'width')) || 300;
    const height = Number(getAttr(attrs, 'height')) || 250;
    const staticRes = extractTagValue(inner, 'StaticResource');
    const iframeRes = extractTagValue(inner, 'IFrameResource');
    const htmlRes = extractTagValue(inner, 'HTMLResource');
    const nlClick =
      extractTagValue(inner, 'NonLinearClickThrough') ||
      extractTagValue(inner, 'CompanionClickThrough') ||
      extractTagValue(xml, 'ClickThrough');
    for (const nlCt of extractAllTagUrls(inner, 'NonLinearClickTracking')) {
      if (!clickTrackings.includes(nlCt)) clickTrackings.push(nlCt);
    }

    if (/^https?:\/\//i.test(staticRes) || /^https?:\/\//i.test(iframeRes) || htmlRes) {
      return {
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
      };
    }
  }

  return { ok: false, noFill: true };
}

/**
 * Fetches VAST directly from the visitor's browser first (with credentials so ExoClick reads/sets c-tag
 * cookies and sees the visitor's real residential IP & geo for full RPM), then seamlessly falls back
 * to `/api/hwasi/vast` server-side proxy if any wrapper hop rejects browser CORS.
 */
export async function fetchVastAd(vastUrl) {
  if (!vastUrl || typeof vastUrl !== 'string') return { ok: false, noFill: true };

  const impressions = [];
  const clickTrackings = [];
  const trackingEvents = {};
  let resolvedWrapperUrl = '';

  // Try direct browser fetch (preserves real user IP, User-Agent, and ExoClick c-tag cookie)
  try {
    let currentUrl = vastUrl;

    for (let hop = 0; hop < 4; hop++) {
      // Hop 0 sends ExoClick c-tag cookie; Hop 1+ bidder domains use credentials: 'omit' so Allow-Origin: * works cleanly
      const res = await fetch(currentUrl, {
        credentials: hop === 0 ? 'include' : 'omit',
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) break;
      const xml = await res.text();
      if (!xml || xml.length < 40) break;
      const parsed = parseVastXml(xml, impressions, clickTrackings, trackingEvents);
      if (parsed.wrapperUri) {
        resolvedWrapperUrl = parsed.wrapperUri;
        currentUrl = parsed.wrapperUri;
        continue;
      }
      if (parsed.ok) return parsed;
      break;
    }
  } catch {
    // CORS or network hiccup on client hop -> clean server fallback below
  }

  try {
    const qs = new URLSearchParams({ url: vastUrl });
    if (resolvedWrapperUrl) {
      qs.set('wrapperUrl', resolvedWrapperUrl);
    }
    const r = await fetch(`/api/hwasi/vast?${qs.toString()}`);
    const d = await r.json();
    if (d && d.ok) {
      const mergedImp = Array.from(new Set([...(impressions || []), ...(d.impressions || (d.impression ? [d.impression] : []))]));
      const mergedClicks = Array.from(new Set([...(clickTrackings || []), ...(d.clickTrackings || [])]));
      const mergedTracking = { ...(d.trackingEvents || {}) };
      for (const [ev, urls] of Object.entries(trackingEvents)) {
        mergedTracking[ev] = Array.from(new Set([...(urls || []), ...(mergedTracking[ev] || [])]));
      }
      return {
        ...d,
        impression: mergedImp[0] || d.impression || '',
        impressions: mergedImp,
        clickTrackings: mergedClicks,
        trackingEvents: mergedTracking,
      };
    }
    return d;
  } catch {
    return { ok: false, noFill: true };
  }
}
