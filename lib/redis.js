import { getRequestContext } from '@cloudflare/next-on-pages';
// Direct Upstash REST client — avoids @upstash/redis SDK which sends
// `cache: 'no-store'` in fetch() init, crashing Cloudflare Pages Workers.

function getEnv() {
  try {
    
    const ctx = getRequestContext();
    if (ctx?.env?.UPSTASH_REDIS_REST_URL) return ctx.env;
  } catch (e) {}
  return process.env;
}

async function upstash(command) {
  const env = getEnv();
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Missing Upstash credentials');

  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([command]),
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}: ${await res.text()}`);
  const [result] = await res.json();
  if (result.error) throw new Error(`Upstash error: ${result.error}`);
  return result.result;
}

async function upstashMulti(commands) {
  const env = getEnv();
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Missing Upstash credentials');

  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}: ${await res.text()}`);
  return await res.json();
}

// Minimal redis-like object
export const redis = {
  get:      (key)                    => upstash(['GET', key]),
  set:      (key, value, opts)       => opts?.ex
                                          ? upstash(['SET', key, value, 'EX', opts.ex])
                                          : upstash(['SET', key, value]),
  del:      (key)                    => upstash(['DEL', key]),
  lpush:    (key, ...values)         => upstash(['LPUSH', key, ...values]),
  rpush:    (key, ...values)         => upstash(['RPUSH', key, ...values]),
  ltrim:    (key, start, stop)       => upstash(['LTRIM', key, start, stop]),
  lrange:   (key, start, stop)       => upstash(['LRANGE', key, start, stop]),
  sadd:     (key, ...members)        => upstash(['SADD', key, ...members]),
  srem:     (key, ...members)        => upstash(['SREM', key, ...members]),
  smembers: (key)                    => upstash(['SMEMBERS', key]),
  scard:    (key)                    => upstash(['SCARD', key]),
  sismember:(key, member)            => upstash(['SISMEMBER', key, String(member)]),
  // HASH operations — consolidate scattered keys into single HASH keys
  hget:     (key, field)             => upstash(['HGET', key, field]),
  hmget:    (key, ...fields)         => fields.length ? upstash(['HMGET', key, ...fields]) : Promise.resolve([]),
  hdel:     (key, ...fields)         => upstash(['HDEL', key, ...fields]),
  hkeys:    (key)                    => upstash(['HKEYS', key]),
  hgetall:  (key)                    => upstash(['HGETALL', key]),
  hincrby:  (key, field, inc)        => upstash(['HINCRBY', key, field, String(inc)]),
  zincrby:  (key, inc, member)       => upstash(['ZINCRBY', key, String(inc), String(member)]),
  zrevrange:(key, start, stop, ...opts) => upstash(['ZREVRANGE', key, start, stop, ...opts]),
  expire:   (key, seconds)           => upstash(['EXPIRE', key, String(seconds)]),
  // hset accepts an object: { field: value, ... }
  hset: (key, obj) => {
    const args = ['HSET', key];
    for (const [f, v] of Object.entries(obj)) args.push(f, v);
    return upstash(args);
  },
};

export const KEYS = {
  USERS:         'hwasi:users',
  SETTINGS:      'hwasi:settings',
  CURATED:       'hwasi:curated',
  HISTORY:       'hwasi:history',
  VIEWS_LEADERBOARD: 'hwasi:views_leaderboard',
  THUMBS:        'hwasi:thumbs',        // HASH { id → base64 }
  BOOKMARKS:     'hwasi:bookmarks',     // HASH { userId → JSON([ids]) }
  PREMIUM:       'hwasi:premium',       // HASH { userId → JSON({...}) }
  NOTIFICATIONS: 'hwasi:notifications', // HASH { userId → JSON({...}) }
  SHARES:        'hwasi:shares',        // HASH { token → JSON({...}) }
  VIDEO_CDN:     'hwasi:video_cdn',     // HASH { videoId → cdnId } for non-default CDN videos
  EXTRA_THUMBS:  'hwasi:thumbs',        // Consolidated into hwasi:thumbs
  KEY_SUBMISSIONS: 'hwasi:key_submissions', // Formerly hwasi:utr_submissions  // HASH { videoId → base64 dataURL } for extra CDN thumbs
  EXTRA_CDNS:    'hwasi:extra_cdns',    // JSON list of extra CDN sources
  // Legacy aliases (kept for zero-downtime migration)
  THUMBS_SET: 'hwasi:thumbs',
};

export const DEFAULT_USERS = [
  { id: 'usr_admin_001', username: 'admin',  password: 'DesiHawas@2024', displayName: 'Admin',     role: 'admin',  avatar: 'AD', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 'usr_demo_001',  username: 'demo',   password: 'Demo@1234',        displayName: 'Demo User', role: 'viewer', avatar: 'DM', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 'usr_view_001',  username: 'viewer', password: 'Watch@2024',        displayName: 'Viewer',    role: 'viewer', avatar: 'VI', createdAt: '2024-01-01T00:00:00.000Z' },
];

export const DEFAULT_SETTINGS = {
  start: 1,
  end: 1177,
  cdnId: 'desimms',
  extraRanges: [{ start: 2500, end: 2560, cdnId: 'desimms' }, { start: 10001, end: 10818, cdnId: 'hindibf' }],
  autoPremiumPercent: 60,
  autoPremiumSeed: 'fapzora-vip-60',
  guestWatchLimit: 2,
  referralsEnabled: false,
};
export const DEFAULT_CURATED  = { trending: [], popular: [], instaviral: [], premium: [], freeOverrides: [] };

// ── Extra CDN helpers ──────────────────────────────────────────────────────────
// VIDEO_CDN hash: stores which CDN each video belongs to (only for non-default)
export async function setVideoCdnBatch(entries) {
  // entries: [{ id (system), cdnId, cdnVideoId (actual ID on that CDN) }]
  if (!entries || entries.length === 0) return;
  const obj = {};
  for (const { id, cdnId, cdnVideoId } of entries) {
    obj[String(id)] = JSON.stringify({ cdn: cdnId, vid: String(cdnVideoId || id) });
  }
  await redis.hset(KEYS.VIDEO_CDN, obj);
}
export async function getVideoCdn(videoId) {
  const num = Number(videoId);
  // 1. Check per-video override hash first (supports HindiBF posts hosted on external/desimms CDN)
  const val = await redis.hget(KEYS.VIDEO_CDN, String(videoId)).catch(() => null);
  if (val) {
    try {
      const parsed = JSON.parse(val);
      return { cdnId: parsed.cdn, cdnVideoId: parsed.vid || String(videoId) };
    } catch {
      return { cdnId: val, cdnVideoId: String(videoId) };
    }
  }
  const s = await getSettings().catch(() => null);
  // 2. Check extra ranges (e.g. 10001-10852 -> hindibf 1-852, 2500-2779 -> desimms)
  if (s?.extraRanges) {
    for (const r of s.extraRanges) {
      if (num >= r.start && num <= r.end) {
        const offset = r.start >= 10000 ? 10000 : 0;
        const defaultCdn = r.start >= 10000 ? 'hindibf' : (s?.cdnId || 'desimms');
        return { cdnId: r.cdnId || defaultCdn, cdnVideoId: String(num - offset) };
      }
    }
  }
  // 3. Check primary range (1-1330 -> desimms)
  if (s && num >= s.start && num <= s.end) {
    return { cdnId: s.cdnId || 'desimms', cdnVideoId: String(num) };
  }
  return { cdnId: 'desimms', cdnVideoId: String(videoId) };
}

