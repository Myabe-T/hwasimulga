export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { redis } from '@/lib/redis';

const ADS_KEY = 'hwasi:ads_config';

const DEFAULT_ADS_CONFIG = {
  adsEnabled: false,
  exoClassPrefix: 'eas6a97888e',
  // Desktop zones
  webBannerTopZoneId: 'eas6a97888e2|6136590',
  webBannerSideZoneId: 'eas6a97888e2|6135224',
  webBannerBottomZoneId: 'eas6a97888e2|6136590',
  webPopunderZoneId: 'pemsrv|pop|6135226',
  webInstantMsgZoneId: 'eas6a97888e6|6135228',
  webInterstitialZoneId: 'pemsrv|eas6a97888e35|6135230',
  // Mobile synced zones
  mobileBannerTopZoneId: '',
  mobileBannerSideZoneId: 'eas6a97888e10|6135352',
  mobileBannerBottomZoneId: '',
  mobilePopunderZoneId: 'pemsrv|pop|6135362',
  mobileInstantMsgZoneId: 'eas6a97888e14|6135364',
  mobileInterstitialZoneId: 'pemsrv|eas6a97888e33|6135366',
  // Native Recommendation Widget + In-Page Push (All Devices) + VAST Pre-Roll + Pause + Push
  nativeWidgetZoneId: 'eas6a97888e20|6136592',
  inPagePushZoneId: 'eas6a97888e42|6136594',
  vastUrl: '',
  pauseVastUrl: '',
  vastFallbackUrl: '',
  pushZoneId: 'eas6a97888e29|6135250',
  // 2nd Ad Network (e.g. Adsterra Social Bar / TrafficStars JS URL — accepts https:// URL or <script src="...">)
  secondNetworkScriptUrl: '',
  popunderCooldownHours: 2,
};

let cachedAds = null;
let cachedAdsExp = 0;

function parseHttpsUrl(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const srcMatch = s.match(/src=["'](https:\/\/[^"']+)["']/i);
  const candidate = srcMatch ? srcMatch[1].trim() : s;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Accepts:
 *  - Plain numeric Zone ID ("6135224")
 *  - Stored spec ("eas6a97888e2|6135224", "pemsrv|eas6a97888e35|6135230", "pemsrv|pop|6135226")
 *  - Full ExoClick <script ... a.pemsrv.com/ad-provider.js><ins class="eas..." data-zoneid="...">
 *  - Full ExoClick popMagic inline script (containing "idzone": 6135226 and "ads_host": "a.pemsrv.com")
 */
function parseZoneId(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^(pemsrv|magsrv)\|([a-zA-Z0-9_-]+)\|\d+$/.test(s)) return s;
  if (/^[a-zA-Z0-9_-]+\|\d+$/.test(s)) return s;

  const usesPemsrv = /a\.pemsrv\.com/i.test(s);
  const popIdMatch = s.match(/["']idzone["']\s*:\s*(\d+)/i);
  if (popIdMatch && /popMagic|popunder/i.test(s)) {
    return `${usesPemsrv ? 'pemsrv' : 'magsrv'}|pop|${popIdMatch[1]}`;
  }

  const clsMatch = s.match(/class=["']([^"']*eas[a-zA-Z0-9_-]+)["']/i);
  const idMatch = s.match(/data-zoneid=["'](\d+)["']/i) || s.match(/idzone=(\d+)/i) || popIdMatch;
  if (idMatch && clsMatch) {
    return usesPemsrv
      ? `pemsrv|${clsMatch[1].trim()}|${idMatch[1]}`
      : `${clsMatch[1].trim()}|${idMatch[1]}`;
  }
  if (idMatch) {
    return usesPemsrv ? `pemsrv|pop|${idMatch[1]}` : idMatch[1];
  }
  return s.replace(/[^\d]/g, '');
}

export async function GET() {
  try {
    const now = Date.now();
    if (cachedAds && now < cachedAdsExp) {
      return NextResponse.json(cachedAds, {
        headers: { 'Cache-Control': 'public, max-age=15, s-maxage=15' },
      });
    }
    const raw = await redis.get(ADS_KEY).catch(() => null);
    let cfg = { ...DEFAULT_ADS_CONFIG };
    if (raw) {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      cfg = { ...DEFAULT_ADS_CONFIG, ...(parsed || {}) };
    }
    cachedAds = cfg;
    cachedAdsExp = now + 15000;
    return NextResponse.json(cfg, {
      headers: { 'Cache-Control': 'public, max-age=15, s-maxage=15' },
    });
  } catch {
    return NextResponse.json(DEFAULT_ADS_CONFIG);
  }
}

export async function PUT(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  let body = {};
  try { body = await req.json(); } catch {}

  const updated = {
    adsEnabled: Boolean(body.adsEnabled),
    exoClassPrefix: String(body.exoClassPrefix || 'eas6a97888e').replace(/[^a-zA-Z0-9_-]/g, '') || 'eas6a97888e',
    webBannerTopZoneId: parseZoneId(body.webBannerTopZoneId),
    webBannerSideZoneId: parseZoneId(body.webBannerSideZoneId),
    webBannerBottomZoneId: parseZoneId(body.webBannerBottomZoneId),
    webPopunderZoneId: parseZoneId(body.webPopunderZoneId),
    webInstantMsgZoneId: parseZoneId(body.webInstantMsgZoneId),
    webInterstitialZoneId: parseZoneId(body.webInterstitialZoneId),
    mobileBannerTopZoneId: parseZoneId(body.mobileBannerTopZoneId),
    mobileBannerSideZoneId: parseZoneId(body.mobileBannerSideZoneId),
    mobileBannerBottomZoneId: parseZoneId(body.mobileBannerBottomZoneId),
    mobilePopunderZoneId: parseZoneId(body.mobilePopunderZoneId),
    mobileInstantMsgZoneId: parseZoneId(body.mobileInstantMsgZoneId),
    mobileInterstitialZoneId: parseZoneId(body.mobileInterstitialZoneId),
    nativeWidgetZoneId: parseZoneId(body.nativeWidgetZoneId),
    inPagePushZoneId: parseZoneId(body.inPagePushZoneId),
    vastUrl: parseHttpsUrl(body.vastUrl),
    pauseVastUrl: parseHttpsUrl(body.pauseVastUrl),
    vastFallbackUrl: parseHttpsUrl(body.vastFallbackUrl),
    pushZoneId: parseZoneId(body.pushZoneId),
    secondNetworkScriptUrl: parseHttpsUrl(body.secondNetworkScriptUrl),
    popunderCooldownHours: Math.max(0.25, Math.min(24, Number(body.popunderCooldownHours) || 2)),
  };

  await redis.set(ADS_KEY, JSON.stringify(updated));
  cachedAds = updated;
  cachedAdsExp = Date.now() + 15000;
  return NextResponse.json({ ok: true, config: updated });
}
