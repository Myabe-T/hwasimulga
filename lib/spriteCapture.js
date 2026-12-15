'use client';

/**
 * Extracts a crisp, NON-STRETCHED 5x5 (25-frame) HD WebP filmstrip sprite sheet.
 * Preserves exact video aspect ratio (portrait/square/landscape) using centered contain inside 320x180 cells.
 * Uses fast 4x linear playback (~2-3s capture), keeping payload ~300-650 KB (well inside 5 GB free Cloudflare D1).
 */
export async function captureSpriteSheetFromUrl(
  videoUrl,
  { cols = 5, rows = 5, cellW = 320, cellH = 180, timeoutMs = 30000 } = {}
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
      // Use rich HD quality (~300-750 KB) since D1 has 5 GB free!
      let dataUrl = encode(0.88);
      if (dataUrl.length > 980000) dataUrl = encode(0.78);
      if (dataUrl.length > 1150000) dataUrl = encode(0.66);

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
        const targetSpan = Math.min(dur * 0.85, 6.2);
        let captured = 0;

        // Draw preserving exact aspect ratio (never stretches portrait or square videos!)
        const drawFrame = (idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const dx = col * cellW;
          const dy = row * cellH;
          const vw = v.videoWidth || cellW;
          const vh = v.videoHeight || cellH;
          try {
            ctx.fillStyle = '#000000';
            ctx.fillRect(dx, dy, cellW, cellH);
            const scale = Math.min(cellW / vw, cellH / vh);
            const dw = Math.round(vw * scale);
            const dh = Math.round(vh * scale);
            const ox = dx + Math.floor((cellW - dw) / 2);
            const oy = dy + Math.floor((cellH - dh) / 2);
            ctx.drawImage(v, ox, oy, dw, dh);
          } catch {}
        };

        drawFrame(0);
        captured = 1;

        let playWorked = false;
        try {
          v.playbackRate = 4.0;
          await v.play();
          playWorked = true;
        } catch {
          playWorked = false;
        }

        if (playWorked) {
          const frameIntervalSec = Math.max(0.16, targetSpan / totalFrames);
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
              if (captured >= totalFrames || v.ended || Date.now() - startedAt > 8500) {
                clearInterval(pollTimer);
                resPlay();
              }
            }, 55);
          });
        }

        if (captured < totalFrames && !finished) {
          try { v.pause(); } catch {}
          const remStart = Math.max(0.35, v.currentTime || 0.35);
          const step = Math.max(0.18, (targetSpan - remStart) / Math.max(1, totalFrames - captured));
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
