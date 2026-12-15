'use client';

import { useEffect, useState } from 'react';

/**
 * Pure zero-MP4, zero-<video> sprite sheet animator for gallery & related cards.
 * Reads X-Sprite-Cols/Rows/Frames dynamically so both HD 5x5 (25-frame) & 4x4 sheets
 * play smoothly via GPU CSS positioning with zero aspect-ratio distortion.
 */
export default function SpritePreviewOverlay({ id, hd = false, intervalMs = 145, onReady, onProgress }) {
  const [loadedUrl, setLoadedUrl] = useState('');
  const [meta, setMeta] = useState({ cols: hd ? 5 : 4, rows: hd ? 5 : 4, frames: hd ? 25 : 16 });
  const [frameIdx, setFrameIdx] = useState(0);
  const url = `/api/hwasi/preview-sprite/${id}${hd ? '?v=5' : ''}`;

  useEffect(() => {
    setLoadedUrl('');
    setFrameIdx(0);
    let cancelled = false;
    let objUrl = '';

    fetch(url)
      .then(async (r) => {
        if (!r.ok) return null;
        const c = Math.max(2, Math.min(6, Number(r.headers.get('X-Sprite-Cols')) || (hd ? 5 : 4)));
        const rw = Math.max(2, Math.min(6, Number(r.headers.get('X-Sprite-Rows')) || (hd ? 5 : 4)));
        const fr = Math.max(4, Math.min(c * rw, Number(r.headers.get('X-Sprite-Frames')) || (c * rw)));
        const blob = await r.blob();
        if (cancelled) return null;
        objUrl = URL.createObjectURL(blob);
        setMeta({ cols: c, rows: rw, frames: fr });
        setLoadedUrl(objUrl);
        onReady?.();
        return null;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (objUrl) {
        try { URL.revokeObjectURL(objUrl); } catch {}
      }
    };
  }, [url, hd]);

  useEffect(() => {
    if (!loadedUrl) return;
    const total = meta.frames || 16;
    const stepMs = total >= 24 ? intervalMs : 210;
    const timer = setInterval(() => {
      setFrameIdx((prev) => {
        const next = (prev + 1) % total;
        onProgress?.(Math.min(100, Math.round(((next + 1) / total) * 100)));
        return next;
      });
    }, stepMs);
    return () => clearInterval(timer);
  }, [loadedUrl, meta.frames, intervalMs]);

  if (!loadedUrl) return null;

  const col = frameIdx % meta.cols;
  const row = Math.floor(frameIdx / meta.cols);
  const posX = meta.cols > 1 ? (col / (meta.cols - 1)) * 100 : 0;
  const posY = meta.rows > 1 ? (row / (meta.rows - 1)) * 100 : 0;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 4,
        pointerEvents: 'none',
        borderRadius: 8,
        backgroundColor: '#000',
        backgroundImage: `url("${loadedUrl}")`,
        backgroundSize: `${meta.cols * 100}% ${meta.rows * 100}%`,
        backgroundPosition: `${posX}% ${posY}%`,
        backgroundRepeat: 'no-repeat',
      }}
    />
  );
}