// EXTRA_THUMBS hash: stores base64 dataURL thumbnails for extra CDN videos
export async function saveExtraThumb(videoId, dataUrl) {
  await setThumbnail(videoId, dataUrl);
}
export async function getExtraThumb(videoId) {
  return await getThumbnail(videoId);
}
export async function saveExtraThumbBatch(entries) {
  if (!entries || entries.length === 0) return;
  const obj = {};
  for (const { id, thumb } of entries) if (thumb) obj[String(id)] = thumb;
  if (Object.keys(obj).length > 0) await redis.hset(KEYS.THUMBS, obj);
}

// EXTRA_CDNS list: array of { name, cdnBase, cdnId, start, end, count }
export async function getExtraCdnSources() {
  const data = await redis.get(KEYS.EXTRA_CDNS);
  if (!data) return [];
  try { return typeof data === 'string' ? JSON.parse(data) : data; } catch { return []; }
}
export async function saveExtraCdnSources(list) {
  await redis.set(KEYS.EXTRA_CDNS, JSON.stringify(list));
}

function parse(data) {
  if (!data) return null;
  let res = data;
  while (typeof res === 'string') {
    try {
      const next = JSON.parse(res);
      if (next === res) break;
      res = next;
    } catch {
      break;
    }
  }
  return res;
}

export async function getUsers() {
  const data = parse(await redis.get(KEYS.USERS));
  if (!data) { await redis.set(KEYS.USERS, JSON.stringify(DEFAULT_USERS)); return DEFAULT_USERS; }
  return data;
}
export async function saveUsers(users) {
  await redis.set(KEYS.USERS, JSON.stringify(users));
}
let cachedSettings = null;
let cachedSettingsExp = 0;
export function invalidateSettingsCache() {
  cachedSettings = null;
  cachedSettingsExp = 0;
}
export async function getSettings() {
  const now = Date.now();
  if (cachedSettings && now < cachedSettingsExp) return cachedSettings;
  const data = parse(await redis.get(KEYS.SETTINGS));
  const res = data || DEFAULT_SETTINGS;
  if (!data) await redis.set(KEYS.SETTINGS, JSON.stringify(DEFAULT_SETTINGS));
  cachedSettings = res;
  cachedSettingsExp = now + 15000; // 15s in-memory cache
  return res;
}
export async function getCurated() {
  const data = parse(await redis.get(KEYS.CURATED));
  if (!data) { await redis.set(KEYS.CURATED, JSON.stringify(DEFAULT_CURATED)); return DEFAULT_CURATED; }
  // Migrate: rename old 'latest' key to 'popular'
  if (data.latest !== undefined && data.popular === undefined) {
    data.popular = data.latest;
    delete data.latest;
    await redis.set(KEYS.CURATED, JSON.stringify(data));
  }
  if (!Array.isArray(data.premium)) {
    data.premium = [];
  }
  return data;
}
export async function recordVideoView(videoId) {
  try {
    await redis.zincrby(KEYS.VIEWS_LEADERBOARD, 1, String(videoId));
  } catch (e) {
    console.error('recordVideoView error:', e);
  }
}

export async function getTopWatchedVideos(limit = 10) {
  try {
    const raw = await redis.zrevrange(KEYS.VIEWS_LEADERBOARD, 0, limit - 1, 'WITHSCORES');
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const list = [];
    for (let i = 0; i < raw.length; i += 2) {
      list.push({ videoId: String(raw[i]), views: Number(raw[i + 1]) || 0 });
    }
    return list;
  } catch (e) {
    return [];
  }
}

function getDayKey(offsetDays = 0) {
  const d = new Date();
  if (offsetDays) d.setDate(d.getDate() - offsetDays);
  return `hwasi:visitors:${d.toISOString().slice(0, 10)}`;
}

export async function recordDailyVisitor(ip, ua = '') {
  try {
    let str = `${ip || '127.0.0.1'}|${ua.slice(0, 80)}`;
    let hash = 5381;
    for (let i = 0; i < str.length; i++) hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    const visitorId = Math.abs(hash).toString(36);

    const todayKey = getDayKey(0);
    await redis.sadd(todayKey, visitorId);
    await redis.expire(todayKey, 35 * 86400);
  } catch (e) {}
}

export async function getVisitorStats() {
  try {
    const todayCount = (await redis.scard(getDayKey(0)).catch(() => 0)) || 0;
    const weekKeys = Array.from({ length: 7 }, (_, i) => getDayKey(i));
    const monthKeys = Array.from({ length: 30 }, (_, i) => getDayKey(i));

    const weekCards = await Promise.all(weekKeys.slice(1).map(k => redis.scard(k).catch(() => 0)));
    const monthCards = await Promise.all(monthKeys.slice(7).map(k => redis.scard(k).catch(() => 0)));

    const weekSum = weekCards.reduce((acc, c) => acc + (Number(c) || 0), todayCount);
    const monthSum = monthCards.reduce((acc, c) => acc + (Number(c) || 0), weekSum);

    return {
      today: todayCount,
      week: weekSum,
      month: monthSum,
    };
  } catch (e) {
    return { today: 0, week: 0, month: 0 };
  }
}

export async function addHistory(entry) {
  await redis.lpush(KEYS.HISTORY, JSON.stringify(entry));
  await redis.ltrim(KEYS.HISTORY, 0, 9999); // keep last 10,000
}
export async function getHistory(limit = 10000) {
  const items = await redis.lrange(KEYS.HISTORY, 0, limit - 1);
  return items.map(i => parse(i) || i);
}

// ── Thumbnail storage (HASH: hwasi:thumbs → { id: base64 }) ─────────────────
export async function getThumbnailB64(id) {
  // Try new HASH format first, fall back to old STRING key
  let val = await redis.hget(KEYS.THUMBS, String(id));
  if (!val) val = await redis.get(`hwasi:thumb:${id}`).catch(() => null);
  if (!val) return null;
  if (typeof val === 'string' && val.startsWith('data:')) return val.split(',')[1] || null;
  return typeof val === 'string' ? val : null;
}
export async function getThumbnail(id) { return getThumbnailB64(id); }
export async function setThumbnail(id, dataUrl) {
  const b64 = typeof dataUrl === 'string' && dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  await redis.hset(KEYS.THUMBS, { [String(id)]: b64 });
}
export async function deleteThumbnail(id) {
  await redis.hdel(KEYS.THUMBS, String(id));
}
export async function getThumbnailIds() {
  return await redis.hkeys(KEYS.THUMBS);
}

