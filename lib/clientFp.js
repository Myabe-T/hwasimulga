// Light client fingerprint helper for CGNAT-safe layered guest tracking.
// Hardware traits stay consistent across Normal mode, Incognito, and different browsers on the same device.

export function getLightFingerprint() {
  if (typeof window === 'undefined') return 'fp_ssr';
  try {
    let gpu = '';
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) gpu = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '').slice(0, 60);
      }
    } catch {}

    const raw = [
      screen.width,
      screen.height,
      screen.colorDepth,
      Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      navigator.language || '',
      navigator.hardwareConcurrency || '',
      navigator.maxTouchPoints || 0,
      gpu,
    ].join('|');

    let hash = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return 'fp_' + (hash >>> 0).toString(36);
  } catch {
    return 'fp_fallback';
  }
}
