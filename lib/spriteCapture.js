'use client';

/**
 * Extracts a crisp 4x4 (16-frame) WebP/JPEG filmstrip sprite sheet from any video URL
 * inside an offscreen <video> + <canvas>.
 * Size target: ~180-320 KB per video (~400-650 MB total across 2,100 videos -> fits easily inside 5 GB free Cloudflare D1!)
 */
export async function captureSpriteSheetFromUrl(videoUrl, { cols = 4, rows = 4, cellW = 240, cellH = 135, timeoutMs = 18000 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || !videoUrl) {
      reject(new Error('No DOM'));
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
        reject(new Error('Sprite capture timed out'));
      }
    }, timeoutMs);

    v.onerror = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('Video load error'));
      }
    };

    v.onloadeddata = async () => {
      if (finished) return;
      try {
        const dur = (v.duration && isFinite(v.duration) && v.duration > 2) ? v.duration : 10;
        const maxSeek = Math.min(dur * 0.85, Math.max(4.5, dur - 0.5));
        const startT = Math.min(0.4, maxSeek * 0.05);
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
            }, 900);
          });

          const col = i % cols;
          const row = Math.floor(i / cols);
          try {
            ctx.drawImage(v, col * cellW, row * cellH, cellW, cellH);
          } catch {}
        }

        let dataUrl = '';
        try {
          dataUrl = canvas.toDataURL('image/webp', 0.80);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          }
        } catch {
          dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        }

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