// ── Premium subscriptions (HASH: hwasi:premium → { userId: JSON }) ─────────
export async function getPremium(userId) {
  const raw = await redis.hget(KEYS.PREMIUM, String(userId));
  if (!raw) return null;
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (data.expiresAt && new Date(data.expiresAt) < new Date()) {
    await redis.hdel(KEYS.PREMIUM, String(userId));
    return null;
  }
  return data;
}
export async function setPremium(userId, plan, days, addedBy = 'admin') {
  const existing = await getPremium(userId).catch(() => null);
  const baseMs = existing?.expiresAt && new Date(existing.expiresAt).getTime() > Date.now()
    ? new Date(existing.expiresAt).getTime()
    : Date.now();
  const expiresAt = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
  const rec = { plan, expiresAt, addedAt: new Date().toISOString(), addedBy, days };
  await redis.hset(KEYS.PREMIUM, { [String(userId)]: JSON.stringify(rec) });
}
export async function revokePremium(userId) {
  await redis.hdel(KEYS.PREMIUM, String(userId));
}
export async function getAllPremiumIds() {
  return await redis.hkeys(KEYS.PREMIUM);
}

// ── Daily view counts (HASH per day: hwasi:views:{date} → { trackingKey: count }) ─
function todayHashKey() {
  return `hwasi:views:${new Date().toISOString().slice(0, 10)}`;
}
export async function getViewCount(trackingKey) {
  const v = await redis.hget(todayHashKey(), trackingKey);
  return v ? Number(v) : 0;
}
export async function incrementViewCount(trackingKey) {
  const hashKey = todayHashKey();
  const env = getEnv();
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  // HINCRBY + EXPIRE on the whole day-hash (25h TTL)
  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([['HINCRBY', hashKey, trackingKey, '1'], ['EXPIRE', hashKey, 90000]]),
  });
  const results = await res.json();
  return results[0]?.result ?? 0;
}

// ── 24-Hour Rolling Watch Limits (CGNAT-Safe 2-of-3 Guest + User-ID Free Tracking) ──
const DAY_MS = 24 * 60 * 60 * 1000;

export function getClientIp(req) {
  const raw = req?.headers?.get?.('cf-connecting-ip')
    || req?.headers?.get?.('x-real-ip')
    || req?.headers?.get?.('x-forwarded-for')
    || '127.0.0.1';
  return String(raw).split(',')[0].trim() || '127.0.0.1';
}

export function hashKeyPart(str) {
  const clean = String(str || 'unknown').trim();
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = ((h2 << 5) + h2) ^ ch;
  }
  return (h1 >>> 0).toString(36) + '_' + (h2 >>> 0).toString(36);
}

function formatResetCountdown(resetAt) {
  const diff = Math.max(0, Number(resetAt || 0) - Date.now());
  const totalMins = Math.max(1, Math.ceil(diff / 60000));
  const hoursLeft = Math.floor(totalMins / 60);
  const minutesLeft = totalMins % 60;
  const resetLabel = hoursLeft > 0 ? `${hoursLeft}h ${minutesLeft}m` : `${minutesLeft}m`;
  return { hoursLeft: Math.max(1, Math.ceil(diff / 3600000)), minutesLeft, resetLabel };
}

async function readWatchBucket(key) {
  try {
    const raw = await redis.get(key);
    if (!raw) return { videos: [], resetAt: null };
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || !parsed.resetAt || Number(parsed.resetAt) <= Date.now()) {
      return { videos: [], resetAt: null };
    }
    return {
      videos: Array.isArray(parsed.videos) ? parsed.videos.map(Number).filter(n => !isNaN(n)) : [],
      resetAt: Number(parsed.resetAt),
    };
  } catch {
    return { videos: [], resetAt: null };
  }
}

async function writeWatchBucket(key, bucket) {
  const now = Date.now();
  const resetAt = bucket.resetAt && bucket.resetAt > now ? bucket.resetAt : (now + DAY_MS);
  const ttlSecs = Math.max(60, Math.min(86400, Math.ceil((resetAt - now) / 1000)));
  await redis.set(key, JSON.stringify({ videos: bucket.videos, resetAt }), { ex: ttlSecs });
  return resetAt;
}

// Track integer Upstash INCR + EXPIRE 86400 layer alongside video-set bucket for IP layer auditing
async function incrIpLayerCounter(ipHash) {
  try {
    const env = getEnv();
    const url = env.UPSTASH_REDIS_REST_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN;
    const key = `hwasi:guest:${ipHash}`;
    const res = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', key], ['EXPIRE', key, 86400, 'NX']]),
    });
    const out = await res.json().catch(() => []);
    return Number(out?.[0]?.result) || 1;
  } catch {
    return 1;
  }
}

export async function getWatchLimitConfig() {
  try {
    const [rawUserLim, rawGuestLim, rawMsg] = await Promise.all([
      redis.get('hwasi:watch_limit'),
      redis.get('hwasi:guest_watch_limit'),
      redis.get('hwasi:watch_limit_msg'),
    ]);
    return {
      userLimit: rawUserLim ? Math.max(1, Math.min(999, Number(rawUserLim))) : 5,
      guestLimit: rawGuestLim ? Math.max(1, Math.min(999, Number(rawGuestLim))) : 2,
      limitMsg: rawMsg || '',
    };
  } catch {
    return { userLimit: 5, guestLimit: 2, limitMsg: '' };
  }
}

// Compute effective daily limit for a logged-in user (base 5, upgrades to 10 once 2 referred friends hit 5/5 if referralsEnabled!)
export async function getEffectiveUserLimit(userId, baseLimit = 5) {
  try {
    const st = await getSettings().catch(() => null);
    if (st?.referralsEnabled !== true) {
      return { limit: baseLimit, referralBonus: false, qualifiedCount: 0, referralsEnabled: false };
    }
    const raw = await redis.hget('hwasi:referrals_meta', String(userId));
    if (!raw) return { limit: baseLimit, referralBonus: false, qualifiedCount: 0, referralsEnabled: true };
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const qualifiedCount = Array.isArray(parsed.qualifiedIds) ? parsed.qualifiedIds.length : 0;
    const bonusUnlocked = qualifiedCount >= 2;
    return {
      limit: bonusUnlocked ? Math.max(10, baseLimit) : baseLimit,
      referralBonus: bonusUnlocked,
      qualifiedCount,
      referralsEnabled: true,
    };
  } catch {
    return { limit: baseLimit, referralBonus: false, qualifiedCount: 0, referralsEnabled: false };
  }
}

