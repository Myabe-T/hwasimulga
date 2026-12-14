import { redis } from '@/lib/redis';

const TURNSTILE_KEY = 'hwasi:turnstile_config';

export async function getTurnstileConfig() {
  const envSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();
  const envSecretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  if (envSiteKey && envSecretKey) {
    return {
      enabled: true,
      siteKey: envSiteKey,
      secretKey: envSecretKey,
      source: 'env',
    };
  }

  try {
    const raw = await redis.get(TURNSTILE_KEY);
    if (raw) {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const siteKey = String(parsed?.siteKey || '').trim();
      const secretKey = String(parsed?.secretKey || '').trim();
      const enabled = Boolean(parsed?.enabled && siteKey && secretKey);
      return { enabled, siteKey, secretKey, source: 'redis' };
    }
  } catch {}

  return { enabled: false, siteKey: '', secretKey: '', source: 'none' };
}

export async function saveTurnstileConfig({ enabled, siteKey, secretKey }) {
  const existing = await getTurnstileConfig();
  const next = {
    enabled: Boolean(enabled),
    siteKey: String(siteKey ?? existing.siteKey ?? '').trim(),
    secretKey: String(secretKey || existing.secretKey || '').trim(),
  };
  await redis.set(TURNSTILE_KEY, JSON.stringify(next));
  return {
    enabled: Boolean(next.enabled && next.siteKey && next.secretKey),
    siteKey: next.siteKey,
    hasSecret: Boolean(next.secretKey),
  };
}

/**
 * Verifies a Cloudflare Turnstile response token server-side.
 * If Turnstile is not configured/enabled yet, returns { ok: true, skipped: true }.
 */
export async function verifyTurnstileToken(token, remoteIp = '') {
  const cfg = await getTurnstileConfig();
  if (!cfg.enabled || !cfg.secretKey) {
    return { ok: true, skipped: true };
  }
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { ok: false, error: 'Please complete the Cloudflare human verification check.' };
  }

  try {
    const form = new FormData();
    form.append('secret', cfg.secretKey);
    form.append('response', cleanToken);
    if (remoteIp && remoteIp !== 'unknown') form.append('remoteip', remoteIp);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    if (data?.success) {
      return { ok: true };
    }
    return { ok: false, error: 'Cloudflare bot check failed. Please retry the verification widget.' };
  } catch {
    return { ok: false, error: 'Cloudflare verification timed out. Please retry.' };
  }
}
