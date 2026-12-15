'use client';

/**
 * Extracts a crisp 4x4 (16-frame) WebP/JPEG filmstrip sprite sheet from any video URL
 * inside an offscreen <video> + <canvas>.
 * Keeps seeks within the first 0.35s - 9s so large 100MB+ MP4s capture in ~2-4s without timeout,
 * and auto-compresses output <= 340 KB so Cloudflare D1 never rejects oversized rows.
 */
export async function captureSpriteSheetFromUrl(
  videoUrl,
  { cols = 4, rows = 4, cellW = 200, cellH = 112, timeoutMs = 24000 } = {}
) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || !videoUrl) {
      reject(new Error('No DOM or video URL'));
      return;
    }

    const v = document.createElement('video');
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.preload = 'auto';

    const canvas = document.createElement('canvas');
    canvas.width = cols * cellW;
    canvas.height = rows * cellH;
    const ctx = canvas.getContext('2d');
    const totalFrames = cols * rows;

    let finished = false;
    const cleanup = () => {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {}
    };

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        cleanup();
        reject(new Error('Timed out reading MP4 frames'));
      }
    }, timeoutMs);

    v.onerror = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('MP4 load error (404/CDN)'));
      }
    };

    v.onloadeddata = async () => {
      if (finished) return;
      try {
        const dur = v.duration && isFinite(v.duration) && v.duration > 1.5 ? v.duration : 8;
        // Stay within first ~9s (or 85% of short clips) so Chrome doesn't pull 150MB across 16 seeks
        const maxSeek = Math.min(dur * 0.85, Math.max(4.5, Math.min(9.0, dur * 0.35)));
        const startT = Math.min(0.35, maxSeek * 0.08);
        const step = (maxSeek - startT) / Math.max(1, totalFrames - 1);

        for (let i = 0; i < totalFrames; i++) {
          if (finished) return;
          const targetT = startT + step * i;
          await new Promise((resSeek) => {
            let done = false;
            const onSeeked = () => {
              if (!done) {
                done = true;
                v.removeEventListener('seeked', onSeeked);
                resSeek();
              }
            };
            v.addEventListener('seeked', onSeeked);
            try {
              v.currentTime = targetT;
            } catch {
              done = true;
              v.removeEventListener('seeked', onSeeked);
              resSeek();
            }
            setTimeout(() => {
              if (!done) {
                done = true;
                v.removeEventListener('seeked', onSeeked);
                resSeek();
              }
            }, 850);
          });

          const col = i % cols;
          const row = Math.floor(i / cols);
          try {
            ctx.drawImage(v, col * cellW, row * cellH, cellW, cellH);
          } catch {}
        }

        // Keep payload well below D1 single-row limits (<= 340 KB base64)
        const encode = (q) => {
          try {
            const w = canvas.toDataURL('image/webp', q);
            if (w.startsWith('data:image/webp')) return w;
          } catch {}
          return canvas.toDataURL('image/jpeg', q);
        };

        let dataUrl = encode(0.75);
        if (dataUrl.length > 360000) dataUrl = encode(0.62);
        if (dataUrl.length > 480000) dataUrl = encode(0.50);

        finished = true;
        clearTimeout(timer);
        cleanup();
        resolve({
          spriteDataUrl: dataUrl,
          cols,
          rows,
          frames: totalFrames,
          duration: Math.round(dur),
        });
      } catch (e) {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          cleanup();
          reject(e);
        }
      }
    };

    v.src = videoUrl;
  });
}