// Helper for 2-of-3 layered Guest identification (CGNAT safe!)
async function evaluateGuestLayers({ ip, guestCookieId, fingerprint, guestLimit }) {
  const ipHash = hashKeyPart(ip);
  const ipKey = `hwasi:guest:ip:${ipHash}`;
  const ckKey = guestCookieId ? `hwasi:guest:ck:${hashKeyPart(guestCookieId)}` : null;
  const fpKey = fingerprint ? `hwasi:guest:fp:${hashKeyPart(fingerprint)}` : null;

  const bonusCkKey = guestCookieId ? `hwasi:wl:bonus:guest:ck:${hashKeyPart(guestCookieId)}` : null;
  const bonusFpKey = fingerprint ? `hwasi:wl:bonus:guest:fp:${hashKeyPart(fingerprint)}` : null;
  const bonusIpKey = `hwasi:wl:bonus:guest:ip:${ipHash}`;

  const [ipBucket, ckBucket, fpBucket, rawBonusCk, rawBonusFp, rawBonusIp] = await Promise.all([
    readWatchBucket(ipKey),
    ckKey ? readWatchBucket(ckKey) : Promise.resolve({ videos: [], resetAt: null }),
    fpKey ? readWatchBucket(fpKey) : Promise.resolve({ videos: [], resetAt: null }),
    bonusCkKey ? redis.get(bonusCkKey).catch(() => null) : Promise.resolve(null),
    bonusFpKey ? redis.get(bonusFpKey).catch(() => null) : Promise.resolve(null),
    redis.get(bonusIpKey).catch(() => null),
  ]);

  const bonusGranted = Number(rawBonusCk || 0) > 0 || Number(rawBonusFp || 0) > 0 || (!guestCookieId && !fingerprint && Number(rawBonusIp || 0) > 0);
  const effectiveGuestLimit = guestLimit + (bonusGranted ? 2 : 0);

  // Count how many of the 3 layers report >= effectiveGuestLimit watches (or match)
  const ipMatched = ipBucket.videos.length >= effectiveGuestLimit;
  const ckMatched = ckBucket.videos.length >= effectiveGuestLimit;
  const fpMatched = fpBucket.videos.length >= effectiveGuestLimit;
  // Security guard: if client sends NO fingerprint AND NO cookie (e.g. direct curl), IP exhaustion counts as 2 signals
  const noClientSignal = !guestCookieId && !fingerprint;
  const matchedSignals = (ipMatched ? 1 : 0) + (ckMatched ? 1 : 0) + (fpMatched ? 1 : 0) + (noClientSignal && ipMatched ? 1 : 0);

  const isExhausted = matchedSignals >= 2;

  // Estimate remaining for UI cleanly based on reliable device layers (cookie/fingerprint), or IP if 2-of-3 exhausted
  const deviceUsed = Math.max(ckBucket.videos.length, fpBucket.videos.length);
  const effectiveUsed = isExhausted ? Math.max(effectiveGuestLimit, deviceUsed) : deviceUsed;
  const resetCandidates = [ckBucket.resetAt, fpBucket.resetAt, isExhausted ? ipBucket.resetAt : null].filter(Boolean);
  const activeResetAt = resetCandidates.length > 0 ? Math.min(...resetCandidates) : (Date.now() + DAY_MS);

  return {
    ipKey,
    ckKey,
    fpKey,
    ipHash,
    ipBucket,
    ckBucket,
    fpBucket,
    isExhausted,
    matchedSignals,
    effectiveUsed,
    effectiveGuestLimit,
    adBonusGranted: bonusGranted,
    activeResetAt,
  };
}

export async function getWatchWindowStatus({ session, ip, guestCookieId = null, fingerprint = null }) {
  const cfg = await getWatchLimitConfig();

  if (!session) {
    const layers = await evaluateGuestLayers({ ip, guestCookieId, fingerprint, guestLimit: cfg.guestLimit });
    const countdown = layers.effectiveUsed > 0
      ? formatResetCountdown(layers.activeResetAt)
      : { hoursLeft: 24, minutesLeft: 0, resetLabel: '24h 0m' };
    return {
      isGuest: true,
      limit: layers.effectiveGuestLimit,
      baseLimit: cfg.guestLimit,
      guestLimit: layers.effectiveGuestLimit,
      userLimit: cfg.userLimit,
      adBonusGranted: layers.adBonusGranted,
      count: layers.effectiveUsed,
      viewsToday: layers.effectiveUsed,
      remaining: Math.max(0, layers.effectiveGuestLimit - layers.effectiveUsed),
      resetAt: layers.effectiveUsed > 0 ? layers.activeResetAt : null,
      ...countdown,
      limitMsg: cfg.limitMsg,
    };
  }

  // Logged-in Free User: strictly by User ID (so VPNs don't bypass AND Jio CGNAT never blocks other users!)
  const userId = String(session.sub || session.username);
  const userKey = `hwasi:wl:user:${userId}`;
  const bonusKey = `hwasi:wl:bonus:user:${userId}`;
  const [userBucket, eff, rawBonus] = await Promise.all([
    readWatchBucket(userKey),
    getEffectiveUserLimit(userId, cfg.userLimit),
    redis.get(bonusKey).catch(() => null),
  ]);
  const adBonusGranted = Number(rawBonus || 0) > 0;
  const totalUserLimit = eff.limit + (adBonusGranted ? 2 : 0);
  const used = userBucket.videos.length;
  const activeResetAt = userBucket.resetAt || (Date.now() + DAY_MS);
  const countdown = used > 0 ? formatResetCountdown(activeResetAt) : { hoursLeft: 24, minutesLeft: 0, resetLabel: '24h 0m' };
  return {
    isGuest: false,
    limit: totalUserLimit,
    baseLimit: eff.limit,
    guestLimit: cfg.guestLimit,
    userLimit: totalUserLimit,
    adBonusGranted,
    referralBonus: eff.referralBonus,
    qualifiedReferrals: eff.qualifiedCount,
    count: used,
    viewsToday: used,
    remaining: Math.max(0, totalUserLimit - used),
    resetAt: used > 0 ? activeResetAt : null,
    ...countdown,
    limitMsg: cfg.limitMsg,
  };
}

