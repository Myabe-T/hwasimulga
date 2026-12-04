// Shared deterministic VIP / 40% Auto-Premium video lock helper
// Safe to run identically on Edge server routes and browser React components.

export function getAutoPremiumConfig(settings) {
  const rawPct = settings?.autoPremiumPercent;
  const percent = rawPct === undefined || rawPct === null || isNaN(Number(rawPct))
    ? 40
    : Math.max(0, Math.min(90, Number(rawPct)));
  const seed = String(settings?.autoPremiumSeed || 'desihawas-vip-40');
  return { percent, seed };
}

export function isVideoAutoLocked(videoId, settings) {
  const idNum = Number(videoId);
  if (!idNum || isNaN(idNum)) return false;
  const { percent, seed } = getAutoPremiumConfig(settings);
  if (percent <= 0) return false;
  if (percent >= 100) return true;

  // Deterministic 32-bit FNV-1a mix so ~percent% of videos across all CDNs stay consistently VIP
  const str = `${seed}:${idNum}`;
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = ((hash >>> 0) * 2654435761 >>> 0) % 100;
  return bucket < percent;
}

export function isVideoPremiumLocked(videoId, settings, curated) {
  const num = Number(videoId);
  if (!num || isNaN(num)) return false;

  const instaviralIds = Array.isArray(curated?.instaviral) ? curated.instaviral.map(Number) : [];
  if (instaviralIds.includes(num)) return true;

  const premiumIds = Array.isArray(curated?.premium) ? curated.premium.map(Number) : [];
  if (premiumIds.includes(num)) return true;

  const freeOverrides = Array.isArray(curated?.freeOverrides) ? curated.freeOverrides.map(Number) : [];
  if (freeOverrides.includes(num)) return false;

  return isVideoAutoLocked(num, settings);
}
