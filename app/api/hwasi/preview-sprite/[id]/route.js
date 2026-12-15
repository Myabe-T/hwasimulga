export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getPreviewSprite, savePreviewSprite, isD1Configured } from '@/lib/d1';

function decodeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const mime = m[1];
  const binStr = atob(m[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return { mime, bytes };
}

// GET /api/hwasi/preview-sprite/[id] — serves 4x4 animated preview sheet from Cloudflare D1 (zero MP4 exposed)
export async function GET(req, { params }) {
  const { id } = await params;
  const num = Number(id);
  if (!num || isNaN(num)) {
    return NextResponse.json({ ok: false, error: 'Invalid ID' }, { status: 400 });
  }
  if (!isD1Configured()) {
    return NextResponse.json({ ok: false, configured: false }, { status: 404 });
  }

  try {
    const sprite = await getPreviewSprite(num);
    if (!sprite || !sprite.dataUrl) {
      return NextResponse.json({ ok: false, missing: true }, {
        status: 404,
        headers: { 'Cache-Control': 'public, max-age=60, s-maxage=60' },
      });
    }
    const decoded = decodeDataUrl(sprite.dataUrl);
    if (!decoded) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    return new NextResponse(decoded.bytes, {
      status: 200,
      headers: {
        'Content-Type': decoded.mime,
        'X-Sprite-Cols': String(sprite.cols),
        'X-Sprite-Rows': String(sprite.rows),
        'X-Sprite-Frames': String(sprite.frames),
        'Cache-Control': 'public, max-age=2592000, s-maxage=2592000, immutable',
        'CDN-Cache-Control': 'public, max-age=2592000',
      },
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

// POST /api/hwasi/preview-sprite/[id] — stores 4x4 preview sprite sheet into Cloudflare D1 (<= 750KB)
export async function POST(req, { params }) {
  const { id } = await params;
  const num = Number(id);
  if (!num || isNaN(num)) {
    return NextResponse.json({ ok: false, error: 'Invalid ID' }, { status: 400 });
  }
  if (!isD1Configured()) {
    return NextResponse.json({ ok: false, configured: false, error: 'Cloudflare D1 DB binding not configured yet' }, { status: 503 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const dataUrl = String(body.spriteDataUrl || '').trim();
    if (!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
      return NextResponse.json({ ok: false, error: 'Invalid image sprite payload' }, { status: 400 });
    }
    if (dataUrl.length > 1300000) {
      return NextResponse.json({ ok: false, error: 'Sprite exceeds max 975KB binary limit' }, { status: 413 });
    }

    const cols = Math.max(2, Math.min(6, Number(body.cols) || 4));
    const rows = Math.max(2, Math.min(6, Number(body.rows) || 4));
    const frames = Math.max(4, Math.min(cols * rows, Number(body.frames) || cols * rows));

    await savePreviewSprite(num, { cols, rows, frames, spriteB64: dataUrl });
    return NextResponse.json({ ok: true, id: num, frames });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e.message || 'D1 save error' }, { status: 500 });
  }
}