export async function consumeWatchLimit({ session, ip, videoId, guestCookieId = null, fingerprint = null }) {
  const vidNum = Number(videoId);
  const cfg = await getWatchLimitConfig();

  if (!session) {
    const layers = await evaluateGuestLayers({ ip, guestCookieId, fingerprint, guestLimit: cfg.guestLimit });
    const gLim = layers.effectiveGuestLimit;

    // Strict hard-block: once limit is hit, NO video (even copied/previously watched URL) may play!
    if (layers.isExhausted) {
      const countdown = formatResetCountdown(layers.activeResetAt);
      return {
        allowed: false,
        code: 'GUEST_LIMIT_REACHED',
        isGuest: true,
        limit: gLim,
        guestLimit: gLim,
        userLimit: cfg.userLimit,
        adBonusGranted: layers.adBonusGranted,
        count: gLim,
        viewsToday: gLim,
        remaining: 0,
        resetAt: layers.activeResetAt,
        ...countdown,
        msg: `You've watched ${gLim}/${gLim} free guest videos in the last 24h. Login or create a FREE account to get ${cfg.userLimit} daily videos!`,
      };
    }

    // While still under limit, re-opening an already-started video does not double-charge a slot
    const deviceUnlockedSet = new Set([...layers.ckBucket.videos, ...layers.fpBucket.videos]);
    if (deviceUnlockedSet.has(vidNum)) {
      const countdown = formatResetCountdown(layers.activeResetAt);
      return {
        allowed: true,
        alreadyWatched: true,
        isGuest: true,
        limit: gLim,
        guestLimit: gLim,
        userLimit: cfg.userLimit,
        adBonusGranted: layers.adBonusGranted,
        count: layers.effectiveUsed,
        viewsToday: layers.effectiveUsed,
        remaining: Math.max(0, gLim - layers.effectiveUsed),
        resetAt: layers.activeResetAt,
        ...countdown,
      };
    }

    // Consume 1 guest watch across all active layers (IP + Cookie + Fingerprint) with EXPIRE 86400
    const nextIp = layers.ipBucket.videos.includes(vidNum) ? layers.ipBucket.videos : [...layers.ipBucket.videos, vidNum];
    const writes = [
      writeWatchBucket(layers.ipKey, { videos: nextIp, resetAt: layers.ipBucket.resetAt }),
      incrIpLayerCounter(layers.ipHash),
    ];
    let newUsed = layers.effectiveUsed + 1;
    if (layers.ckKey) {
      const nextCk = layers.ckBucket.videos.includes(vidNum) ? layers.ckBucket.videos : [...layers.ckBucket.videos, vidNum];
      writes.push(writeWatchBucket(layers.ckKey, { videos: nextCk, resetAt: layers.ckBucket.resetAt }));
      newUsed = Math.max(newUsed, nextCk.length);
    }
    if (layers.fpKey) {
      const nextFp = layers.fpBucket.videos.includes(vidNum) ? layers.fpBucket.videos : [...layers.fpBucket.videos, vidNum];
      writes.push(writeWatchBucket(layers.fpKey, { videos: nextFp, resetAt: layers.fpBucket.resetAt }));
      newUsed = Math.max(newUsed, nextFp.length);
    }

    const writeResults = await Promise.all(writes);
    const savedResetAt = Number(writeResults[0]) || (Date.now() + DAY_MS);
    const countdown = formatResetCountdown(savedResetAt);
    return {
      allowed: true,
      isGuest: true,
      limit: gLim,
      guestLimit: gLim,
      userLimit: cfg.userLimit,
      adBonusGranted: layers.adBonusGranted,
      count: Math.min(gLim, newUsed),
      viewsToday: Math.min(gLim, newUsed),
      remaining: Math.max(0, gLim - newUsed),
      resetAt: savedResetAt,
      ...countdown,
    };
  }

  // Logged-in Free User — count strictly by User ID (VPN-proof AND CGNAT-safe!)
  const userId = String(session.sub || session.username);
  const userKey = `hwasi:wl:user:${userId}`;
  const bonusKey = `hwasi:wl:bonus:user:${userId}`;
  const [userBucket, eff, rawBonus] = await Promise.all([
    readWatchBucket(userKey),
    getEffectiveUserLimit(userId, cfg.userLimit),
    redis.get(bonusKey).catch(() => null),
  ]);
  const adBonusGranted = Number(rawBonus || 0) > 0;
  const userLimit = eff.limit + (adBonusGranted ? 2 : 0);
  const activeResetAt = userBucket.resetAt || (Date.now() + DAY_MS);

  // Strict hard-block: once limit is hit, NO video (even copied/previously watched URL) may play!
  if (userBucket.videos.length >= userLimit) {
    const countdown = formatResetCountdown(activeResetAt);
    return {
      allowed: false,
      code: 'LIMIT_REACHED',
      isGuest: false,
      limit: userLimit,
      adBonusGranted,
      referralBonus: eff.referralBonus,
      qualifiedReferrals: eff.qualifiedCount,
      count: userBucket.videos.length,
      viewsToday: userBucket.videos.length,
      remaining: 0,
      resetAt: activeResetAt,
      ...countdown,
      limitMsg: cfg.limitMsg,
    };
  }

  if (userBucket.videos.includes(vidNum)) {
    const countdown = formatResetCountdown(activeResetAt);
    return {
      allowed: true,
      alreadyWatched: true,
      isGuest: false,
      limit: userLimit,
      adBonusGranted,
      referralBonus: eff.referralBonus,
      qualifiedReferrals: eff.qualifiedCount,
      count: userBucket.videos.length,
      viewsToday: userBucket.videos.length,
      remaining: Math.max(0, userLimit - userBucket.videos.length),
      resetAt: activeResetAt,
      ...countdown,
    };
  }

  const nextUserVideos = [...userBucket.videos, vidNum];
  const savedResetAt = await writeWatchBucket(userKey, { videos: nextUserVideos, resetAt: userBucket.resetAt });
  const newCount = nextUserVideos.length;

  // Referral Qualification Check: when a referred user reaches 5 watches (hits base limit 5/5), qualify them for their referrer!
  if (newCount >= 5) {
    checkAndQualifyReferral(userId).catch(() => {});
  }

  const countdown = formatResetCountdown(savedResetAt);
  return {
    allowed: true,
    isGuest: false,
    limit: userLimit,
    adBonusGranted,
    referralBonus: eff.referralBonus,
    qualifiedReferrals: eff.qualifiedCount,
    count: newCount,
    viewsToday: newCount,
    remaining: Math.max(0, userLimit - newCount),
    resetAt: savedResetAt,
    ...countdown,
  };
}

