export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { decryptPayload } from '@/lib/crypto';
import {
  redis,
  KEYS,
  getSettings,
  getVideoTitles,
  setVideoTitle,
  setVideoTitlesBatch,
  setThumbnail,
  saveExtraThumb,
  getExtraCdnSources,
  saveExtraCdnSources,
  invalidateSettingsCache
} from '@/lib/redis';

const SITE_CONFIG = {
  desimms: {
    name: 'DesiMMS',
    wpApi: 'https://www.desimms.com.co/wp-json/wp/v2/posts',
    cdnBase: 'https://cdn.desimms.com.co',
    cdnPattern: /https?:\/\/cdn\.desimms\.com\.co\/(\d+)\.mp4/i,
    isExtra: false,
    offset: 0,
  },
  hindibf: {
    name: 'HindiBF',
    wpApi: 'https://www.hindibf.com.co/wp-json/wp/v2/posts',
    cdnBase: 'https://cdn.hindibf.com.co',
    cdnPattern: /https?:\/\/cdn\.hindibf\.com\.co\/(\d+)\.mp4/i,
    isExtra: true,
    offset: 10000,
  },
};

function cleanTitle(str) {
  if (!str) return '';
  return str
    .replace(/&#038;|&amp;/g, '&')
    .replace(/&#8217;|&#8216;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;/g, '-')
    .replace(/&#8212;/g, '--')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, '')
    .trim();
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function bufferToBase64(buffer) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(b64, 'base64').toString('utf8');
  }
  return decodeURIComponent(escape(atob(b64)));
}

// GET /api/hwasi/scraper?site=desimms&page=1&perPage=10&deep=false
// Also supports:
//   ?action=gaps&site=desimms|hindibf               -> returns missing/incomplete IDs inside existing ranges
//   ?action=cdn-probe&site=desimms|hindibf&ids=1,2,3 -> direct HTTP HEAD check against CDN (max 25 IDs/call)
export async function GET(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();
  const siteKey = (url.searchParams.get('site') || 'desimms').toLowerCase();
  const cfg = SITE_CONFIG[siteKey] || SITE_CONFIG.desimms;

  // ── Mode A: Find Missing / Incomplete IDs across current configured ranges ──
  if (action === 'gaps') {
    try {
      const [titlesMap, settings, thumbKeys, rawDeleted] = await Promise.all([
        getVideoTitles().catch(() => ({})),
        getSettings().catch(() => ({})),
        redis.hkeys(KEYS.THUMBS).catch(() => []),
        redis.smembers('hwasi:deleted:index').catch(() => []),
      ]);
      const titlesSet = new Set(Object.keys(titlesMap || {}));
      const thumbsSet = new Set((thumbKeys || []).map(String));
      const deletedSet = new Set((rawDeleted || []).map(String));

      const rangesToCheck = [];
      if (!cfg.isExtra) {
        rangesToCheck.push({ start: Number(settings?.start) || 1, end: Number(settings?.end) || 1268 });
        for (const r of settings?.extraRanges || []) {
          if (r.start < 10000 && (!r.cdnId || r.cdnId === 'desimms')) {
            rangesToCheck.push({ start: Number(r.start), end: Number(r.end) });
          }
        }
      } else {
        const hRange = (settings?.extraRanges || []).find(r => r.cdnId === 'hindibf' || r.start >= 10000);
        if (hRange) rangesToCheck.push({ start: Number(hRange.start), end: Number(hRange.end) });
      }

      const missingIds = [];
      for (const r of rangesToCheck) {
        for (let sysId = r.start; sysId <= r.end; sysId++) {
          const s = String(sysId);
          if (deletedSet.has(s)) continue;
          if (!titlesSet.has(s) || !thumbsSet.has(s)) {
            missingIds.push({
              systemId: sysId,
              cdnId: cfg.isExtra ? sysId - cfg.offset : sysId,
              missingTitle: !titlesSet.has(s),
              missingThumb: !thumbsSet.has(s),
            });
          }
        }
      }

      // Group consecutive missing IDs into clean human-readable ranges (e.g. #1110-#1150, #1269-#1287)
      const gapRanges = [];
      for (const m of missingIds) {
        const last = gapRanges[gapRanges.length - 1];
        if (last && m.systemId === last.end + 1) {
          last.end = m.systemId;
          last.cdnEnd = m.cdnId;
          last.count += 1;
        } else {
          gapRanges.push({
            start: m.systemId,
            end: m.systemId,
            cdnStart: m.cdnId,
            cdnEnd: m.cdnId,
            count: 1,
          });
        }
      }

      return NextResponse.json({
        ok: true,
        site: siteKey,
        siteName: cfg.name,
        rangesChecked: rangesToCheck,
        missingCount: missingIds.length,
        gapRanges,
        missing: missingIds,
      });
    } catch (err) {
      return NextResponse.json({ error: err.message || 'Gap scan failed' }, { status: 500 });
    }
  }

  // ── Mode B: Lightweight Direct CDN Sequential Probe (ZERO Redis calls, max 8 IDs/call for Cloudflare Worker safety) ──
  if (action === 'cdn-probe') {
    try {
      const idsParam = url.searchParams.get('ids') || '';
      const startParam = parseInt(url.searchParams.get('start') || '0', 10);
      const endParam = parseInt(url.searchParams.get('end') || '0', 10);

      let cdnIds = [];
      if (idsParam) {
        cdnIds = idsParam.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !isNaN(n) && n > 0).slice(0, 8);
      } else if (startParam > 0 && endParam >= startParam) {
        const cappedEnd = Math.min(endParam, startParam + 7);
        for (let i = startParam; i <= cappedEnd; i++) cdnIds.push(i);
      }

      if (cdnIds.length === 0) {
        return NextResponse.json({ error: 'Provide valid cdnIds or start/end range' }, { status: 400 });
      }

      const checks = await Promise.allSettled(
        cdnIds.map(async (cdnId) => {
          const systemId = cfg.isExtra ? cfg.offset + cdnId : cdnId;
          const cdnUrl = `${cfg.cdnBase}/${cdnId}.mp4`;
          const res = await fetch(cdnUrl, {
            method: 'HEAD',
            headers: { 'User-Agent': UA, 'Referer': cfg.cdnBase + '/' },
            signal: AbortSignal.timeout(4000),
          });
          if (!res.ok) return { cdnId, systemId, exists: false, status: res.status };
          const sizeBytes = Number(res.headers.get('content-length') || 0);
          return {
            cdnId,
            systemId,
            exists: true,
            sizeBytes,
            cdnUrl,
            site: siteKey,
            title: `Exclusive ${cfg.name} Video #${cdnId}`,
          };
        })
      );

      const found = [];
      let notFound = 0;
      for (const r of checks) {
        if (r.status === 'fulfilled' && r.value?.exists) found.push(r.value);
        else notFound++;
      }

      return NextResponse.json({
        ok: true,
        site: siteKey,
        siteName: cfg.name,
        probed: cdnIds.length,
        foundCount: found.length,
        notFound,
        found,
      });
    } catch (err) {
      return NextResponse.json({ error: err.message || 'CDN probe failed' }, { status: 500 });
    }
  }

  const page = Math.max(parseInt(url.searchParams.get('page') || '1', 10), 1);
  const perPage = Math.min(Math.max(parseInt(url.searchParams.get('perPage') || '4', 10), 2), 10);
  const deepScan = url.searchParams.get('deep') === 'true';
  const liteMode = url.searchParams.get('lite') === '1';

  try {
    // When lite=1 (Admin client filters known IDs locally), skip heavy Redis HGETALL/HKEYS to avoid Cloudflare Worker CPU limits!
    let knownSystemIds = new Set();
    if (!liteMode) {
      const [titlesMap, thumbKeys, rawDeleted] = await Promise.all([
        getVideoTitles().catch(() => ({})),
        redis.hkeys(KEYS.THUMBS).catch(() => []),
        redis.smembers('hwasi:deleted:index').catch(() => []),
      ]);
      const titlesSet = new Set(Object.keys(titlesMap || {}));
      const thumbsSet = new Set((thumbKeys || []).map(String));
      knownSystemIds = new Set((rawDeleted || []).map(String));
      for (const idStr of titlesSet) {
        if (thumbsSet.has(idStr)) knownSystemIds.add(idStr);
      }
    }

    const newVideos = [];
    let knownCount = 0;
    let skippedExternalCdn = 0;

    // 2. Fetch fast WP REST page (without slow _embed joins)
    const apiUrl = `${cfg.wpApi}?per_page=${perPage}&page=${page}&_fields=id,link,title,yoast_head_json`;
    const res = await fetch(apiUrl, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json',
        'Referer': cfg.cdnBase,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      if (res.status === 400 || res.status === 404) {
        return NextResponse.json({
          ok: true,
          page,
          site: siteKey,
          siteName: cfg.name,
          scannedPosts: 0,
          newCount: 0,
          knownCount: 0,
          newVideos: [],
          hasMore: false,
          stopEarly: true,
        });
      }
      throw new Error(`WordPress API returned HTTP ${res.status}`);
    }

    const posts = await res.json();
    if (!Array.isArray(posts) || posts.length === 0) {
      return NextResponse.json({
        ok: true,
        page,
        site: siteKey,
        siteName: cfg.name,
        scannedPosts: 0,
        newCount: 0,
        knownCount: 0,
        newVideos: [],
        hasMore: false,
        stopEarly: true,
      });
    }

    // 3. Inspect posts in parallel with individual 5s timeouts
    const postResults = await Promise.allSettled(
      posts.map(async (p) => {
        const rawTitle = cleanTitle(p.title?.rendered || '');
        const postLink = p.link || '';
        const wpThumb = p.yoast_head_json?.og_image?.[0]?.url
          || p._embedded?.['wp:featuredmedia']?.[0]?.source_url
          || '';
        let thumbUrl = wpThumb;

        if (!postLink) return null;

        try {
          const pageRes = await fetch(postLink, {
            headers: {
              'User-Agent': UA,
              'Accept': 'text/html,application/xhtml+xml',
              'Referer': cfg.wpApi.replace('/wp-json/wp/v2/posts', '/'),
            },
            signal: AbortSignal.timeout(5000),
          });

          if (!pageRes.ok) return null;

          const html = await pageRes.text();
          let cdnId = null;
          let cdnUrl = null;
          let actualCdn = null;

          const matchCdnFromText = (txt) => {
            if (!txt) return false;
            const mOwn = txt.match(cfg.cdnPattern);
            if (mOwn) {
              cdnId = parseInt(mOwn[1], 10);
              cdnUrl = mOwn[0];
              actualCdn = siteKey;
              return true;
            }
            if (cfg.isExtra && /https?:\/\/cdn\.desimms\.com\.co\/(\d+)\.mp4/i.test(txt)) {
              actualCdn = 'desimms_crosspost';
            }
            return false;
          };

          // Inspect ALL iframes (supports player-x.php?q=... with URL-safe base64)
          for (const mIframe of html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
            const iframeSrc = mIframe[1];
            const qMatch = iframeSrc.match(/q=([a-zA-Z0-9+/=_-]+)/);
            if (qMatch) {
              try {
                const normB64 = qMatch[1].replace(/-/g, '+').replace(/_/g, '/');
                const decoded = base64ToUtf8(normB64);
                const urlDecoded = decodeURIComponent(decoded);

                const posterMatch = urlDecoded.match(/poster=["']([^"']+)["']/i);
                if (posterMatch?.[1] && !/\.mp4$/i.test(posterMatch[1])) {
                  thumbUrl = posterMatch[1];
                }
                if (matchCdnFromText(urlDecoded)) break;
              } catch {}
            }
            if (!cdnId && matchCdnFromText(iframeSrc)) break;
          }

          if (!cdnId) {
            matchCdnFromText(html);
          }

          if (!thumbUrl) {
            const ogMatch = html.match(/property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
              || html.match(/content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
            if (ogMatch?.[1]) thumbUrl = ogMatch[1];
          }

          if (cdnId) {
            const systemId = cfg.isExtra ? (cfg.offset + cdnId) : cdnId;
            return {
              postId: p.id,
              cdnId,
              actualCdn: actualCdn || siteKey,
              systemId,
              title: rawTitle,
              thumbnail: thumbUrl,
              cdnUrl: cdnUrl || `${cfg.cdnBase}/${cdnId}.mp4`,
              postUrl: postLink,
              site: siteKey,
            };
          }
          if (actualCdn === 'desimms_crosspost') {
            return { skippedExternal: true };
          }
        } catch (_) {
          return null;
        }
        return null;
      })
    );

    for (const res of postResults) {
      if (res.status === 'fulfilled' && res.value) {
        if (res.value.skippedExternal) {
          skippedExternalCdn++;
          continue;
        }
        const item = res.value;
        const strSysId = String(item.systemId);
        if (knownSystemIds.has(strSysId)) {
          knownCount++;
        } else {
          knownSystemIds.add(strSysId);
          newVideos.push(item);
        }
      }
    }

    // Sort newest / highest ID first
    newVideos.sort((a, b) => b.systemId - a.systemId);

    const hasMore = posts.length === perPage;
    const stopEarly = !deepScan && knownCount >= 4 && newVideos.length === 0;

    return NextResponse.json({
      ok: true,
      page,
      site: siteKey,
      siteName: cfg.name,
      scannedPosts: posts.length,
      newCount: newVideos.length,
      knownCount,
      skippedExternalCdn,
      newVideos,
      hasMore,
      stopEarly,
    });
  } catch (err) {
    console.error('Scraper GET error:', err);
    return NextResponse.json({ error: err.message || 'Scraper failed' }, { status: 500 });
  }
}

// POST /api/hwasi/scraper
// Imports scraped or manually entered videos (thumbnail download -> base64 -> Redis, title -> Redis, range auto-update)
export async function POST(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  let body = {};
  try {
    const raw = await req.json();
    if (raw && raw.cipher && raw.iv) {
      body = await decryptPayload(raw.cipher, raw.iv);
    } else {
      body = raw;
    }
  } catch {
    body = {};
  }

  const { videos, video } = body;
  const items = Array.isArray(videos) ? videos : (video ? [video] : []);

  if (items.length === 0) {
    return NextResponse.json({ error: 'No video entries provided' }, { status: 400 });
  }

  try {
    const settings = await getSettings();
    let settingsChanged = false;
    const importedResults = [];
    const titleBatch = [];
    const thumbBatch = {};
    const cdnBatch = {};
    let maxHindibfCdn = 0;
    let maxHindibfSys = 0;

    for (const item of items) {
      const siteKey = (item.site || 'desimms').toLowerCase();
      const cfg = SITE_CONFIG[siteKey] || SITE_CONFIG.desimms;
      const cdnId = parseInt(item.cdnId, 10);
      const systemId = item.systemId ? parseInt(item.systemId, 10) : (cfg.isExtra ? cfg.offset + cdnId : cdnId);
      const title = cleanTitle(item.title) || `Video #${systemId}`;

      let dataUrl = item.dataUrl || '';

      // 1. If thumbnail is a remote HTTP URL and no dataUrl is provided, download and convert to base64 (bounded 3s timeout)
      if (!dataUrl && item.thumbnail && item.thumbnail.startsWith('http')) {
        try {
          let refererOrigin = cfg.cdnBase;
          try { refererOrigin = new URL(item.thumbnail).origin + '/'; } catch {}
          const tRes = await fetch(item.thumbnail, {
            headers: {
              'User-Agent': UA,
              'Accept': 'image/*,*/*',
              'Referer': refererOrigin,
            },
            signal: AbortSignal.timeout(3000),
          });
          if (tRes.ok) {
            const buf = await tRes.arrayBuffer();
            const mime = tRes.headers.get('content-type') || 'image/jpeg';
            const b64 = bufferToBase64(buf);
            dataUrl = `data:${mime};base64,${b64}`;
          }
        } catch (tErr) {
          console.warn(`Failed to fetch thumbnail for #${systemId}:`, tErr.message);
        }
      }

      titleBatch.push({ id: systemId, title });
      if (dataUrl) {
        const b64 = typeof dataUrl === 'string' && dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        if (b64) thumbBatch[String(systemId)] = b64;
      }

      if (cfg.isExtra || systemId >= 10000) {
        cdnBatch[String(systemId)] = JSON.stringify({ cdn: cfg.isExtra ? 'hindibf' : siteKey, vid: String(cdnId) });
        if (cdnId > maxHindibfCdn) maxHindibfCdn = cdnId;
        if (systemId > maxHindibfSys) maxHindibfSys = systemId;
      }

      // Update Range cleanly without corrupting primary range or creating phantom gaps
      if (!cfg.isExtra && systemId < 2000) {
        if (systemId > (settings.end || 0)) {
          settings.end = systemId;
          settingsChanged = true;
        }
      } else if (!cfg.isExtra && systemId >= 2000 && systemId < 10000) {
        const extraRanges = settings.extraRanges || [];
        let dRange = extraRanges.find(r => r.start >= 2000 && r.start < 10000 && (!r.cdnId || r.cdnId === 'desimms'));
        if (dRange) {
          if (systemId < dRange.start) { dRange.start = systemId; settingsChanged = true; }
          if (systemId > dRange.end) { dRange.end = systemId; settingsChanged = true; }
        } else {
          extraRanges.push({ start: systemId, end: systemId, cdnId: 'desimms' });
          settingsChanged = true;
        }
        settings.extraRanges = extraRanges;
      } else if (systemId >= 10000 && systemId < 20000) {
        const extraRanges = settings.extraRanges || [];
        let hRange = extraRanges.find(r => r.cdnId === 'hindibf' || (r.start >= 10000 && r.start < 20000));
        if (hRange) {
          if (systemId > hRange.end) {
            hRange.end = systemId;
            settingsChanged = true;
          }
        } else {
          extraRanges.push({ start: 10001, end: systemId, cdnId: 'hindibf' });
          settingsChanged = true;
        }
        settings.extraRanges = extraRanges;
      }

      importedResults.push({
        systemId,
        cdnId,
        site: siteKey,
        title,
        hasThumb: Boolean(dataUrl),
      });
    }

    // Flush batched Redis writes in parallel (single write per structure — avoids Worker CPU/timeout!)
    const writes = [];
    if (titleBatch.length > 0) writes.push(setVideoTitlesBatch(titleBatch));
    if (Object.keys(thumbBatch).length > 0) writes.push(redis.hset(KEYS.THUMBS, thumbBatch));
    if (Object.keys(cdnBatch).length > 0) writes.push(redis.hset(KEYS.VIDEO_CDN, cdnBatch));
    await Promise.all(writes);

    if (maxHindibfSys > 0) {
      try {
        const cdns = await getExtraCdnSources();
        const hCdn = (cdns || []).find(c => c.cdnId === 'hindibf');
        if (hCdn) {
          hCdn.cdnRange = { min: 1, max: Math.max(hCdn.cdnRange?.max || 0, maxHindibfCdn) };
          hCdn.systemRange = { start: 10001, end: Math.max(hCdn.systemRange?.end || 10001, maxHindibfSys) };
          hCdn.count = hCdn.cdnRange.max;
          await saveExtraCdnSources(cdns);
        }
      } catch {}
    }

    if (settingsChanged) {
      await redis.set(KEYS.SETTINGS, JSON.stringify(settings));
      invalidateSettingsCache();
    }

    return NextResponse.json({
      ok: true,
      importedCount: importedResults.length,
      results: importedResults,
      updatedSettings: settings,
    });
  } catch (err) {
    console.error('Scraper POST error:', err);
    return NextResponse.json({ error: err.message || 'Import failed' }, { status: 500 });
  }
}
