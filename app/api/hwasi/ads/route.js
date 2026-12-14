export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { redis } from '@/lib/redis';

const ADS_KEY = 'hwasi:ads_config';

const DEFAULT_ADS_CONFIG = {
  adsEnabled: false,
  exoClassPrefix: 'eas6a97888e',
  // Desktop zones
  webBannerTopZoneId: '',
  webBannerSideZoneId: '',
  webBannerBottomZoneId: '',
  webPopunderZoneId: '',
  webInstantMsgZoneId: '',
  webInterstitialZoneId: '',
  // Mobile synced zones
  mobileBannerTopZoneId: '',
  mobileBannerSideZoneId: '',
  mobileBannerBottomZoneId: '',
  mobilePopunderZoneId: '',
  mobileInstantMsgZoneId: '',
  mobileInterstitialZoneId: '',
  // Video Pre-Roll VAST URLs (e.g. https://s.magsrv.com/splash.php?idzone=...)
  vastUrl: '',
  vastFallbackUrl: '',
  // 2nd Ad Network (e.g. Adsterra Social Bar / TrafficStars JS URL — accepts https:// URL or <script src="...">)
  secondNetworkScriptUrl: '',
  popunderCooldownHours: 2,
};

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

let cachedAds = null;
let cachedAdsExp = 0;

function parseZoneId(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const clsMatch = s.match(/class=["']([^"']*eas[a-zA-Z0-9_-]+)["']/i);
  const idMatch = s.match(/data-zoneid=["'](\d+)["']/i) || s.match(/idzone=(\d+)/i);
  if (idMatch && clsMatch) return `${clsMatch[1].trim()}|${idMatch[1]}`;
  if (idMatch) return idMatch[1];
  if (/^[a-zA-Z0-9_-]+\|\d+$/.test(s)) return s;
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
    vastUrl: parseHttpsUrl(body.vastUrl),
    vastFallbackUrl: parseHttpsUrl(body.vastFallbackUrl),
    secondNetworkScriptUrl: parseHttpsUrl(body.secondNetworkScriptUrl),
    popunderCooldownHours: Math.max(0.25, Math.min(24, Number(body.popunderCooldownHours) || 2)),
  };

  await redis.set(ADS_KEY, JSON.stringify(updated));
  cachedAds = updated;
  cachedAdsExp = Date.now() + 15000;
  return NextResponse.json({ ok: true, config: updated });
}