// Grant +2 extra free videos once per 24h window when guest or free user completes a rewarded ad
export async function grantAdWatchBonus({ session, ip, guestCookieId = null, fingerprint = null }) {
  if (session) {
    const userId = String(session.sub || session.username);
    const bonusKey = `hwasi:wl:bonus:user:${userId}`;
    const existing = await redis.get(bonusKey).catch(() => null);
    if (Number(existing || 0) > 0) {
      const status = await getWatchWindowStatus({ session, ip, guestCookieId, fingerprint });
      return { ok: false, alreadyClaimed: true, ...status };
    }
    await redis.set(bonusKey, '2', { ex: 86400 });
    const status = await getWatchWindowStatus({ session, ip, guestCookieId, fingerprint });
    return { ok: true, granted: 2, ...status };
  }

  const ipHash = hashKeyPart(ip);
  const bonusCkKey = guestCookieId ? `hwasi:wl:bonus:guest:ck:${hashKeyPart(guestCookieId)}` : null;
  const bonusFpKey = fingerprint ? `hwasi:wl:bonus:guest:fp:${hashKeyPart(fingerprint)}` : null;
  const bonusIpKey = `hwasi:wl:bonus:guest:ip:${ipHash}`;

  const [exCk, exFp] = await Promise.all([
    bonusCkKey ? redis.get(bonusCkKey).catch(() => null) : Promise.resolve(null),
    bonusFpKey ? redis.get(bonusFpKey).catch(() => null) : Promise.resolve(null),
  ]);
  if (Number(exCk || 0) > 0 || Number(exFp || 0) > 0) {
    const status = await getWatchWindowStatus({ session: null, ip, guestCookieId, fingerprint });
    return { ok: false, alreadyClaimed: true, ...status };
  }

  const writes = [redis.set(bonusIpKey, '2', { ex: 86400 })];
  if (bonusCkKey) writes.push(redis.set(bonusCkKey, '2', { ex: 86400 }));
  if (bonusFpKey) writes.push(redis.set(bonusFpKey, '2', { ex: 86400 }));
  await Promise.all(writes);
  const status = await getWatchWindowStatus({ session: null, ip, guestCookieId, fingerprint });
  return { ok: true, granted: 2, ...status };
}

// ── Referral System (2 friends reach 5/5 watches -> 10 daily video limit!) ─────
export function getReferralCodeForUser(userId) {
  return 'DH' + hashKeyPart(String(userId)).replace('_', '').toUpperCase().slice(0, 6);
}

export async function ensureUserReferralCode(userId, username = '') {
  const code = getReferralCodeForUser(userId);
  await redis.hset('hwasi:ref_codes', { [code]: String(userId) }).catch(() => {});
  const rawMeta = await redis.hget('hwasi:referrals_meta', String(userId)).catch(() => null);
  let meta = { code, referredIds: [], qualifiedIds: [] };
  if (rawMeta) {
    try {
      const parsed = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
      meta = { code, referredIds: parsed.referredIds || [], qualifiedIds: parsed.qualifiedIds || [] };
    } catch {}
  } else {
    await redis.hset('hwasi:referrals_meta', { [String(userId)]: JSON.stringify({ ...meta, username }) }).catch(() => {});
  }
  return meta;
}

export async function linkReferredUser(newUserId, rawCode, newUsername = '') {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return null;
  const referrerId = await redis.hget('hwasi:ref_codes', code).catch(() => null);
  if (!referrerId || String(referrerId) === String(newUserId)) return null;

  await redis.hset('hwasi:referred_by', { [String(newUserId)]: String(referrerId) }).catch(() => {});
  const rawMeta = await redis.hget('hwasi:referrals_meta', String(referrerId)).catch(() => null);
  let meta = { code, referredIds: [], qualifiedIds: [] };
  if (rawMeta) {
    try { meta = { ...meta, ...(typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta) }; } catch {}
  }
  if (!meta.referredIds.some((x) => String(x.id || x) === String(newUserId))) {
    meta.referredIds.push({ id: String(newUserId), username: newUsername || 'user', joinedAt: new Date().toISOString() });
    await redis.hset('hwasi:referrals_meta', { [String(referrerId)]: JSON.stringify(meta) }).catch(() => {});
  }
  return String(referrerId);
}

export async function checkAndQualifyReferral(userId) {
  const st = await getSettings().catch(() => null);
  if (st?.referralsEnabled !== true) return false;
  const referrerId = await redis.hget('hwasi:referred_by', String(userId)).catch(() => null);
  if (!referrerId) return false;
  const rawMeta = await redis.hget('hwasi:referrals_meta', String(referrerId)).catch(() => null);
  let meta = { code: getReferralCodeForUser(referrerId), referredIds: [], qualifiedIds: [] };
  if (rawMeta) {
    try { meta = { ...meta, ...(typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta) }; } catch {}
  }
  if (!Array.isArray(meta.qualifiedIds)) meta.qualifiedIds = [];
  if (!meta.qualifiedIds.includes(String(userId))) {
    meta.qualifiedIds.push(String(userId));
    await redis.hset('hwasi:referrals_meta', { [String(referrerId)]: JSON.stringify(meta) });
    return true;
  }
  return false;
}

// ── 7-Day Login Streak Bonus (7 days in a row = 1 day Free VIP Premium!) ───────
function getIstDateStr(offsetDays = 0) {
  const istMs = Date.now() + (5.5 * 3600 * 1000) + (offsetDays * 86400 * 1000);
  return new Date(istMs).toISOString().slice(0, 10);
}

export async function grantBonusPremiumDays(userId, days, reason = 'bonus') {
  const existing = await getPremium(userId).catch(() => null);
  const baseMs = existing?.expiresAt && new Date(existing.expiresAt).getTime() > Date.now()
    ? new Date(existing.expiresAt).getTime()
    : Date.now();
  const expiresAt = new Date(baseMs + days * 86400 * 1000).toISOString();
  const rec = {
    plan: existing?.plan || 'streak_vip',
    expiresAt,
    addedAt: existing?.addedAt || new Date().toISOString(),
    addedBy: reason,
    days: (Number(existing?.days) || 0) + days,
  };
  await redis.hset(KEYS.PREMIUM, { [String(userId)]: JSON.stringify(rec) });
  return rec;
}

export async function getUserStreakStatus(userId) {
  const raw = await redis.hget('hwasi:streaks', String(userId)).catch(() => null);
  const today = getIstDateStr(0);
  const yesterday = getIstDateStr(-1);
  if (!raw) return { streak: 0, lastDate: null, totalRewards: 0, checkedInToday: false };
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const isBroken = data.lastDate && data.lastDate !== today && data.lastDate !== yesterday;
    return {
      streak: isBroken ? 0 : (Number(data.streak) || 0),
      lastDate: data.lastDate || null,
      totalRewards: Number(data.totalRewards) || 0,
      lastRewardAt: data.lastRewardAt || null,
      checkedInToday: data.lastDate === today,
    };
  } catch {
    return { streak: 0, lastDate: null, totalRewards: 0, checkedInToday: false };
  }
}

