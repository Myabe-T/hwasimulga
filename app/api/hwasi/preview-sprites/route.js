export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { listPreviewSpriteIds } from '@/lib/d1';

let cachedList = null;
let cachedExp = 0;

// GET /api/hwasi/preview-sprites — returns list of video IDs that already have instant zero-MP4 D1 sprites
export async function GET(req) {
  const bypass = new URL(req.url).searchParams.get('fresh') === '1';
  const now = Date.now();
  if (!bypass && cachedList && now < cachedExp) {
    return NextResponse.json(cachedList, {
      headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60' },
    });
  }
  try {
    const res = await listPreviewSpriteIds();
    const out = {
      configured: Boolean(res?.configured),
      count: Array.isArray(res?.ids) ? res.ids.length : 0,
      ids: Array.isArray(res?.ids) ? res.ids : [],
    };
    cachedList = out;
    cachedExp = now + 30000;
    return NextResponse.json(out, {
      headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60' },
    });
  } catch {
    return NextResponse.json({ configured: false, count: 0, ids: [] });
  }
}
