'use client';

import { useEffect, useState } from 'react';

/**
 * Pure zero-MP4, zero-<video> sprite sheet animator for gallery & related cards.
 * Plays a 4x4 (16-frame) WebP/JPEG sheet stored in Cloudflare D1 using GPU CSS positioning.
 * Result: IDM / ADM / MDM extensions detect ZERO video links on Home & Suggestions!
 */
export default function SpritePreviewOverlay({ id, cols = 4, rows = 4, frames = 16, intervalMs = 220, onReady, onProgress }) {
  const [loaded, setLoaded] = useState(false);
  const [frameIdx, setFrameIdx] = useState(0);
  const url = `/api/hwasi/preview-sprite/${id}`;

  useEffect(() => {
    setLoaded(false);
    setFrameIdx(0);
    let cancelled = false;
    const img = new window.Image();
    img.onload = () => {
      if (cancelled) return;
      setLoaded(true);
      onReady?.();
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!loaded) return;
    const timer = setInterval(() => {
      setFrameIdx((prev) => {
        const next = (prev + 1) % frames;
        onProgress?.(Math.min(100, Math.round(((next + 1) / frames) * 100)));
        return next;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [loaded, frames, intervalMs]);

  if (!loaded) return null;

  const col = frameIdx % cols;
  const row = Math.floor(frameIdx / cols);
  const posX = cols > 1 ? (col / (cols - 1)) * 100 : 0;
  const posY = rows > 1 ? (row / (rows - 1)) * 100 : 0;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 4,
        pointerEvents: 'none',
        borderRadius: 8,
        backgroundImage: `url("${url}")`,
        backgroundSize: `${cols * 100}% ${rows * 100}%`,
        backgroundPosition: `${posX}% ${posY}%`,
        backgroundRepeat: 'no-repeat',
      }}
    />
  );
}
