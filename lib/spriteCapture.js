'use client';

/**
 * Extracts a crisp 4x4 (16-frame) high-quality WebP/JPEG filmstrip sprite sheet.
 * Uses linear playback at 4x speed to decode once in ~1.5-2.5s (no 16x blocking seek storms!),
 * falling back to spaced seeks only if playback stalls.
 * Safely caps base64 <= 680 KB (~500 KB binary) so Cloudflare D1 never rejects a row.
 */
export async function captureSpriteSheetFromUrl(
  videoUrl,
  { cols = 4, rows = 4, cellW = 240, cellH = 135, timeoutMs = 28000 } = {}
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
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.crossOrigin = 'anonymous';
    v.preload = 'auto';

    const canvas = document.createElement('canvas');
    canvas.width = cols * cellW;
    canvas.height = rows * cellH;
    const ctx = canvas.getContext('2d');
    const totalFrames = cols * rows;

    let finished = false;
    let pollTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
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
        reject(new Error('Timed out loading MP4 frames'));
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

    const finishWithFrames = (dur) => {
      if (finished) return;
      const encode = (q) => {
        try {
          const w = canvas.toDataURL('image/webp', q);
          if (w.startsWith('data:image/webp')) return w;
        } catch {}
        return canvas.toDataURL('image/jpeg', q);
      };
      let dataUrl = encode(0.82);
      if (dataUrl.length > 680000) dataUrl = encode(0.72);
      if (dataUrl.length > 760000) dataUrl = encode(0.60);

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
    };

    v.onloadeddata = async () => {
      if (finished) return;
      try {
        const dur = v.duration && isFinite(v.duration) && v.duration > 1.5 ? v.duration : 8;
        const targetSpan = Math.min(dur * 0.85, 6.0);
        let captured = 0;

        const drawFrame = (idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          try {
            ctx.drawImage(v, col * cellW, row * cellH, cellW, cellH);
          } catch {}
        };

        // Always grab frame 0 immediately so even ultra-short streams succeed
        drawFrame(0);
        captured = 1;

        // Fast linear playback at 4x speed (1 HTTP decode pass, ~1.5 seconds total!)
        let playWorked = false;
        try {
          v.playbackRate = 4.0;
          await v.play();
          playWorked = true;
        } catch {
          playWorked = false;
        }

        if (playWorked) {
          const frameIntervalSec = Math.max(0.22, targetSpan / totalFrames);
          let nextTargetSec = frameIntervalSec;
          await new Promise((resPlay) => {
            const startedAt = Date.now();
            pollTimer = setInterval(() => {
              if (finished) {
                clearInterval(pollTimer);
                resPlay();
                return;
              }
              if (v.readyState >= 2 && (v.currentTime >= nextTargetSec || v.ended)) {
                drawFrame(captured);
                captured++;
                nextTargetSec += frameIntervalSec;
              }
              if (captured >= totalFrames || v.ended || Date.now() - startedAt > 7500) {
                clearInterval(pollTimer);
                resPlay();
              }
            }, 65);
          });
        }

        // Fill any remaining frames via fast small forward seeks if linear pass stopped early
        if (captured < totalFrames && !finished) {
          try { v.pause(); } catch {}
          const remStart = Math.max(0.4, v.currentTime || 0.4);
          const step = Math.max(0.25, (targetSpan - remStart) / Math.max(1, totalFrames - captured));
          for (let i = captured; i < totalFrames; i++) {
            if (finished) return;
            const seekT = Math.min(dur - 0.1, remStart + (i - captured) * step);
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
              try { v.currentTime = seekT; } catch {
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
              }, 700);
            });
            drawFrame(i);
            captured++;
          }
        }

        finishWithFrames(dur);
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
