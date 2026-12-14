export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { getTurnstileConfig, saveTurnstileConfig } from '@/lib/turnstile';

export async function GET(req) {
  try {
    const url = new URL(req.url);
    const cfg = await getTurnstileConfig();
    if (url.searchParams.get('admin') === '1') {
      const { error, status } = await requireAuth(['admin']);
      if (error) return NextResponse.json({ error }, { status });
      return NextResponse.json({
        enabled: cfg.enabled,
        siteKey: cfg.siteKey,
        hasSecret: Boolean(cfg.secretKey),
        source: cfg.source,
      });
    }
    // Public payload never exposes secretKey
    return NextResponse.json({
      enabled: cfg.enabled,
      siteKey: cfg.enabled ? cfg.siteKey : '',
    }, {
      headers: { 'Cache-Control': 'public, max-age=15, s-maxage=15' },
    });
  } catch {
    return NextResponse.json({ enabled: false, siteKey: '' });
  }
}

export async function PUT(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  let body = {};
  try { body = await req.json(); } catch {}

  const saved = await saveTurnstileConfig({
    enabled: Boolean(body.enabled),
    siteKey: body.siteKey,
    secretKey: body.secretKey,
  });

  return NextResponse.json({ ok: true, config: saved });
}