export async function recordDailyLoginStreak(userId) {
  const today = getIstDateStr(0);
  const yesterday = getIstDateStr(-1);
  const raw = await redis.hget('hwasi:streaks', String(userId)).catch(() => null);
  let cur = { streak: 0, lastDate: null, totalRewards: 0, lastRewardAt: null };
  if (raw) {
    try { cur = { ...cur, ...(typeof raw === 'string' ? JSON.parse(raw) : raw) }; } catch {}
  }

  if (cur.lastDate === today) {
    return { ...cur, checkedInToday: true, justUnlockedVip: false };
  }

  let nextStreak = cur.lastDate === yesterday ? (Number(cur.streak) || 0) + 1 : 1;
  let justUnlockedVip = false;

  if (nextStreak >= 7) {
    await grantBonusPremiumDays(userId, 1, 'streak_7d');
    justUnlockedVip = true;
    cur.totalRewards = (Number(cur.totalRewards) || 0) + 1;
    cur.lastRewardAt = new Date().toISOString();
    nextStreak = 7; // Display 7/7 today; resets cleanly to Day 1 tomorrow
  }

  const updated = {
    streak: nextStreak,
    lastDate: today,
    totalRewards: cur.totalRewards,
    lastRewardAt: cur.lastRewardAt,
  };
  await redis.hset('hwasi:streaks', { [String(userId)]: JSON.stringify(updated) });
  return { ...updated, checkedInToday: true, justUnlockedVip };
}

export const PLANS = {
  trial: { label: 'Trial Pass', price: 59,  days: 7,   color: '#ec4899', originalPrice: 99 },
  basic: { label: 'Basic',      price: 100, days: 20,  color: '#7c3aed', originalPrice: 200 },
  plus:  { label: 'Plus',       price: 300, days: 90,  color: '#0ea5e9', originalPrice: 500 },
  pro:   { label: 'Pro',        price: 599, days: 730, color: '#f59e0b', originalPrice: 999 },
};

// ── Bookmarks (HASH: hwasi:bookmarks → { userId: JSON([ids]) }) ─────────────
export async function getBookmarks(userId) {
  const raw = await redis.hget(KEYS.BOOKMARKS, String(userId));
  if (!raw) return [];
  try { return (typeof raw === 'string' ? JSON.parse(raw) : raw).map(Number); } catch { return []; }
}
export async function addBookmark(userId, videoId) {
  const ids = await getBookmarks(userId);
  const vid = Number(videoId);
  if (!ids.includes(vid)) ids.push(vid);
  await redis.hset(KEYS.BOOKMARKS, { [String(userId)]: JSON.stringify(ids) });
}
export async function removeBookmark(userId, videoId) {
  const ids = await getBookmarks(userId);
  const filtered = ids.filter(id => id !== Number(videoId));
  await redis.hset(KEYS.BOOKMARKS, { [String(userId)]: JSON.stringify(filtered) });
}

// ── Reports ───────────────────────────────────────────────────────────────────
// hwasi:reports:{videoId} → LIST of JSON { userId, username, reason, timestamp }
export async function addReport(videoId, userId, username, reason) {
  const entry = JSON.stringify({ userId, username, reason, timestamp: new Date().toISOString() });
  await redis.lpush(`hwasi:reports:${videoId}`, entry);
  await redis.sadd('hwasi:reports:index', String(videoId));
}
export async function getReports(videoId) {
  const items = await redis.lrange(`hwasi:reports:${videoId}`, 0, 49);
  return (items || []).map(i => { try { return JSON.parse(i); } catch { return i; } });
}
export async function getAllReportedIds() {
  return await redis.smembers('hwasi:reports:index');
}
export async function clearReport(videoId) {
  await redis.del(`hwasi:reports:${videoId}`);
  await redis.srem('hwasi:reports:index', String(videoId));
}

// ── Deleted Videos Audit Log ──────────────────────────────────────────────────
// hwasi:deleted → LIST of JSON { id, deletedBy, role, reason, timestamp }
export async function logDeletedVideo(id, deletedBy, role, reason) {
  const entry = JSON.stringify({ id, deletedBy, role, reason, timestamp: new Date().toISOString() });
  await redis.lpush('hwasi:deleted', entry);
  await redis.ltrim('hwasi:deleted', 0, 999);
  await redis.sadd('hwasi:deleted:index', String(id));
}
export async function getDeletedVideos(limit = 100) {
  const items = await redis.lrange('hwasi:deleted', 0, limit - 1);
  return (items || []).map(i => { try { return JSON.parse(i); } catch { return i; } });
}
export async function isVideoDeleted(id) {
  const members = await redis.smembers('hwasi:deleted:index');
  return (members || []).includes(String(id));
}

// ── Registered Users ──────────────────────────────────────────────────────────
// hwasi:regusers → JSON array of { id, username, email, passwordHash, role, displayName, avatar, createdAt }
export async function getRegUsers() {
  const data = await redis.get('hwasi:regusers');
  if (!data) return [];
  try { return JSON.parse(data); } catch { return []; }
}
export async function saveRegUsers(users) {
  await redis.set('hwasi:regusers', JSON.stringify(users));
}

// ── Pending Users (registration approval queue) ────────────────────────────────
// hwasi:pending_users → JSON array of { id, username, email, passwordHash, displayName, avatar, createdAt }
export async function getPendingUsers() {
  const data = await redis.get('hwasi:pending_users');
  if (!data) return [];
  try { return JSON.parse(data); } catch { return []; }
}
export async function savePendingUsers(users) {
  await redis.set('hwasi:pending_users', JSON.stringify(users));
}

// ── Registration Approval Toggle ───────────────────────────────────────────────
// hwasi:reg_approval → '1' = ON (require approval), '0' = OFF (open)
export async function getRegApprovalRequired() {
  const v = await redis.get('hwasi:reg_approval');
  return v === '1';
}
export async function setRegApprovalRequired(on) {
  await redis.set('hwasi:reg_approval', on ? '1' : '0');
}

// ── Subscription Requests (advisor → admin) ────────────────────────────────────
// hwasi:sub_requests → JSON array of { id, requestedFor, requestedForDisplay, requestedBy, plan, days, status, timestamp }
export async function getSubRequests() {
  const data = await redis.get('hwasi:sub_requests');
  if (!data) return [];
  try { return JSON.parse(data); } catch { return []; }
}
export async function saveSubRequests(requests) {
  await redis.set('hwasi:sub_requests', JSON.stringify(requests));
}
export async function addSubRequest(entry) {
  const requests = await getSubRequests();
  requests.unshift({ ...entry, id: 'sreq_' + Date.now().toString(36), status: 'pending', timestamp: new Date().toISOString() });
  await saveSubRequests(requests.slice(0, 200));
}

// ── Video Titles (admin/advisor can label any video) ───────────────────────────
// hwasi:video_titles → JSON object { "123": "My Custom Title", ... }
let cachedTitles = null;
let cachedTitlesExp = 0;
export async function getVideoTitles() {
  const now = Date.now();
  if (cachedTitles && now < cachedTitlesExp) return cachedTitles;
  const data = await redis.get('hwasi:video_titles');
  let res = {};
  if (data) {
    try { res = typeof data === 'string' ? JSON.parse(data) : data; while (typeof res === 'string') { res = JSON.parse(res); } } catch { res = {}; }
  }
  cachedTitles = res;
  cachedTitlesExp = now + 20000; // 20s in-memory cache
  return res;
}
export async function setVideoTitle(id, title) {
  cachedTitles = null;
  const titles = await getVideoTitles();
  if (title === null || title === '') {
    delete titles[String(id)];
  } else {
    titles[String(id)] = title.trim().slice(0, 250);
  }
  await redis.set('hwasi:video_titles', JSON.stringify(titles));
  return titles;
}
export async function setVideoTitlesBatch(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  cachedTitles = null;
  const titles = await getVideoTitles();
  for (const { id, title } of entries) {
    const k = String(id);
    if (title === null || title === '') delete titles[k];
    else titles[k] = String(title).trim().slice(0, 250);
  }
  await redis.set('hwasi:video_titles', JSON.stringify(titles));
  cachedTitles = titles;
  cachedTitlesExp = Date.now() + 20000;
  return titles;
}

// ── Active Sessions (online presence) ─────────────────────────────────────────
// hwasi:active_sessions → JSON object { userId: { username, displayName, email, role, lastSeen } }
const IDLE_MS = 15 * 60 * 1000; // 15 minutes

export async function getActiveSessions() {
  const data = await redis.get('hwasi:active_sessions');
  if (!data) return {};
  try { return typeof data === 'string' ? JSON.parse(data) : data; } catch { return {}; }
}

export async function updateSession(userId, sessionData) {
  const sessions = await getActiveSessions();
  sessions[String(userId)] = { ...sessionData, lastSeen: new Date().toISOString() };
  await redis.set('hwasi:active_sessions', JSON.stringify(sessions));
}

export async function removeSession(userId) {
  const sessions = await getActiveSessions();
  delete sessions[String(userId)];
  await redis.set('hwasi:active_sessions', JSON.stringify(sessions));
}

export async function getOnlineUsers() {
  const sessions = await getActiveSessions();
  const now = Date.now();
  return Object.values(sessions).filter(s => s?.lastSeen && (now - new Date(s.lastSeen).getTime()) < IDLE_MS);
}

// ── Plans config (admin can edit pricing/duration) ────────────────────────────
// hwasi:plans → JSON with plan details
export const DEFAULT_PLANS = {
  trial: { id:'trial', label:'Trial Pass', price:59,  originalPrice:99,  days:7,   icon:'🔥', color:'#ec4899', features:['Unlimited videos for 7 days','HD streaming up to 1080p','Zero Ads + All 60% VIP clips','Download videos offline'] },
  basic: { id:'basic', label:'Basic',      price:100, originalPrice:200, days:20,  icon:'⚡', color:'#7c3aed', features:['Unlimited videos','HD streaming','Download access','Watch history'] },
  plus:  { id:'plus',  label:'Plus',       price:300, originalPrice:500, days:90,  icon:'🚀', color:'#0ea5e9', popular:true, features:['Everything in Basic','90 days access','Priority support','Early access features'] },
  pro:   { id:'pro',   label:'Pro',        price:599, originalPrice:999, days:730, icon:'👑', color:'#f59e0b', features:['Everything in Plus','2 years access','Lifetime updates','VIP support'] },
};
export async function getPlans() {
  const data = await redis.get('hwasi:plans');
  if (!data) return DEFAULT_PLANS;
  try {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (parsed && !parsed.trial) {
      return { trial: DEFAULT_PLANS.trial, ...parsed };
    }
    return parsed || DEFAULT_PLANS;
  } catch { return DEFAULT_PLANS; }
}
export async function savePlans(plans) {
  await redis.set('hwasi:plans', JSON.stringify(plans));
}

// ── Device fingerprint tracking ──────────────────────────────────────────────
// hwasi:devices → JSON object { userId: { fingerprints: [], flagged: bool, blocked: bool } }
export async function getDeviceData() {
  const data = await redis.get('hwasi:devices');
  if (!data) return {};
  try { return typeof data === 'string' ? JSON.parse(data) : data; } catch { return {}; }
}
export async function saveDeviceData(data) {
  await redis.set('hwasi:devices', JSON.stringify(data));
}
export async function recordDevice(userId, fingerprint, username, displayName, deviceLabel) {
  const data = await getDeviceData();
  const entry = data[String(userId)] || { devices: {}, flagged: false, blocked: false, username, displayName };
  
  // Migrate old array format to new object format
  if (Array.isArray(entry.fingerprints)) {
    const migratedDevices = {};
    for (const fp of entry.fingerprints) migratedDevices[fp] = { label: 'Unknown Device', firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString() };
    entry.devices = migratedDevices;
    delete entry.fingerprints;
  }
  if (!entry.devices) entry.devices = {};

  const now = new Date().toISOString();
  if (!entry.devices[fingerprint]) {
    entry.devices[fingerprint] = { label: deviceLabel || 'Unknown Device', firstSeen: now, lastSeen: now };
  } else {
    entry.devices[fingerprint].lastSeen = now;
    if (deviceLabel) entry.devices[fingerprint].label = deviceLabel;
  }
  entry.username    = username;
  entry.displayName = displayName;

  // Flag if more than 3 unique hardware devices (1 phone + 1 PC + 1 more = normal use is 2, flag at 4+)
  const deviceCount = Object.keys(entry.devices).length;
  if (deviceCount > 3) entry.flagged = true;

  data[String(userId)] = entry;
  await saveDeviceData(data);
  return entry;
}
export async function clearDevice(userId, fingerprint) {
  const data = await getDeviceData();
  const entry = data[String(userId)];
  if (!entry || !entry.devices) return;
  delete entry.devices[fingerprint];
  // Recalculate flagged status
  const deviceCount = Object.keys(entry.devices).length;
  if (deviceCount <= 3) entry.flagged = false;
  data[String(userId)] = entry;
  await saveDeviceData(data);
}
export async function clearAllDevices(userId) {
  const data = await getDeviceData();
  if (data[String(userId)]) {
    data[String(userId)].devices = {};
    data[String(userId)].flagged = false;
  }
  await saveDeviceData(data);
}

// Completely remove a user's row from device tracking (for deleted accounts)
export async function removeUserFromDevices(userId) {
  const data = await getDeviceData();
  delete data[String(userId)];
  await saveDeviceData(data);
}

export async function setUserBlocked(userId, blocked, reason) {
  const data = await getDeviceData();
  if (!data[String(userId)]) data[String(userId)] = { devices: {}, flagged: false, blocked, username: '', displayName: '' };
  data[String(userId)].blocked = blocked;
  if (blocked && reason) data[String(userId)].blockReason = reason;
  if (!blocked) { data[String(userId)].flagged = false; delete data[String(userId)].blockReason; }
  await saveDeviceData(data);
}
export async function isUserBlocked(userId) {
  const data = await getDeviceData();
  return data[String(userId)]?.blocked === true;
}
export async function getBlockReason(userId) {
  const data = await getDeviceData();
  return data[String(userId)]?.blockReason || null;
}
