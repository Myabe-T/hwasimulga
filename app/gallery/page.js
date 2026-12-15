'use client';
import { secureFetch, encodeVideoSlug, decodeVideoSlug } from '@/lib/crypto';
import { encodeVideoId } from '@/lib/videoToken';
import { isVideoPremiumLocked, isVideoAutoLocked } from '@/lib/premiumLock';
import { getLightFingerprint } from '@/lib/clientFp';
import Link from 'next/link';
import { useState, useEffect, useCallback, useRef } from 'react';
import styles from './gallery.module.css';
import CustomVideoPlayer from '@/components/CustomVideoPlayer';
import { ExoClickZone } from '@/components/ExoClickAds';
import SpritePreviewOverlay from '@/components/SpritePreviewOverlay';

function SaleCountdown() {
  const calc = () => {
    const n = Math.floor(Date.now() / 1000);
    const e = (n - 1704067200) % (34 * 3600);
    return (34 * 3600) - e;
  };
  const [secs, setSecs] = useState(calc);
  useEffect(() => {
    const id = setInterval(() => setSecs(calc()), 1000);
    return () => clearInterval(id);
  }, []);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return <>{`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`}</>;
}

function getPreviewCdnUrl(id) {
  return `/api/hwasi/preview/${id}`;
}

const PER_PAGE = 24;
const thumbSrc = (id) => Number(id) >= 10000
  ? `/api/hwasi/thumb-extra/${id}`    // hindibf extra-CDN thumbnails
  : `/api/hwasi/thumbnail/${id}`;      // main desimms CDN thumbnails

// Fallback title — shows something honest instead of fake wordplay
function videoTitle(id) { return `Video #${id}`; }

// Deterministic quality badge from ID
function videoQuality(id) { const n = Number(id); return n % 3 === 0 ? '1440P' : n % 2 === 0 ? '1080P' : '720P'; }
function qualityColor(q) { return q === '1440P' ? '#06b6d4' : q === '1080P' ? '#3b82f6' : '#10b981'; }

// Deterministic view count from ID
function viewCount(id) {
  const n = Number(id);
  const base = ((n * 1103515245 + 12345) & 0x7fffffff) % 50000;
  if (base > 10000) return (base / 1000).toFixed(1) + 'k';
  return String(base);
}

// Browser fingerprint for free tier (light hardware traits consistent across Incognito & browsers)
function getFingerprint() {
  return getLightFingerprint();
}

const REPORT_REASONS = ['inappropriate', 'duplicate', 'broken', 'spam', 'other'];
const GRADIENT_PLACEHOLDER = (id) => {
  const grads = ['linear-gradient(135deg,#1a0533,#2d1b69)', 'linear-gradient(135deg,#0d1b2a,#1b3a4b)', 'linear-gradient(135deg,#0f0f1a,#2a1040)', 'linear-gradient(135deg,#1a1a2e,#16213e)', 'linear-gradient(135deg,#0a0015,#1a0030)', 'linear-gradient(135deg,#0d0d1a,#1a2040)'];
  return grads[Number(id) % grads.length];
};

// ── TABS definition
const HOME_TABS = [
  { id: 'instaviral', label: 'Insta Viral', icon: '💎' },
  { id: 'trending', label: 'Trending', icon: '🔥' },
  { id: 'foryou', label: 'Full Collection', icon: '🎬' },
  { id: 'popular', label: 'Popular', icon: '📈' },
  { id: 'recent', label: 'Recent', icon: '🕐' },
];

export default function GalleryPage() {
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState({ start: 1, end: 1177, extraRanges: [{ start: 2500, end: 2560, cdnId: 'desimms' }, { start: 10001, end: 10818, cdnId: 'hindibf' }] });
  const [curated, setCurated] = useState({ trending: [], popular: [], instaviral: [] });
  const [curatedLoading, setCuratedLoading] = useState(true);
  const [myHistory, setMyHistory] = useState([]);
  const [allIds, setAllIds] = useState([]);
  const [thumbIds, setThumbIds] = useState(new Set());
  const [page, setPage] = useState(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const qp = parseInt(sp.get('page') || '1', 10);
      return !isNaN(qp) && qp > 0 ? qp - 1 : 0;
    }
    return 0;
  });
  const [curatedPage, setCuratedPage] = useState(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const qp = parseInt(sp.get('page') || '1', 10);
      return !isNaN(qp) && qp > 0 ? qp - 1 : 0;
    }
    return 0;
  });
  const [modal, setModal] = useState(null);
  const [activePreviewId, setActivePreviewId] = useState(null); // Single active preview across entire page
  const modalRef = useRef(null);
  const openModalRef = useRef(null);
  useEffect(() => { modalRef.current = modal; }, [modal]);
  const [view, setView] = useState('gallery'); // gallery | bookmarks | history
  const [homeTab, setHomeTab] = useState(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab')?.toLowerCase();
      if (['foryou', 'trending', 'popular', 'instaviral', 'recent'].includes(tabParam)) {
        return tabParam;
      }
    }
    return 'foryou';
  });
  const [viewStatus, setViewStatus] = useState(null);
  const [isPremium, setIsPremium] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [upgradeInfo, setUpgradeInfo] = useState(null);
  const [bookmarks, setBookmarks] = useState(new Set());
  const [reportModal, setReportModal] = useState(null); // videoId
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [premiumInfo, setPremiumInfo] = useState(null);
  const [deleteModal, setDeleteModal] = useState(null); // { id }
  const [deleteReason, setDeleteReason] = useState('duplicate');
  const [instaViralBlock, setInstaViralBlock] = useState(false);
  const [changePwdModal, setChangePwdModal] = useState(false);
  const [pwdForm, setPwdForm] = useState({ old: '', new: '', confirm: '' });
  const [pwdMsg, setPwdMsg] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [guestAuthModal, setGuestAuthModal] = useState(false);
  const [videoTitles, setVideoTitles] = useState({});
  const [editTitleModal, setEditTitleModal] = useState(null); // { id }
  const [editTitleInput, setEditTitleInput] = useState('');
  const [editTitleSaving, setEditTitleSaving] = useState(false);
  const [plans, setPlans] = useState(null);
  const [shareCopied, setShareCopied] = useState(null); // videoId that was copied
  const [downloadUpgradeModal, setDownloadUpgradeModal] = useState(false);
  const [bookmarkLimitModal, setBookmarkLimitModal] = useState(false);
  const [premiumWelcomePopup, setPremiumWelcomePopup] = useState(false);
  const [adminMessage, setAdminMessage] = useState(null);
  const [profileTab, setProfileTab] = useState('account');
  const [hasTicketNotification, setHasTicketNotification] = useState(false); // { message, from, timestamp }
  const FREE_BOOKMARK_LIMIT = 8;
  const [theme, setTheme] = useState('dark');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false); // mobile search overlay
  const [sidebarOpen, setSidebarOpen] = useState(false); // always-drawer pattern
  const [ageVerified, setAgeVerified] = useState(true); // 18+ gate
  const [cookieConsent, setCookieConsent] = useState(true); // cookie banner
  const [mobileGridCols, setMobileGridCols] = useState(1); // 1 or 2 columns on mobile
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true); // Toggle hover preview on/off
  const [quickCurateFlash, setQuickCurateFlash] = useState(''); // flash toast for quick curate
  const [streakInfo, setStreakInfo] = useState(null);
  const [streakModalOpen, setStreakModalOpen] = useState(false);
  const [streakClaiming, setStreakClaiming] = useState(false);
  const [videoDurations, setVideoDurations] = useState({});
  const [spriteIds, setSpriteIds] = useState(new Set());
  const [hdSpriteIds, setHdSpriteIds] = useState(new Set());
  const reportLearnedDuration = useCallback((vid, sec) => {
    const clean = Math.round(Number(sec) || 0);
    if (!vid || clean < 3 || clean > 36000) return;
    setVideoDurations(prev => (prev[String(vid)] ? prev : { ...prev, [String(vid)]: clean }));
    fetch('/api/hwasi/durations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: String(vid), duration: clean }),
    }).catch(() => {});
  }, []);
  const [referralInfo, setReferralInfo] = useState(null);
  const [streakBanner, setStreakBanner] = useState('');
  const [adsConfig, setAdsConfig] = useState(null);
  const [isDesktopAds, setIsDesktopAds] = useState(false);
  useEffect(() => {
    const chk = () => setIsDesktopAds(window.innerWidth >= 768);
    chk();
    window.addEventListener('resize', chk);
    return () => window.removeEventListener('resize', chk);
  }, []);
  const tabPillRef = useRef(null);

  // Auto-scroll active tab into view on mobile and tablet
  useEffect(() => {
    if (!tabPillRef.current) return;
    const activeBtn = tabPillRef.current.querySelector(`.${styles.tabActive}`);
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [homeTab]);

  // ── Browser back/forward & Profile URL routing ──
  useEffect(() => {
    const pathname = window.location.pathname.replace(/^\//, '').toLowerCase();
    const searchParams = new URLSearchParams(window.location.search);
    const tabParam = searchParams.get('tab')?.toLowerCase();
    const viewParam = searchParams.get('view')?.toLowerCase();
    const queryParam = searchParams.get('q') || searchParams.get('search');
    if (queryParam) {
      setSearchQuery(queryParam);
    }

    if (viewParam === 'bookmarks') {
      setView('bookmarks');
    } else if (viewParam === 'history') {
      setView('gallery');
      setHomeTab('recent');
    }

    const pathToTab = {
      'profile': 'account',
      'account': 'account',
      'stats': 'stats',
      'sessions': 'sessions',
      'subscriptions': 'subscriptions',
      'extend-premium': 'subscriptions',
      'transactions': 'transactions',
      'support': 'support',
      'help': 'support',
    };

    const initialSection = pathToTab[pathname] || pathToTab[tabParam] || (viewParam === 'profile' ? 'account' : null) || (tabParam && ['account','stats','sessions','subscriptions','transactions','support'].includes(tabParam) ? tabParam : null);
    if (initialSection) {
      setProfileTab(initialSection);
      setView('profile');
      const targetPath = initialSection === 'account' ? '/profile' : `/${initialSection}`;
      window.history.replaceState({ view: 'profile', tab: initialSection }, '', targetPath);
    }

    const handlePopState = (e) => {
      // 1. Video modal Back/Forward navigation handling
      if (typeof window !== 'undefined') {
        const hash = window.location.hash;
        const vid = decodeVideoSlug(hash);
        if (!vid && modalRef.current) {
          setModal(null);
        } else if (vid && (!modalRef.current || modalRef.current.id !== vid)) {
          if (openModalRef.current) openModalRef.current(vid, true);
        }
      }

      const p = window.location.pathname.replace(/^\//, '').toLowerCase();
      const sp = new URLSearchParams(window.location.search);
      const tp = sp.get('tab')?.toLowerCase();
      const target = pathToTab[p] || pathToTab[tp] || (e.state?.view === 'profile' ? e.state.tab : null);
      if (target) {
        setProfileTab(target);
        setView('profile');
      } else {
        setView('gallery');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Global countdown now isolated in <SaleCountdown /> so Gallery does NOT re-render every second on mobile!

  // Theme + age gate + cookie on mount
  useEffect(() => {
    try {
      const s = localStorage.getItem('dh_theme');
      if (s) setTheme(s);
      if (!localStorage.getItem('dh_age_ok')) setAgeVerified(false);
      if (!localStorage.getItem('dh_cookie')) setCookieConsent(false);
      const g = localStorage.getItem('dh_grid');
      if (g) setMobileGridCols(Number(g) || 1);
      const hp = localStorage.getItem('dh_preview');
      if (hp !== null) setHoverPreviewEnabled(hp === '1');
    } catch {}
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('dh_theme', theme); } catch {}
  }, [theme]);

  // Sync pagination and tab state into browser address bar (preserves page on refresh!)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const currentPageNum = (homeTab === 'foryou' ? page : curatedPage) + 1;
    if (currentPageNum > 1) {
      sp.set('page', String(currentPageNum));
    } else {
      sp.delete('page');
    }
    if (homeTab && homeTab !== 'foryou') {
      sp.set('tab', homeTab);
    } else {
      sp.delete('tab');
    }
    const newQuery = sp.toString() ? `?${sp.toString()}` : '';
    const newUrl = `${window.location.pathname}${newQuery}${window.location.hash}`;
    if (window.location.search !== (newQuery || '')) {
      window.history.replaceState(window.history.state, '', newUrl);
    }
    setActivePreviewId(null);
  }, [page, curatedPage, homeTab]);
  const toggleTheme = () => setTheme(t => t === 'dark' ? 'light' : 'dark');
  function toggleMobileGrid(cols) {
    setMobileGridCols(cols);
    try { localStorage.setItem('dh_grid', String(cols)); } catch {}
  }
  function toggleHoverPreview(enabled) {
    setHoverPreviewEnabled(enabled);
    try { localStorage.setItem('dh_preview', enabled ? '1' : '0'); } catch {}
  }
  function acceptAge() {
    try { localStorage.setItem('dh_age_ok', '1'); } catch {}
    setAgeVerified(true);
  }
  function acceptCookie() {
    try { localStorage.setItem('dh_cookie', '1'); } catch {}
    setCookieConsent(true);
  }

  useEffect(() => {
    async function init() {
      const r = await secureFetch('/api/verify');
      const d = await r.json();

      // ── PHASE 1: load settings + thumbnails + titles immediately ──
      const [s, t, tr] = await Promise.all([
        secureFetch('/api/hwasi/settings').then(x => x.json()).catch(() => ({ start: 1, end: 1177, extraRanges: [{ start: 2500, end: 2560, cdnId: 'desimms' }, { start: 10001, end: 10818, cdnId: 'hindibf' }] })),
        fetch('/api/hwasi/thumbnails?t=' + Math.floor(Date.now() / 30000)).then(x => x.json()).catch(() => ({})),
        fetch('/api/hwasi/titles?t=' + Math.floor(Date.now() / 30000)).then(x => x.json()).catch(() => ({ titles: {} })),
      ]);
      const st = s.error ? { start: 1, end: 1177, deletedIds: [], extraRanges: [{ start: 2500, end: 2560, cdnId: 'desimms' }, { start: 10001, end: 10818, cdnId: 'hindibf' }] } : s;
      const delSet = new Set(st.deletedIds || []);
      setSettings(st);

      const titlesObj = tr.titles || {};
      const regularThumbIds = new Set((t.ids || []).map(Number));

      // 1. Primary DesiMMS IDs: sequential 1..st.end
      const primaryIds = Array.from({ length: Math.max(0, st.end - st.start + 1) }, (_, i) => st.end - i).filter(id => !delSet.has(id));

      // 2. Extra CDN IDs (HindiBF, >= 10000):
      // CRITICAL: Only include IDs that actually exist in Redis (have a title or thumbnail saved).
      // Remote CDNs do not have strictly sequential IDs (can jump from 803 to 818).
      // Generating sequential numbers creates phantom ghost cards (10804..10817) with no thumbnail/title.
      const validExtraIds = new Set([
        ...Object.keys(titlesObj).map(Number).filter(id => id >= 10000),
        ...Array.from(regularThumbIds).filter(id => id >= 10000),
      ]);
      const hindiIds = Array.from(validExtraIds)
        .filter(id => !delSet.has(id))
        .sort((a, b) => b - a);

      // 3. Other extra ranges (if any, < 10000): only include existing IDs
      const otherExtraIds = (st.extraRanges || []).filter(r => r.start < 10000).flatMap(r =>
        Array.from({ length: Math.max(0, r.end - r.start + 1) }, (_, i) => r.end - i)
          .filter(id => !delSet.has(id))
      );

      // Interleave Desi (primary) and Hindi so newest videos from both CDNs always appear first
      const interleavedAll = [];
      const maxLen = Math.max(primaryIds.length, hindiIds.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < primaryIds.length) interleavedAll.push(primaryIds[i]);
        if (i < hindiIds.length) interleavedAll.push(hindiIds[i]);
      }
      for (const id of otherExtraIds) {
        if (!interleavedAll.includes(id)) interleavedAll.push(id);
      }
      const allVideoIds = interleavedAll;

      // Regular thumb IDs + all valid extra IDs
      setThumbIds(new Set([...regularThumbIds, ...validExtraIds]));
      setVideoTitles(titlesObj);
      setAllIds(allVideoIds);

      // Fetch plans, curated sections, durations, and push ad config for all visitors
      fetch('/api/hwasi/plans').then(x=>x.json()).then(d=>setPlans(d.plans||null)).catch(()=>{});
      fetch('/api/hwasi/ads').then(x=>x.json()).then(a=>{ if (a && typeof a === 'object') setAdsConfig(a); }).catch(()=>{});
      fetch('/api/hwasi/durations').then(x=>x.json()).then(dr=>{ if (dr?.durations) setVideoDurations(prev => ({ ...dr.durations, ...prev })); }).catch(()=>{});
      fetch('/api/hwasi/preview-sprites').then(x=>x.json()).then(sp=>{
        if (sp?.configured && Array.isArray(sp.ids)) setSpriteIds(new Set(sp.ids.map(Number)));
        if (sp?.configured && Array.isArray(sp.hdIds)) setHdSpriteIds(new Set(sp.hdIds.map(Number)));
      }).catch(()=>{});
      fetch('/api/hwasi/curated').then(x=>x.json()).then(c => {
        setCurated(c.error ? { trending:[], popular:[], instaviral:[], premium:[], fullCollection:[] } : c);
        setCuratedLoading(false);
      }).catch(()=>{ setCuratedLoading(false); });

      // Capture referral link if landed on gallery with ?ref=
      try {
        const sp = new URLSearchParams(window.location.search);
        const refParam = (sp.get('ref') || '').trim().toUpperCase();
        if (refParam) localStorage.setItem('dh_ref', refParam);
      } catch {}

      const fpHeader = { headers: { 'x-dh-fp': getLightFingerprint() } };

      if (!d.auth) {
        setUser(null);
        secureFetch('/api/hwasi/views', fpHeader).then(x => x.json()).then(vs => {
          if (vs && typeof vs === 'object') setViewStatus(vs);
        }).catch(() => {});
        return;
      }

      setUser(d);

      // Deep link support: auto-open video if URL hash has encrypted video slug
      if (typeof window !== 'undefined') {
        const hashVid = decodeVideoSlug(window.location.hash);
        if (hashVid) {
          setTimeout(() => {
            if (openModalRef.current) openModalRef.current(hashVid, true);
          }, 150);
        }
      }

      // ── PHASE 2: load auth-gated data + daily streak STATUS (click 🔥 button to check in!) + referral status ──
      Promise.all([
        fetch('/api/hwasi/history/me').then(x=>x.json()).catch(()=>[]),
        secureFetch('/api/hwasi/views', fpHeader).then(x=>x.json()).catch(()=>({ allowed:true })),
        fetch('/api/hwasi/bookmarks').then(x=>x.json()).catch(()=>({ ids:[] })),
        fetch('/api/hwasi/streak').then(x=>x.json()).catch(()=>null),
        fetch('/api/hwasi/referrals').then(x=>x.json()).catch(()=>null),
      ]).then(([h, vs, bm, stData, refData]) => {
        setMyHistory(Array.isArray(h) ? h : []);
        setViewStatus(vs);
        if (vs?.isPremium || ['admin','advisor'].includes(d.role)) setIsPremium(true);
        setBookmarks(new Set((bm.ids || []).map(Number)));
        if (stData?.ok) {
          setStreakInfo(stData);
        }
        if (refData?.ok) setReferralInfo(refData);
        if (vs?.isPremium) {
          const KEY = `dh_premwelcome_${d.sub}`;
          if (!localStorage.getItem(KEY)) {
            localStorage.setItem(KEY, '1');
            setPremiumWelcomePopup(true);
          }
        }
        fetch('/api/hwasi/device-message').then(r=>r.json()).then(m=>{ if(m.message) setAdminMessage(m.message); }).catch(()=>{});
        fetch('/api/hwasi/tickets').then(r=>r.json()).then(tk=>{ if(tk.unreadReplies > 0) setHasTicketNotification(true); }).catch(()=>{});
      });
    }
    init();
  }, []);

  // ── Poll for admin ticket replies every 45s in background (only when tab is visible) ──
  useEffect(() => {
    if (!user) return;
    const pollTicketNotifs = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetch('/api/hwasi/tickets')
        .then(r => r.json())
        .then(tk => {
          if (tk.unreadReplies > 0) setHasTicketNotification(true);
        })
        .catch(() => {});
    };
    const timer = setInterval(pollTicketNotifs, 45000);
    return () => clearInterval(timer);
  }, [user]);

  // ── Heartbeat + 15-min idle auto-logout ──────────────────────────────────────
  useEffect(() => {
    if (!user) return; // guests don't need heartbeat
    const IDLE_LIMIT = 15 * 60 * 1000; // 15 min
    const HEARTBEAT = 2 * 60 * 1000; //  2 min
    let lastActivity = Date.now();

    const resetIdle = () => { lastActivity = Date.now(); };
    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach(e => window.addEventListener(e, resetIdle, { passive: true }));

    async function beat() {
      const idle = Date.now() - lastActivity;
      if (idle >= IDLE_LIMIT) {
        // Auto-logout for idle
        await fetch('/api/logout', { method: 'POST' });
        window.location.href = '/login';
        return;
      }
      // ── Hardware-level fingerprint (same across all browsers on same device) ──
      // Uses: GPU (normalized) + screen + platform + CPU + memory
      let fingerprint = 'unknown';
      let deviceLabel = 'Unknown Device';
      try {
        // 1. WebGL GPU — normalize to strip ANGLE wrapper so Chrome/Firefox/Edge all match
        let gpu = '';
        try {
          const gl = document.createElement('canvas').getContext('webgl') || document.createElement('canvas').getContext('experimental-webgl');
          if (gl) {
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) gpu = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
          }
        } catch { }

        // Normalize GPU: strip "ANGLE (Vendor, GPU_NAME, ...)" to get just "GPU_NAME"
        // Chrome/Edge use ANGLE wrapper; Firefox uses raw name — this makes them identical
        const angleMatch = gpu.match(/ANGLE\s*\([^,]+,\s*([^,]+)/);
        const normalizedGpu = angleMatch ? angleMatch[1].trim() : gpu.trim();

        // 2. Platform — stable across browsers
        const platform = (navigator.platform || navigator.userAgentData?.platform || '').toLowerCase();

        // 3. Screen — use max/min to be orientation-independent
        const sw = Math.max(screen.width || 0, screen.height || 0);
        const sh = Math.min(screen.width || 0, screen.height || 0);
        const dpr = Math.round((window.devicePixelRatio || 1) * 10);

        // 4. Hardware specs
        const cores = navigator.hardwareConcurrency || 0;
        const mem = navigator.deviceMemory || 0;

        // Stable hardware ID using normalized GPU
        const raw = `${platform}|${sw}x${sh}|dpr${dpr}|gpu:${normalizedGpu}|c${cores}|m${mem}`;
        let hash = 5381;
        for (let i = 0; i < raw.length; i++) hash = ((hash << 5) + hash) ^ raw.charCodeAt(i);
        fingerprint = Math.abs(hash).toString(36).padStart(8, '0') + `-${sw}x${sh}`;

        // Human-readable device label (use normalized GPU for Android)
        const ua = navigator.userAgent;
        if (/iPhone/.test(ua)) {
          const v = ua.match(/iPhone OS (\d+_\d+)/); deviceLabel = `iPhone (iOS ${v ? v[1].replace('_', '.') : '?'})`;
        } else if (/iPad/.test(ua)) {
          deviceLabel = 'iPad';
        } else if (/Android/.test(ua)) {
          // Use normalized GPU chip name (same across Chrome/Firefox)
          const chip = normalizedGpu.split(' ').slice(0, 2).join(' ') || 'Android';
          deviceLabel = `${chip} Android`;
        } else if (/win/i.test(platform)) {
          deviceLabel = `Windows PC`;
        } else if (/mac/i.test(platform)) {
          deviceLabel = `macOS`;
        } else if (/linux/i.test(platform)) {
          deviceLabel = `Linux`;
        }
      } catch { fingerprint = ('fp_' + navigator.userAgent).slice(0, 40); }


      // Active — ping server
      const hbRes = await fetch('/api/hwasi/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email || null, fingerprint, deviceLabel }),
      }).catch(() => null);

      // If server says we're blocked, force logout
      if (hbRes?.status === 403) {
        await fetch('/api/logout', { method: 'POST' });
        window.location.href = '/login?blocked=1';
        return;
      }
    }

    beat(); // immediate first beat
    const timer = setInterval(beat, HEARTBEAT);

    return () => {
      clearInterval(timer);
      events.forEach(e => window.removeEventListener(e, resetIdle));
    };
  }, [user]);

  const totalPages = Math.max(1, Math.ceil(allIds.length / PER_PAGE));
  const pageIds = allIds.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  const trendingIds = (curated.trending || []).map(Number).filter(Boolean);
  const instaviralIds = (curated.instaviral || []).map(Number).filter(Boolean);
  const premiumVideoIds = (curated.premium || []).map(Number).filter(Boolean);
  const popularCuratedIds = (curated.popular || curated.latest || []).map(Number).filter(Boolean);
  const historyIds = [...new Set(myHistory.map(h => +h.videoId))].slice(0, 48);
  const bookmarkIds = [...bookmarks].slice(0, 48);

  // Exclude instaviral IDs from all normal tabs — Insta Viral is ALWAYS premium-only
  const safeAllIds = allIds.filter(id => !instaviralIds.includes(Number(id)));
  const safeTotalPages = Math.max(1, Math.ceil(safeAllIds.length / PER_PAGE));
  // Full Collection: use admin-shuffled order when set, else sequential
  const fullCollectionPriority = (curated.fullCollection || []).map(Number).filter(id => safeAllIds.includes(id));
  const fullCollectionRemainder = safeAllIds.filter(id => !fullCollectionPriority.includes(id));
  const sortedForYou = fullCollectionPriority.length > 0
    ? [...fullCollectionPriority, ...fullCollectionRemainder]
    : [...safeAllIds];
  const forYouIds = sortedForYou.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
  const popularIds = [...safeAllIds].sort((a, b) => Number(viewCount(b)) - Number(viewCount(a)));

  function tabIds() {
    if (homeTab === 'instaviral') return curatedLoading ? [] : instaviralIds.slice(curatedPage * PER_PAGE, (curatedPage + 1) * PER_PAGE);
    if (homeTab === 'trending') {
      const base = trendingIds.filter(id => !instaviralIds.includes(id));
      const full = base.length ? base : safeAllIds.slice(0, 50);
      return curatedLoading ? [] : full.slice(curatedPage * PER_PAGE, (curatedPage + 1) * PER_PAGE);
    }
    if (homeTab === 'foryou') return forYouIds;
    if (homeTab === 'popular') {
      const base = popularCuratedIds.filter(id => !instaviralIds.includes(id));
      const full = base.length ? base : popularIds;
      return full.slice(curatedPage * PER_PAGE, (curatedPage + 1) * PER_PAGE);
    }
    if (homeTab === 'recent') return historyIds.filter(id => !instaviralIds.includes(Number(id))).slice(0, 24);
    return [];
  }
  function tabTotal() {
    if (homeTab === 'instaviral') return Math.max(1, Math.ceil(instaviralIds.length / PER_PAGE));
    if (homeTab === 'trending') {
      const base = trendingIds.filter(id => !instaviralIds.includes(id));
      return Math.max(1, Math.ceil((base.length || 50) / PER_PAGE));
    }
    if (homeTab === 'foryou') return safeTotalPages;
    if (homeTab === 'popular') {
      const base = popularCuratedIds.filter(id => !instaviralIds.includes(id));
      return Math.max(1, Math.ceil((base.length || safeAllIds.length) / PER_PAGE));
    }
    return 1;
  }

  const openModal = useCallback((id) => {
    const isPremVid = isVideoPremiumLocked(id, settings, curated);
    const isPriv = isPremium || viewStatus?.isPremium || user?.role === 'admin' || user?.role === 'advisor';

    if (isPremVid && !isPriv) {
      setInstaViralBlock(Number(id));
      return;
    }
    // Enforce guest (2/24h) / free user (5/24h) limit before leaving gallery OR let /watch/[id] handle it seamlessly
    if (!isPriv && viewStatus && viewStatus.remaining === 0) {
      if (!user) {
        setGuestAuthModal(true);
      } else {
        setUpgradeInfo(viewStatus);
        setShowUpgrade(true);
      }
      return;
    }
    // Normal videos play freely within daily quota!
    window.location.href = '/watch/' + encodeVideoId(id);
  }, [user, settings, curated, isPremium, viewStatus]);

  const legacyOpenModal = useCallback(async (id, fromPopState = false) => {
    // Keep ref in sync
    openModalRef.current = openModal;

    // Push or replace history entry so clicking browser Back button closes the modal without leaving the site
    if (!fromPopState && typeof window !== 'undefined') {
      const hash = `#${encodeVideoSlug(id)}`;
      const currentVid = decodeVideoSlug(window.location.hash);
      if (currentVid) {
        window.history.replaceState({ modalVideoId: id }, '', `${window.location.pathname}${window.location.search}${hash}`);
      } else {
        window.history.pushState({ modalVideoId: id }, '', `${window.location.pathname}${window.location.search}${hash}`);
      }
    }
    const idx = allIds.indexOf(id);

    // Guest (not logged in) → show auth modal with pricing
    if (!user) {
      setGuestAuthModal(true);
      return;
    }

    // Immediately show loading modal so user gets instant feedback
    setModal({ id, index: idx >= 0 ? idx : 0, src: null, loading: true });

    const isInstaViral = instaviralIds.includes(Number(id));
    const isPrivileged = isPremium || viewStatus?.isPremium || user?.role === 'admin' || user?.role === 'advisor';

    if (isInstaViral && !isPrivileged) {
      setModal(null);
      setInstaViralBlock(true);
      return;
    }

    // Call views to authorize AND get token
    let videoSrc = '';
    try {
      const fp = getFingerprint();
      const checkRes = await secureFetch('/api/hwasi/views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: id, fingerprint: fp }),
      });
      const check = await checkRes.json();
      setViewStatus(check);
      
      if (!check.allowed) {
        setModal(null);
        if (check.code === 'INSTAVIRAL_PREMIUM_ONLY') {
          setInstaViralBlock(true);
          return;
        }
        setUpgradeInfo(check);
        setShowUpgrade(true);
        return;
      }
      
      if (check.token) {
        videoSrc = '/api/v/' + check.token;
      }
    } catch (e) {
      console.error('Error fetching view token', e);
    }

    fetch('/api/hwasi/history', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId: id }),
    }).catch(() => { });
    
    setModal(prev => prev?.id === id ? { ...prev, src: videoSrc, loading: false } : prev);
  }, [allIds, viewStatus, user, instaviralIds, isPremium]);

  const closeModal = useCallback(() => {
    setModal(null);
    if (typeof window !== 'undefined' && decodeVideoSlug(window.location.hash)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
  }, []);
  const prevVideo = useCallback(() => { if (!modal || allIds.length === 0) return; const prevIdx = modal.index <= 0 ? allIds.length - 1 : modal.index - 1; openModal(allIds[prevIdx]); }, [modal, allIds, openModal]);
  const nextVideo = useCallback(() => { if (!modal || allIds.length === 0) return; const nextIdx = (modal.index + 1) % allIds.length; openModal(allIds[nextIdx]); }, [modal, allIds, openModal]);

  useEffect(() => {
    const h = (e) => {
      if (!modal) return;
      if (e.key === 'Escape') closeModal();
      if (e.key === 'ArrowLeft') prevVideo();
      if (e.key === 'ArrowRight') nextVideo();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [modal, prevVideo, nextVideo, closeModal]);

  function goPage(p) {
    setPage(Math.max(0, Math.min(p, totalPages - 1)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function logout() {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  async function saveVideoTitle() {
    if (!editTitleModal) return;
    setEditTitleSaving(true);
    try {
      const r = await fetch('/api/hwasi/titles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editTitleModal.id, title: editTitleInput }),
      });
      const d = await r.json();
      if (d.ok) setVideoTitles(d.titles || {});
      setEditTitleModal(null);
      setEditTitleInput('');
    } catch (e) { /* silent */ }
    setEditTitleSaving(false);
  }

  function openProfile(tab = 'account', push = true) {
    setProfileTab(tab);
    setView('profile');
    const path = tab === 'account' ? '/profile' : `/${tab}`;
    if (push) {
      window.history.pushState({ view: 'profile', tab }, '', path);
    } else {
      window.history.replaceState({ view: 'profile', tab }, '', path);
    }
  }

  function closeProfile(push = true) {
    setView('gallery');
    if (push) {
      window.history.pushState({ view: 'gallery' }, '', '/gallery');
    }
  }

  async function changePassword() {
    setPwdMsg('');
    if (pwdForm.new !== pwdForm.confirm) { setPwdMsg('New passwords do not match'); return; }
    if (pwdForm.new.length < 6) { setPwdMsg('New password must be at least 6 characters'); return; }
    try {
      const r = await fetch('/api/hwasi/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPassword: pwdForm.old, newPassword: pwdForm.new }),
      });
      const d = await r.json();
      if (!r.ok) { setPwdMsg(d.error || 'Failed'); return; }
      setPwdMsg('✓ Password changed successfully!');
      setPwdForm({ old: '', new: '', confirm: '' });
      setTimeout(() => setChangePwdModal(false), 1500);
    } catch { setPwdMsg('Network error. Try again.'); }
  }

  async function handleDownload(e, id) {
    e && e.stopPropagation();
    if (!user) {
      setGuestAuthModal(true);
      return;
    }
    // Gate: only premium, admin, advisor can download
    const isPrivileged = isPremium || viewStatus?.isPremium || user?.role === 'admin' || user?.role === 'advisor';
    if (!isPrivileged) {
      setDownloadUpgradeModal(true);
      return;
    }
    try {
      const sr = await fetch(`/api/hwasi/sign/${id}`);
      const sd = await sr.json();
      if (sd.src) {
        const a = document.createElement('a');
        a.href = sd.src + '?dl=1';
        a.download = `FapZora-${id}.mp4`;
        a.style.display = 'none';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
      } else if (sd.error) {
        setDownloadUpgradeModal(true);
      }
    } catch {
      setDownloadUpgradeModal(true);
    }
  }

  async function toggleBookmark(e, id) {
    e && e.stopPropagation();
    if (!user) {
      setGuestAuthModal(true);
      return;
    }
    const isBookmarked = bookmarks.has(id);
    // Gate: free users limited to 8 bookmarks
    if (!isBookmarked && !viewStatus?.isPremium && user?.role === 'viewer') {
      if (bookmarks.size >= FREE_BOOKMARK_LIMIT) {
        setBookmarkLimitModal(true);
        return;
      }
    }
    setBookmarks(prev => { const n = new Set(prev); isBookmarked ? n.delete(id) : n.add(id); return n; });
    await fetch('/api/hwasi/bookmarks', {
      method: isBookmarked ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => { });
  }

  async function submitReport(reason) {
    if (!reportModal) return;
    await fetch('/api/hwasi/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId: reportModal, reason }),
    }).catch(() => { });
    setReportModal(null);
    alert('✓ Report submitted. Thank you!');
  }

  async function handleDelete(id) {
    await fetch(`/api/hwasi/video/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: deleteReason }),
    });
    setDeleteModal(null);
    setAllIds(prev => prev.filter(x => x !== id));
    if (modal?.id === id) closeModal();
  }

  // ── Quick Curate (admin/advisor only): add a video to curated section from gallery ──
  async function handleQuickCurate(videoId, section) {
    const existing = curated[section] || [];
    const alreadyIn = existing.includes(Number(videoId));
    const merged = alreadyIn ? existing : [...new Set([...existing, Number(videoId)])];
    const updated = { ...curated, [section]: merged };
    const r = await fetch('/api/hwasi/curated', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    if (r.ok) {
      const d = await r.json();
      setCurated(d);
      const sectionLabels = { trending: '🔥 Trending', popular: '📈 Popular', instaviral: '📸 Insta Viral', premium: '💎 VIP Premium' };
      setQuickCurateFlash(alreadyIn ? `ℹ️ #${videoId} already in ${sectionLabels[section]}` : `✅ #${videoId} added to ${sectionLabels[section]}`);
      setTimeout(() => setQuickCurateFlash(''), 2500);
    } else {
      setQuickCurateFlash('❌ Failed to curate'); setTimeout(() => setQuickCurateFlash(''), 2000);
    }
  }

  // ── Toggle VIP Premium status on any video (admin/advisor only) ──
  async function handleTogglePremium(videoId) {
    const existing = (curated.premium || []).map(Number);
    const freeOv = (curated.freeOverrides || []).map(Number);
    const numId = Number(videoId);
    const currentlyLocked = isVideoPremiumLocked(numId, settings, curated);

    let nextPremium = existing;
    let nextFreeOv = freeOv;
    if (currentlyLocked) {
      // Unlock: remove from curated.premium and add to freeOverrides if auto-locked
      nextPremium = existing.filter(x => x !== numId);
      if (isVideoAutoLocked(numId, settings) && !freeOv.includes(numId)) {
        nextFreeOv = [...freeOv, numId];
      }
    } else {
      // Lock: remove from freeOverrides and add to curated.premium
      nextFreeOv = freeOv.filter(x => x !== numId);
      if (!existing.includes(numId)) nextPremium = [...existing, numId];
    }

    const updated = { ...curated, premium: nextPremium, freeOverrides: nextFreeOv };
    const r = await fetch('/api/hwasi/curated', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    if (r.ok) {
      const d = await r.json();
      setCurated(d);
      setQuickCurateFlash(currentlyLocked ? `🔓 #${videoId} unlocked for free users` : `💎 #${videoId} set to VIP Premium (preview only for free users)!`);
      setTimeout(() => setQuickCurateFlash(''), 2500);
    } else {
      setQuickCurateFlash('❌ Failed to update premium status'); setTimeout(() => setQuickCurateFlash(''), 2000);
    }
  }

  const isAdminOrAdvisor = user?.role === 'admin' || user?.role === 'advisor';
  const isPrivileged = Boolean(isPremium || viewStatus?.isPremium || isAdminOrAdvisor);

  // Show spinner only while loading (allIds empty AND no user yet determined)
  if (allIds.length === 0 && user === null) return (
    <div className={styles.splash}>
      <img src="/fapzora-logo.jpg" alt="FapZora" style={{ width: 170, height: 'auto', borderRadius: 12, marginBottom: 14, boxShadow: '0 8px 32px rgba(250,204,21,0.18)' }} />
      <div className={styles.splashSpinner} />
    </div>
  );

  // ── Search filter ── searches ALL videos by title, not just current page
  const searchedTabIds = () => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tabIds();
    // Search across all video IDs for matching titles
    return allIds.filter(id => {
      const title = (videoTitles[String(id)] || '').toLowerCase();
      return title.includes(q);
    });
  };


  const initials = (user?.avatar || user?.username?.slice(0, 2) || 'DH').toUpperCase();
  const freeCount = (viewStatus?.viewsToday ?? viewStatus?.count) ?? 0;
  const freeLimit = viewStatus?.limit ?? 5;
  const planLabel = viewStatus?.isPremium
    ? (viewStatus?.plan ? viewStatus.plan.toUpperCase() : 'PREMIUM')
    : user
    ? (user.role === 'admin' ? 'ADMIN' : user.role === 'advisor' ? 'ADVISOR' : 'MEMBER')
    : 'GUEST';
  const isPrem = viewStatus?.isPremium || false;

  // ── LOGGED IN VIEW ──
  return (
    <div className={styles.shell} onClick={e => { if (userMenuOpen && !e.target.closest('[data-usermenu]')) setUserMenuOpen(false); }}>

      {/* Age gate (on first visit, even logged in) */}
      {!ageVerified && (
        <div className={styles.ageGate}>
          <div style={{ textAlign:'center', maxWidth:440, padding:'40px 28px', background:'linear-gradient(145deg,#0f0518,#1a0533)', border:'1px solid rgba(124,58,237,.35)', borderRadius:24, boxShadow:'0 40px 100px rgba(0,0,0,.7)' }}>
            <div style={{ fontSize:60, marginBottom:12 }}>🔞</div>
            <h2 style={{ fontSize:24, fontWeight:900, color:'#f1f5f9', marginBottom:8 }}>Adult Content Warning</h2>
            <p style={{ fontSize:14, color:'rgba(255,255,255,.6)', lineHeight:1.7, marginBottom:24 }}>
              This website contains content intended for <strong style={{ color:'#f59e0b' }}>adults only</strong>. You must be at least <strong>18 years old</strong> to proceed.
            </p>
            <div style={{ display:'flex', flexDirection:'column', gap:10, marginBottom:16 }}>
              <button onClick={acceptAge} style={{ padding:'15px', borderRadius:14, border:'none', cursor:'pointer', background:'linear-gradient(135deg,#7c3aed,#4f46e5)', color:'#fff', fontWeight:800, fontSize:16 }}>✅ I am 18+ — Enter</button>
              <a href="https://google.com" style={{ padding:'12px', borderRadius:12, border:'1px solid rgba(255,255,255,.15)', color:'rgba(255,255,255,.5)', textDecoration:'none', fontSize:13, fontWeight:600, display:'block' }}>🚫 I am Under 18 — Exit</a>
            </div>
            <p style={{ fontSize:11, color:'rgba(255,255,255,.3)' }}>By entering, you agree to our <a href="/terms" style={{ color:'#a78bfa', textDecoration:'none' }}>Terms of Service</a>.</p>
          </div>
        </div>
      )}

      {/* Mobile search overlay — full screen with live results */}
      {searchOpen && (
        <div className={styles.searchOverlay}>
          {/* Input row */}
          <div className={styles.searchOverlayRow}>
            <input
              autoFocus
              className={styles.searchOverlayInput}
              placeholder="Search 20k+ videos by title..."
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setPage(0); setCuratedPage(0); }}
            />
            <button className={styles.searchOverlayClose}
              onClick={() => { setSearchOpen(false); setSearchQuery(''); }}>✕</button>
          </div>

          {/* Results inside overlay */}
          {searchQuery.trim() ? (
            <>
              <p style={{ fontSize:12, color:'var(--text3)', padding:'0 2px 10px', flexShrink:0 }}>
                <strong style={{ color:'var(--text1)' }}>{searchedTabIds().length}</strong> results for &ldquo;<strong style={{ color:'var(--accent)' }}>{searchQuery}</strong>&rdquo;
              </p>
              <div className={styles.searchOverlayResults}>
                {searchedTabIds().length === 0 ? (
                  <p className={styles.searchOverlayHint}>No videos found. Try a different search term.</p>
                ) : (
                  <div className={`${styles.grid} ${mobileGridCols === 2 ? styles.gridCols2 : ''}`}>
                    {searchedTabIds().slice(0, 60).map((id, i) => {
                      const isVideoPrem = (homeTab === 'instaviral' || isVideoPremiumLocked(id, settings, curated));
                      return (
                        <VideoCard key={id} id={id} index={i}
                          title={videoTitles[String(id)] || null}
                          hasThumb={thumbIds.has(id)}
                          isBookmarked={bookmarks.has(id)}
                          isAdmin={isAdminOrAdvisor}
                          showHash={isAdminOrAdvisor}
                          disablePreview={!hoverPreviewEnabled}
                          isPremiumVideo={isVideoPrem}
                          hasSprite={spriteIds.has(Number(id))}
                          isHdSprite={hdSpriteIds.has(Number(id))}
                          durationSec={videoDurations[String(id)]}
                          onDurationLearned={reportLearnedDuration}
                          onTogglePremium={isAdminOrAdvisor ? () => handleTogglePremium(id) : null}
                          onPlay={() => {
                            setSearchOpen(false);
                            if (isVideoPrem && !isPrivileged) {
                              setInstaViralBlock(Number(id));
                            } else {
                              openModal(id);
                            }
                          }}
                          onDownload={null}
                          onBookmark={e => toggleBookmark(e, id)}
                          onReport={e => { e.stopPropagation(); setReportModal(id); }}
                          onDelete={null}
                          onCurate={isAdminOrAdvisor ? section => handleQuickCurate(id, section) : null}
                          activePreviewId={activePreviewId}
                          setActivePreviewId={setActivePreviewId}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className={styles.searchOverlayHint}>🔍 Type to search titles…</p>
          )}
        </div>
      )}

      {/* ══ SIDEBAR ══ */}
      <aside className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`}>
        {/* Brand */}
        <div className={styles.sidebarBrand}>
          <span className={styles.sidebarBrandName} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, WebkitTextFillColor: 'initial' }}>
            <span style={{ background: 'linear-gradient(180deg,#fde047,#facc15,#eab308)', color: '#000', WebkitTextFillColor: '#000', padding: '2px 7px', borderRadius: 6, fontWeight: 900, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 2px 6px rgba(250,204,21,0.35)' }}>Fap</span>
            <span style={{ color: 'var(--text1)', WebkitTextFillColor: 'var(--text1)', fontWeight: 900 }}>Zora</span>
          </span>
          <button className={styles.sidebarClose} onClick={() => setSidebarOpen(false)}>✕</button>
        </div>

        {/* Appearance toggle */}
        <div className={styles.sidebarApp}>
          <span className={styles.sidebarAppLabel}>Appearance</span>
          <button className={styles.themeToggle} onClick={toggleTheme}>
            {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
          </button>
        </div>

        {/* Mobile grid toggle (visible only on ≤900px) */}
        <div className={styles.sidebarGridToggle} style={{ display:'block' }}>
          <div className={styles.sidebarGridLabel}>📱 Video Layout</div>
          <div className={styles.sidebarGridBtns}>
            <button className={`${styles.gridToggleBtn} ${mobileGridCols === 1 ? styles.gridToggleActive : ''}`} onClick={() => toggleMobileGrid(1)}>
              <span>▬</span> Single
            </button>
            <button className={`${styles.gridToggleBtn} ${mobileGridCols === 2 ? styles.gridToggleActive : ''}`} onClick={() => toggleMobileGrid(2)}>
              <span>⊞</span> 2 per row
            </button>
          </div>
        </div>

        {/* Hover preview toggle */}
        <div className={styles.sidebarGridToggle} style={{ display:'block', marginTop: 10 }}>
          <div className={styles.sidebarGridLabel}>🎬 Hover Video Preview</div>
          <div className={styles.sidebarGridBtns}>
            <button className={`${styles.gridToggleBtn} ${hoverPreviewEnabled ? styles.gridToggleActive : ''}`} onClick={() => toggleHoverPreview(true)}>
              <span>▶</span> ON
            </button>
            <button className={`${styles.gridToggleBtn} ${!hoverPreviewEnabled ? styles.gridToggleActive : ''}`} onClick={() => toggleHoverPreview(false)}>
              <span>✕</span> OFF
            </button>
          </div>
        </div>

        {/* Nav */}
        <nav className={styles.sidebarNav}>
          <button className={`${styles.sidebarItem} ${view === 'gallery' ? styles.sidebarActive : ''}`}
            onClick={() => { setView('gallery'); setHomeTab('foryou'); setSidebarOpen(false); }}>
            <span className={styles.sidebarIcon} style={{ background:'rgba(59,130,246,.18)' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                <polyline points="9 22 9 12 15 12 15 22"/>
              </svg>
            </span>
            Home
          </button>

          {user && (
            <>
              <button className={`${styles.sidebarItem} ${view === 'bookmarks' ? styles.sidebarActive : ''}`}
                onClick={() => { setView('bookmarks'); setSidebarOpen(false); }}>
                <span className={styles.sidebarIcon} style={{ background:'rgba(245,158,11,.18)' }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                  </svg>
                </span>
                Bookmarks
              </button>

              <button className={`${styles.sidebarItem}`}
                onClick={() => { setView('gallery'); setHomeTab('recent'); setSidebarOpen(false); }}>
                <span className={styles.sidebarIcon} style={{ background:'rgba(16,185,129,.18)' }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/>
                    <polyline points="12 6 12 12 16 14"/>
                  </svg>
                </span>
                History
              </button>
            </>
          )}

          {isAdminOrAdvisor && (
            <a href={user.role === 'advisor' ? '/advisor' : '/admin'} className={styles.sidebarItem}>
              <span className={styles.sidebarIcon} style={{ background:'rgba(239,68,68,.18)' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                </svg>
              </span>
              {user.role === 'advisor' ? 'Advisor Panel' : 'Admin Panel'}
            </a>
          )}

          <div className={styles.sidebarDivider} />

          {/* Premium/Free label */}
          {isPrem ? (
            <a href="/premium" className={`${styles.sidebarItem} ${styles.sidebarExtend}`}>
              <span className={styles.sidebarIcon} style={{ background:'rgba(124,58,237,.22)' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
                </svg>
              </span>
              Extend Premium
            </a>
          ) : (
            <a href="/premium" className={`${styles.sidebarItem} ${styles.sidebarPremium}`}>
              <span className={styles.sidebarIcon} style={{ background:'rgba(245,158,11,.22)' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"/>
                </svg>
              </span>
              Buy Premium
            </a>
          )}

          {user && (
            <button className={`${styles.sidebarItem} ${view === 'profile' ? styles.sidebarActive : ''}`}
              onClick={() => { openProfile('account'); setSidebarOpen(false); }}>
              <span className={styles.sidebarIcon} style={{ background:'rgba(236,72,153,.18)' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f472b6" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                  <circle cx="12" cy="7" r="4"/>
                </svg>
              </span>
              My Profile / Settings
            </button>
          )}

          {!user && (
            <a href="/support" className={styles.sidebarItem}>
              <span className={styles.sidebarIcon} style={{ background:'rgba(168,85,247,.18)' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
              </span>
              Help &amp; Support
            </a>
          )}

          <a href="/terms" className={styles.sidebarItem} style={{ fontSize:12 }}>
            <span className={styles.sidebarIcon} style={{ background:'rgba(107,114,128,.15)' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>
              </svg>
            </span>
            Terms of Service
          </a>

          {!user && (
            <>
              <div className={styles.sidebarDivider} />
              <a href="/login" className={styles.sidebarItem} style={{ color: '#60a5fa', fontWeight: 700 }}>
                <span className={styles.sidebarIcon} style={{ background: 'rgba(59,130,246,.2)' }}>🔑</span>
                Login
              </a>
              <a href="/register" className={styles.sidebarItem} style={{ color: '#ec4899', fontWeight: 800 }}>
                <span className={styles.sidebarIcon} style={{ background: 'rgba(236,72,153,.2)' }}>🚀</span>
                Register Free
              </a>
            </>
          )}
        </nav>

        {/* Footer */}
        {user ? (
          <div className={styles.sidebarFooter}>
            <div className={styles.sidebarAvatar}>{initials}</div>
            <div className={styles.sidebarUserInfo}>
              <div className={styles.sidebarUserName}>{user.displayName || user.username}</div>
              <div className={styles.sidebarUserPlan}>{planLabel}</div>
            </div>
            <button className={styles.sidebarLogoutBtn} onClick={logout} title="Logout">
              ⏏ Logout
            </button>
          </div>
        ) : (
          <div className={styles.sidebarFooter}>
            <div className={styles.sidebarAvatar}>DH</div>
            <div className={styles.sidebarUserInfo}>
              <div className={styles.sidebarUserName}>Guest Visitor</div>
              <div className={styles.sidebarUserPlan}>Free Video Mode</div>
            </div>
            <a href="/login" className={styles.sidebarLogoutBtn} style={{ textDecoration: 'none', textAlign: 'center', lineHeight: '28px' }}>
              Login
            </a>
          </div>
        )}
      </aside>

      {/* Sidebar overlay — click to close */}
      {sidebarOpen && <div className={styles.sidebarOverlay} onClick={() => setSidebarOpen(false)} />}

      {/* ══ MAIN ══ */}
      <div className={styles.mainWrap}>

        {/* ── HEADER ── */}
        <header className={styles.header}>
          {/* Hamburger — always visible */}
          <button className={styles.hamburger} onClick={() => setSidebarOpen(o => !o)} aria-label="Menu">
            ☰
          </button>

          {/* Brand — always visible */}
          <a href="/gallery" className={styles.headerBrand}>
            <span className={styles.headerBrandName} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, WebkitTextFillColor: 'initial' }}>
              <span style={{ background: 'linear-gradient(180deg,#fde047,#facc15,#eab308)', color: '#000', WebkitTextFillColor: '#000', padding: '2px 7px', borderRadius: 6, fontWeight: 900, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 2px 8px rgba(250,204,21,0.35)' }}>Fap</span>
              <span style={{ color: 'var(--text1)', WebkitTextFillColor: 'var(--text1)', fontWeight: 900 }}>Zora</span>
            </span>
          </a>

          {/* Search (desktop) */}
          <div className={styles.searchWrap}>
            <input
              className={styles.searchInput}
              placeholder="Search 20k+ videos..."
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setPage(0); setCuratedPage(0); }}
            />
            {searchQuery && (
              <button className={styles.searchClearBtn} onClick={() => setSearchQuery('')}>✕</button>
            )}
            <span className={styles.searchIcon}>🔍</span>
          </div>

          {/* Right side */}
          <div className={styles.headerRight}>
            {/* Mobile search icon */}
            <button className={styles.searchMobileBtn} onClick={() => setSearchOpen(true)} aria-label="Search">🔍</button>

            {/* Theme toggle */}
            <button className={styles.themeBtn} onClick={toggleTheme} title="Toggle theme">
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>

            {/* User chip OR Guest Login/Register */}
            {!isPrivileged && viewStatus && (
              <a
                href={!user ? '/login' : '/premium'}
                className={styles.quotaPill}
                style={{
                  background: viewStatus.remaining === 0 ? 'rgba(239,68,68,.18)' : 'rgba(124,58,237,.18)',
                  border: `1px solid ${viewStatus.remaining === 0 ? 'rgba(239,68,68,.4)' : 'rgba(139,92,246,.38)'}`,
                  color: viewStatus.remaining === 0 ? '#fca5a5' : '#ddd6fe',
                }}
                title={viewStatus.resetLabel ? `Resets in ${viewStatus.resetLabel}` : 'Rolling 24h free video quota'}
              >
                <span className={styles.quotaFull}>
                  {!user
                    ? (viewStatus.remaining === 0 ? `🔒 0 of ${viewStatus.limit ?? 2} left · ${viewStatus.resetLabel || '24h'}` : `🎬 ${viewStatus.remaining} of ${viewStatus.limit ?? 2} free left`)
                    : (viewStatus.remaining === 0 ? `⏳ 0 of ${viewStatus.limit ?? 5} left · ${viewStatus.resetLabel || '24h'}` : `🎬 ${viewStatus.remaining} of ${viewStatus.limit ?? 5} free left today`)}
                </span>
                <span className={styles.quotaShort}>
                  {!user
                    ? (viewStatus.remaining === 0 ? `🔒 0/${viewStatus.limit ?? 2}` : `${viewStatus.remaining}/${viewStatus.limit ?? 2}`)
                    : (viewStatus.remaining === 0 ? `⏳ 0/${viewStatus.limit ?? 5}` : `${viewStatus.remaining}/${viewStatus.limit ?? 5}`)}
                </span>
              </a>
            )}
            {user && streakInfo && !isPrivileged && (
              <button
                type="button"
                onClick={() => setStreakModalOpen(true)}
                style={{
                  position: 'relative',
                  fontSize: 11,
                  fontWeight: 800,
                  padding: '5px 9px',
                  borderRadius: 999,
                  background: streakInfo.checkedInToday ? 'rgba(245,158,11,.15)' : 'rgba(245,158,11,.24)',
                  border: streakInfo.checkedInToday ? '1px solid rgba(245,158,11,.35)' : '1px solid rgba(251,191,36,.75)',
                  color: '#fbbf24',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
                title={streakInfo.checkedInToday ? 'Today checked in! Click to view 7-day progress' : 'Click to check in today & count your streak!'}
              >
                🔥 {streakInfo.streak || 0}/7
                {!streakInfo.checkedInToday && (
                  <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#f97316', marginLeft: 5, boxShadow: '0 0 8px #f97316' }} />
                )}
              </button>
            )}
            {user ? (
              <div className={styles.userChipWrap} data-usermenu="true">
                <div className={styles.userChip} onClick={() => setUserMenuOpen(o => !o)} data-usermenu="true">
                  <div className={styles.avatar}>{initials}</div>
                  <span className={styles.userName}>{user.displayName || user.username}</span>
                  <span className={`${styles.userPlanBadge} ${isPrem ? styles.userPlanBadgePrem : ''}`}>{planLabel}</span>
                  <span style={{ fontSize:10, color:'var(--text3)', marginLeft:2 }}>▾</span>
                </div>

                {userMenuOpen && (
                  <div className={styles.userDropdown} data-usermenu="true">
                    <div className={styles.udHeader}>
                      <div className={styles.udAvatar}>{initials}</div>
                      <div>
                        <div className={styles.udName}>{user.displayName || user.username}</div>
                        <div className={styles.udPlan}>{planLabel}</div>
                      </div>
                    </div>
                    <div className={styles.udAppRow}>
                      APPEARANCE
                      <button className={styles.themeToggle} onClick={toggleTheme}>
                        {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
                      </button>
                    </div>
                    <button className={styles.udItem} onClick={() => { openProfile('account'); setUserMenuOpen(false); }}>
                      👤 My Profile / Settings
                    </button>
                    <button className={styles.udItem} onClick={() => { setView('bookmarks'); setUserMenuOpen(false); }}>
                      🔖 My Bookmarks
                    </button>
                    {!isPrem && user.role === 'viewer' && (
                      <a href="/premium" className={styles.udItem} style={{ color:'#f59e0b' }}>
                        👑 Buy Premium
                      </a>
                    )}
                    <div className={styles.udDivider} />
                    <button className={`${styles.udItem} ${styles.udItemDanger}`} onClick={logout}>
                      🚪 Sign Out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.guestAuthRow}>
                <a href="/login" className={styles.guestLoginBtn}>
                  Login
                </a>
                <a href="/register" className={styles.guestRegisterBtn}>
                  Register 🚀
                </a>
              </div>
            )}
          </div>
        </header>

        {/* Cookie consent banner */}
        {!cookieConsent && (
          <div className={styles.cookieBanner}>
            <p style={{ fontSize:13, color:'var(--text2)', margin:0, flex:1 }}>🍪 We use cookies to enhance your experience. <a href="/terms" style={{ color:'var(--accent)' }}>Learn more</a></p>
            <button onClick={acceptCookie} style={{ padding:'8px 20px', borderRadius:10, border:'none', background:'linear-gradient(135deg,#7c3aed,#4f46e5)', color:'#fff', fontWeight:700, fontSize:13, cursor:'pointer', whiteSpace:'nowrap' }}>Accept</button>
          </div>
        )}

        {/* ── GALLERY ── */}
        {(view === 'gallery' || view === 'history') && (
          <main className={styles.main}>
            {/* Dynamic Island Tabs */}
            <div className={styles.tabContainer}>
              <div className={styles.tabPill} ref={tabPillRef}>
                {HOME_TABS.map(t => (
                  <button key={t.id} onClick={() => { setHomeTab(t.id); setPage(0); setCuratedPage(0); }}
                    className={`${styles.tab} ${homeTab === t.id ? styles.tabActive : ''}`}>
                    <span>{t.icon}</span><span>{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Section title */}
            <div className={styles.sectionHead}>
              <div className={styles.sectionAccent} />
              <h2 className={styles.sectionTitle}>
                {searchQuery ? `🔍 "${searchQuery}"` : homeTab === 'foryou' ? '🎦 Entire Collection' : `${HOME_TABS.find(t => t.id === homeTab)?.icon} All ${HOME_TABS.find(t => t.id === homeTab)?.label}`}
              </h2>
              {searchQuery && <span className={styles.sectionCount}>{searchedTabIds().length} results</span>}
            </div>

            {/* Grid */}
            {curatedLoading && homeTab !== 'foryou' ? (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '20vh' }}>
                <div className={styles.splashSpinner} style={{ width: 40, height: 40 }} />
              </div>
            ) : (
              <div className={`${styles.grid} ${mobileGridCols === 2 ? styles.gridCols2 : ''}`}>
                {searchedTabIds().map((id, i) => {
                  const isVideoPrem = (homeTab === 'instaviral' || isVideoPremiumLocked(id, settings, curated));
                  return (
                    <div key={id} style={{ position: 'relative' }}>
                      <VideoCard id={id} index={i}
                        title={videoTitles[String(id)] || null}
                        hasThumb={thumbIds.has(id)}
                        isBookmarked={bookmarks.has(id)}
                        isAdmin={isAdminOrAdvisor}
                        showHash={isAdminOrAdvisor}
                        disablePreview={!hoverPreviewEnabled}
                        isPremiumVideo={isVideoPrem}
                        hasSprite={spriteIds.has(Number(id))}
                        isHdSprite={hdSpriteIds.has(Number(id))}
                        durationSec={videoDurations[String(id)]}
                        onDurationLearned={reportLearnedDuration}
                        onTogglePremium={isAdminOrAdvisor ? () => handleTogglePremium(id) : null}
                        onPlay={() => {
                          if (isVideoPrem && !isPrivileged) {
                            setInstaViralBlock(Number(id));
                          } else {
                            openModal(id);
                          }
                        }}
                        onDownload={e => handleDownload(e, id)}
                        onBookmark={e => toggleBookmark(e, id)}
                        onReport={e => { e.stopPropagation(); setReportModal(id); }}
                        onDelete={isAdminOrAdvisor ? e => { e.stopPropagation(); setDeleteModal({ id }); setDeleteReason('duplicate'); } : null}
                        onCurate={isAdminOrAdvisor ? section => handleQuickCurate(id, section) : null}
                        activePreviewId={activePreviewId}
                        setActivePreviewId={setActivePreviewId}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination */}
            {!searchQuery && (() => {
              const t = tabTotal();
              if (t <= 1) return null;
              const isForYou = homeTab === 'foryou';
              const p = isForYou ? page : curatedPage;
              const setter = isForYou
                ? np => { setPage(Math.max(0, Math.min(np, t-1))); window.scrollTo({ top: 0, behavior: 'smooth' }); }
                : np => { setCuratedPage(Math.max(0, Math.min(np, t-1))); window.scrollTo({ top: 0, behavior: 'smooth' }); };
              return <Pagination page={p} total={t} onPage={setter} />;
            })()}
          </main>
        )}

        {/* ── BOOKMARKS ── */}
        {view === 'bookmarks' && (
          <main className={styles.main}>
            <div className={styles.sectionHead}>
              <div className={styles.sectionAccent} />
              <h2 className={styles.sectionTitle}>🔖 Your Bookmarks</h2>
              <span className={styles.sectionCount}>{bookmarkIds.length} saved</span>
            </div>
            {bookmarkIds.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>🔖</div>
                <h3>No bookmarks yet</h3>
                <p>Tap the bookmark icon on any video to save it here</p>
                <button className={styles.btnPrimary} onClick={() => setView('gallery')}>Browse Videos</button>
              </div>
            ) : (
              <div className={styles.grid}>
                {bookmarkIds.map((id, i) => {
                  const isVideoPrem = (homeTab === 'instaviral' || isVideoPremiumLocked(id, settings, curated));
                  return (
                    <VideoCard key={id} id={id} index={i}
                      title={videoTitles[String(id)] || null}
                      hasThumb={thumbIds.has(id)} isBookmarked={true}
                      isAdmin={isAdminOrAdvisor} showHash={isAdminOrAdvisor}
                      disablePreview={!hoverPreviewEnabled}
                      isPremiumVideo={isVideoPrem}
                      hasSprite={spriteIds.has(Number(id))}
                      isHdSprite={hdSpriteIds.has(Number(id))}
                      durationSec={videoDurations[String(id)]}
                      onDurationLearned={reportLearnedDuration}
                      onTogglePremium={isAdminOrAdvisor ? () => handleTogglePremium(id) : null}
                      onPlay={() => {
                        if (isVideoPrem && !isPrivileged) {
                          setInstaViralBlock(Number(id));
                        } else {
                          openModal(id);
                        }
                      }}
                      onDownload={instaviralIds.includes(Number(id)) ? null : e => handleDownload(e, id)}
                      onBookmark={e => toggleBookmark(e, id)}
                      onReport={e => { e.stopPropagation(); setReportModal(id); }}
                      onDelete={isAdminOrAdvisor ? e => { e.stopPropagation(); setDeleteModal({ id }); } : null}
                      onCurate={isAdminOrAdvisor ? section => handleQuickCurate(id, section) : null}
                      activePreviewId={activePreviewId}
                      setActivePreviewId={setActivePreviewId}
                    />
                  );
                })}
              </div>
            )}
          </main>
        )}

        {/* ── PROFILE VIEW ── */}
        {view === 'profile' && (
          <ProfileView
            user={user}
            viewStatus={viewStatus}
            plans={plans}
            myHistory={myHistory}
            bookmarkIds={bookmarkIds}
            streakInfo={streakInfo}
            referralInfo={referralInfo}
            initialTab={profileTab}
            onTabChange={(t) => {
              setProfileTab(t);
              const path = t === 'account' ? '/profile' : `/${t}`;
              window.history.pushState({ view: 'profile', tab: t }, '', path);
            }}
            onClose={() => closeProfile()}
            onChangePwd={() => setChangePwdModal(true)}
            onLogout={logout}
          />
        )}


      {modal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
          <div className={styles.modalBox}>
            <div className={styles.modalHeader}>
              <div className={styles.modalMeta}>
                <span className={styles.modalBadge}>▶ Now Playing</span>
                <span className={styles.modalTitle}>
                  {videoTitles[String(modal.id)] || (isAdminOrAdvisor ? `Video #${modal.id}` : 'Exclusive Video')}
                  {(user?.role === 'admin' || user?.role === 'advisor') && (
                    <button
                      title="Edit title"
                      onClick={() => { setEditTitleModal({ id: modal.id }); setEditTitleInput(videoTitles[String(modal.id)] || ''); }}
                      style={{ marginLeft: 8, background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.4)', padding: '2px 4px', borderRadius: 6, transition: 'all 0.2s', verticalAlign: 'middle' }}
                      onMouseOver={e => e.currentTarget.style.color = '#f472b6'}
                      onMouseOut={e => e.currentTarget.style.color = 'rgba(255,255,255,0.4)'}
                    >
                      ✏️
                    </button>
                  )}
                </span>
              </div>
              <div className={styles.modalActions}>
                <button
                  className={styles.btnGhost}
                  style={{ color: shareCopied === modal.id ? '#4ade80' : undefined }}
                  onClick={async () => {
                    try {
                      const res = await fetch(`/api/hwasi/share/${modal.id}`);
                      const d = await res.json();
                      const shareUrl = `${window.location.origin}/watch/${encodeVideoId(modal.id)}`;
                      if (navigator.share) {
                        navigator.share({ title: videoTitles[String(modal.id)] || `Video #${modal.id}`, url: shareUrl });
                      } else {
                        navigator.clipboard.writeText(shareUrl);
                      }
                    } catch(err) {}
                    setShareCopied(modal.id);
                    setTimeout(() => setShareCopied(null), 2000);
                  }}
                >
                  {shareCopied === modal.id ? '✓ Copied!' : '🔗 Share'}
                </button>
                {!instaviralIds.includes(Number(modal.id)) && (
                  <button className={styles.btnGhost} onClick={(e) => handleDownload(e, modal.id)}>⬇ Download</button>
                )}
                <button className={styles.closeBtn} onClick={closeModal}>✕</button>
              </div>
            </div>
            <div className={styles.videoWrap}>
              <CustomVideoPlayer
                key={modal.src || modal.id}
                src={modal.src}
                loading={modal.loading}
                videoId={modal.id}
                title={videoTitles[String(modal.id)] || (isAdminOrAdvisor ? `Video #${modal.id}` : 'Exclusive Video')}
                isPremium={isPremium || viewStatus?.isPremium || isAdminOrAdvisor}
                isBookmarked={bookmarks.has(modal.id)}
                onBookmark={(e) => toggleBookmark(e, modal.id)}
                onDownload={instaviralIds.includes(Number(modal.id)) ? null : (e) => handleDownload(e, modal.id)}
                onPrev={prevVideo}
                onNext={nextVideo}
              />
            </div>
            {/* Thumbnail preview below video player */}
            {thumbIds.has(Number(modal?.id)) && (
              <div style={{ padding: '12px 16px 0', display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                <img
                  src={thumbSrc(modal.id)}
                  alt="thumbnail"
                  style={{ width: 120, height: 72, objectFit: 'cover', borderRadius: 10, flexShrink: 0, border: '1px solid rgba(255,255,255,.1)' }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#e2e8f0', marginBottom: 4, lineHeight: 1.4 }}>
                    {videoTitles[String(modal.id)] || (isAdminOrAdvisor ? `Video #${modal.id}` : 'Exclusive Video')}
                  </div>
                  <div style={{ fontSize: 12, color: 'rgba(255,255,255,.4)' }}>
                    FapZora {isAdminOrAdvisor ? `· #${modal.id}` : '· Exclusive HD Video'}
                  </div>
                </div>
              </div>
            )}
            <div className={styles.modalNav}>
              <button className={styles.navBtn2} onClick={prevVideo} disabled={modal.index === 0}>← Prev</button>
              <div className={styles.navDot} />
              <button className={styles.navBtn2} onClick={nextVideo} disabled={modal.index >= allIds.length - 1}>Next →</button>
            </div>
          </div>
        </div>
      )}

      {/* ── REPORT MODAL ── */}
      {reportModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setReportModal(null); }}>
          <div className={styles.smallModal}>
            <h3 style={{ marginBottom: 16, fontSize: 16, fontWeight: 700 }}>🚩 Report Video #{reportModal}</h3>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16 }}>Why are you reporting this video?</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {REPORT_REASONS.map(r => (
                <button key={r} className={styles.reportBtn} onClick={() => submitReport(r)}>
                  {r.charAt(0).toUpperCase() + r.slice(1)}
                </button>
              ))}
            </div>
            <button className={styles.cancelBtn} onClick={() => setReportModal(null)} style={{ marginTop: 12 }}>Cancel</button>
          </div>
        </div>
      )}

      {/* ── DELETE MODAL (admin/advisor) ── */}
      {deleteModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setDeleteModal(null); }}>
          <div className={styles.smallModal}>
            <h3 style={{ marginBottom: 8, fontSize: 16, fontWeight: 700, color: '#f87171' }}>🗑 Delete Video #{deleteModal.id}?</h3>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16 }}>Select a reason. This will be logged in the audit trail.</p>
            <select className="input" value={deleteReason} onChange={e => setDeleteReason(e.target.value)} style={{ marginBottom: 16, width: '100%' }}>
              {['duplicate', 'fake', 'nothing', 'broken', 'restricted'].map(r => (
                <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>
              ))}
            </select>
            <div style={{ display: 'flex', gap: 10 }}>
              <button style={{ flex: 1, padding: '10px', borderRadius: 10, border: 'none', background: 'rgba(239,68,68,.15)', color: '#f87171', fontWeight: 700, cursor: 'pointer' }}
                onClick={() => handleDelete(deleteModal.id)}>🗑 Delete</button>
              <button style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid rgba(255,255,255,.1)', background: 'transparent', color: 'rgba(255,255,255,.6)', cursor: 'pointer' }}
                onClick={() => setDeleteModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── EDIT TITLE MODAL (admin/advisor) ── */}
      {editTitleModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) { setEditTitleModal(null); } }}>
          <div className={styles.smallModal}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <span style={{ fontSize: 22 }}>✏️</span>
              <div>
                <h3 style={{ fontWeight: 800, fontSize: 16, margin: 0 }}>Set Video Title</h3>
                <p style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', margin: 0 }}>Video #{editTitleModal.id} · visible to all users</p>
              </div>
            </div>
            <input
              className="input"
              style={{ width: '100%', marginTop: 16, marginBottom: 16 }}
              placeholder={`e.g. ${videoTitle(editTitleModal.id)}`}
              value={editTitleInput}
              maxLength={80}
              autoFocus
              onChange={e => setEditTitleInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveVideoTitle(); if (e.key === 'Escape') { setEditTitleModal(null); } }}
            />
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,.35)', marginBottom: 14, textAlign: 'right' }}>{editTitleInput.length}/80</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                style={{ flex: 1, padding: '11px', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#ec4899,#8b5cf6)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: editTitleSaving ? 0.6 : 1 }}
                onClick={saveVideoTitle}
                disabled={editTitleSaving}
              >
                {editTitleSaving ? 'Saving...' : '✓ Save Title'}
              </button>
              {videoTitles[String(editTitleModal.id)] && (
                <button
                  style={{ padding: '11px 16px', borderRadius: 12, border: '1px solid rgba(239,68,68,.3)', background: 'rgba(239,68,68,.1)', color: '#f87171', fontWeight: 600, cursor: 'pointer' }}
                  onClick={() => { setEditTitleInput(''); saveVideoTitle(); }}
                  title="Remove custom title"
                >🗑</button>
              )}
              <button
                style={{ padding: '11px 16px', borderRadius: 12, border: '1px solid rgba(255,255,255,.1)', background: 'transparent', color: 'rgba(255,255,255,.6)', cursor: 'pointer' }}
                onClick={() => setEditTitleModal(null)}
              >Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Quick Curate Flash Toast (admin/advisor) ── */}
      {quickCurateFlash && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: 'linear-gradient(135deg,#1a0533,#2d0050)', border: '1px solid rgba(124,58,237,.5)',
          borderRadius: 12, padding: '12px 22px', zIndex: 9998, fontSize: 14, fontWeight: 700,
          color: '#e2e8f0', boxShadow: '0 8px 32px rgba(0,0,0,.6)', whiteSpace: 'nowrap',
          animation: 'fadeIn .2s ease',
        }}>
          {quickCurateFlash}
        </div>
      )}

      {/* ── GUEST LIMIT / LOGIN PROMPT MODAL ── */}
      {guestAuthModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.88)', backdropFilter:'blur(14px)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}
          onClick={() => setGuestAuthModal(false)}>
          <div style={{ background:'linear-gradient(145deg,#18032b,#24053d)', border:'1px solid rgba(139,92,246,.4)', borderRadius:24, padding:'34px 26px', maxWidth:430, width:'100%', textAlign:'center', boxShadow:'0 0 80px rgba(124,58,237,.45)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize:54, marginBottom:10, lineHeight:1 }}>🔑</div>
            <h2 style={{ fontSize:22, fontWeight:900, margin:'0 0 8px', background:'linear-gradient(135deg,#c4b5fd,#ec4899)', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>
              Guest Free Limit Reached ({viewStatus?.limit ?? 2}/{viewStatus?.limit ?? 2})
            </h2>
            <p style={{ color:'rgba(255,255,255,.72)', marginBottom:14, lineHeight:1.65, fontSize:14 }}>
              You&apos;ve watched your <strong style={{color:'#f59e0b'}}>{viewStatus?.limit ?? 2} free guest videos</strong> for this 24h window.
              {viewStatus?.resetLabel ? <> Guest quota resets in <strong style={{color:'#4ade80'}}>{viewStatus.resetLabel}</strong>.</> : ''}
            </p>
            <div style={{ background:'rgba(255,255,255,.05)', border:'1px solid rgba(255,255,255,.1)', borderRadius:14, padding:'12px 14px', marginBottom:18, fontSize:13, color:'rgba(255,255,255,.8)', textAlign:'left', lineHeight:1.6 }}>
              <div>✅ <strong>Free Account:</strong> Watch <strong>{viewStatus?.userLimit ?? 5} videos every 24h</strong> + Bookmarks + History</div>
              <div>👑 <strong>VIP Premium (from ₹59):</strong> <strong>Unlimited videos</strong>, 60%+ VIP collection, Downloads &amp; Zero Ads</div>
            </div>
            <a href="/register" style={{ display:'block', width:'100%', padding:'14px 0', borderRadius:12, border:'none', background:'linear-gradient(135deg,#7c3aed,#ec4899)', color:'#fff', fontWeight:800, fontSize:15, marginBottom:10, textDecoration:'none' }}>
              🚀 Create Free Account (Unlock {viewStatus?.userLimit ?? 5} Daily)
            </a>
            <a href="/login" style={{ display:'block', width:'100%', padding:'12px 0', borderRadius:12, border:'1px solid rgba(255,255,255,.2)', background:'rgba(255,255,255,.08)', color:'#fff', fontWeight:700, fontSize:14, marginBottom:10, textDecoration:'none' }}>
              🔑 Already Have Account? Login
            </a>
            <a href="/premium" style={{ display:'block', width:'100%', padding:'11px 0', borderRadius:12, border:'1px solid rgba(245,158,11,.4)', background:'rgba(245,158,11,.12)', color:'#fbbf24', fontWeight:800, fontSize:13, marginBottom:10, textDecoration:'none' }}>
              💎 Or Go VIP Unlimited (₹5/day) →
            </a>
            <button onClick={() => setGuestAuthModal(false)}
              style={{ background:'none', border:'none', color:'rgba(255,255,255,.45)', padding:'8px 0', width:'100%', cursor:'pointer', fontSize:13 }}>
              Continue Browsing Previews
            </button>
          </div>
        </div>
      )}

      {/* ── UPGRADE MODAL (PREMIUM FOMO) ── */}
      {/* ── VIP / Insta Viral Premium Block ── */}
      {instaViralBlock && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.88)', backdropFilter:'blur(14px)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}
          onClick={() => setInstaViralBlock(false)}>
          <div style={{ background:'linear-gradient(135deg,#1a0030,#2d0050)', border:'1px solid rgba(236,72,153,.35)', borderRadius:24, padding:'34px 28px', maxWidth:420, width:'100%', textAlign:'center', boxShadow:'0 0 80px rgba(124,58,237,.5)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize:60, marginBottom:10, lineHeight:1 }}>💎</div>
            <h2 style={{ fontSize:22, fontWeight:900, margin:'0 0 10px', background:'linear-gradient(135deg,#ec4899,#a855f7)', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>Exclusive VIP Video</h2>
            <p style={{ color:'rgba(255,255,255,.7)', marginBottom:16, lineHeight:1.65, fontSize:14 }}>
              This video belongs to our <strong style={{color:'#f59e0b'}}>VIP Collection</strong> (unlocks all 60%+ locked clips + Insta Viral + HD downloads + unlimited daily watches).
            </p>
            <div style={{ background:'rgba(245,158,11,.1)', border:'1px solid rgba(245,158,11,.28)', borderRadius:12, padding:'9px 12px', marginBottom:18, fontSize:12, color:'#fbbf24', fontWeight:700 }}>
              ⚡ Instant Activation · Starts at just ₹100 (₹5/day) · Sale ends <SaleCountdown />
            </div>
            <button onClick={() => window.location.href='/premium'}
              style={{ width:'100%', padding:'15px 0', borderRadius:12, border:'none', cursor:'pointer', background:'linear-gradient(135deg,#7c3aed,#ec4899)', color:'#fff', fontWeight:800, fontSize:16, marginBottom:10, letterSpacing:.3 }}>
              🚀 Unlock All VIP Videos Now
            </button>
            {!user && (
              <a href="/login"
                style={{ display:'block', width:'100%', padding:'12px 0', borderRadius:12, border:'1px solid rgba(255,255,255,.2)', background:'rgba(255,255,255,.08)', color:'#fff', fontWeight:700, fontSize:13, marginBottom:10, textDecoration:'none' }}>
                🔑 Already have Premium? Login here
              </a>
            )}
            <button onClick={() => setInstaViralBlock(false)}
              style={{ background:'none', border:'1px solid rgba(255,255,255,.12)', color:'rgba(255,255,255,.5)', padding:'10px 0', width:'100%', borderRadius:10, cursor:'pointer', fontSize:13 }}>
              Maybe Later
            </button>
          </div>
        </div>
      )}

      {showUpgrade && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setShowUpgrade(false); }}>
          <div className={styles.upgradeBox} style={{ maxWidth: 520, background: 'linear-gradient(145deg,rgba(20,15,30,.95),rgba(10,5,15,.98))', border: '1px solid rgba(236,72,153,.3)', backdropFilter: 'blur(20px)', boxShadow: '0 30px 100px rgba(236,72,153,.2)', overflow: 'visible', padding: '32px 24px 24px' }}>

            {/* Timer badge */}
            <div style={{ position: 'absolute', top: -18, left: '50%', transform: 'translateX(-50%)', background: 'linear-gradient(90deg,#ec4899,#8b5cf6)', padding: '6px 18px', borderRadius: 20, fontSize: 12, fontWeight: 800, color: '#fff', boxShadow: '0 10px 20px rgba(236,72,153,.4)', letterSpacing: '.05em', whiteSpace: 'nowrap', zIndex: 10 }}>
              ⏰ LIMITED TIME OFFER: <SaleCountdown />
            </div>

            <div style={{ textAlign: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 44 }}>💎</div>
              <h2 style={{ margin: '8px 0 6px', fontSize: 22, fontWeight: 900, background: 'linear-gradient(to right,#fbcfe8,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>Premium Access</h2>
              <p style={{ fontSize: 13, color: 'rgba(255,255,255,.65)', margin: 0, lineHeight: 1.6 }}>
                {upgradeInfo?.limitMsg
                  ? upgradeInfo.limitMsg
                  : upgradeInfo?.resetLabel
                    ? <>You&apos;ve watched all <strong>{upgradeInfo?.limit ?? 5}</strong> free videos. Your daily quota resets in <strong style={{ color: '#4ade80' }}>{upgradeInfo.resetLabel}</strong> (after 24 hours).</>
                    : upgradeInfo?.hoursLeft
                      ? `You've watched all ${upgradeInfo?.limit ?? 5} free videos. Resets in ${upgradeInfo.hoursLeft}h or upgrade now.`
                      : `You've used all your free videos in the last 24h. Upgrade for unlimited access.`}
              </p>
            </div>

            {/* Plan cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(105px,1fr))', gap: 10, marginBottom: 16 }}>
              {(plans ? Object.values(plans) : [
                { id: 'trial', label: 'Trial Pass', price: 59, originalPrice: 99, days: 7, icon: '🔥', color: '#ec4899' },
                { id: 'basic', label: 'Basic', price: 100, originalPrice: 200, days: 20, icon: '⚡', color: '#7c3aed' },
                { id: 'plus', label: 'Plus', price: 300, originalPrice: 500, days: 90, icon: '🚀', color: '#0ea5e9', popular: true },
                { id: 'pro', label: 'Pro', price: 599, originalPrice: 999, days: 730, icon: '👑', color: '#f59e0b' },
              ]).map(p => {
                const save = (p.originalPrice || 0) - (p.price || 0);
                return (
                  <div key={p.id} onClick={() => window.location.href = '/premium'}
                    style={{ position: 'relative', padding: '14px 10px', borderRadius: 14, border: `1px solid ${p.popular ? p.color : 'rgba(255,255,255,.1)'}`, background: p.popular ? `${p.color}18` : 'rgba(255,255,255,.04)', cursor: 'pointer', textAlign: 'center', transition: 'transform .2s' }}
                    onMouseOver={e => e.currentTarget.style.transform = 'scale(1.04)'}
                    onMouseOut={e => e.currentTarget.style.transform = 'scale(1)'}
                  >
                    {p.popular && <div style={{ position: 'absolute', top: -10, left: '50%', transform: 'translateX(-50%)', background: p.color, color: '#fff', fontSize: 9, fontWeight: 800, padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap' }}>POPULAR</div>}
                    <div style={{ fontSize: 22, marginBottom: 4 }}>{p.icon}</div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,.5)', textTransform: 'uppercase', marginBottom: 4 }}>{p.label}</div>
                    {p.originalPrice && <div style={{ fontSize: 11, color: 'rgba(255,255,255,.3)', textDecoration: 'line-through' }}>₹{p.originalPrice}</div>}
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#fff' }}>₹{p.price}</div>
                    <div style={{ fontSize: 10, color: 'rgba(255,255,255,.4)' }}>{p.days} days</div>
                    {save > 0 && <div style={{ fontSize: 10, color: '#4ade80', fontWeight: 700, marginTop: 4 }}>Save ₹{save}</div>}
                  </div>
                );
              })}
            </div>

            <button style={{ width: '100%', padding: 16, background: 'linear-gradient(45deg,#ec4899,#8b5cf6)', borderRadius: 14, border: 'none', color: '#fff', fontSize: 16, fontWeight: 800, cursor: 'pointer', boxShadow: '0 10px 30px rgba(236,72,153,.4)' }} onClick={() => window.location.href = '/premium'}>
              View All Plans →
            </button>
            <button className={styles.upgradeSkip} style={{ marginTop: 12 }} onClick={() => setShowUpgrade(false)}>Maybe Later</button>
          </div>
        </div>
      )}

      {/* ── PREMIUM INFO MODAL ── */}

      {premiumInfo && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setPremiumInfo(null); }}>
          <div className={styles.smallModal} style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>👑</div>
            <h3 style={{ marginBottom: 8, fontWeight: 800 }}>You're Premium!</h3>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16 }}>
              Unlimited access to all videos. Enjoy!
            </p>
            {premiumInfo.expiresAt && (
              <p style={{ fontSize: 12, color: '#f59e0b', marginBottom: 16 }}>
                Expires: {new Date(premiumInfo.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              </p>
            )}
            <button className={styles.btnPrimary} onClick={() => window.location.href = '/premium'}>Extend Plan →</button>
            <button className={styles.cancelBtn} onClick={() => setPremiumInfo(null)} style={{ marginTop: 8 }}>Close</button>
          </div>
        </div>
      )}
      {/* ── CHANGE PASSWORD MODAL ── */}
      {changePwdModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setChangePwdModal(false); }}>
          <div className={styles.smallModal}>
            <h3 style={{ marginBottom: 4, fontWeight: 800, fontSize: 16 }}>🔑 Change Password</h3>
            <p style={{ fontSize: 12, color: 'rgba(255,255,255,.4)', marginBottom: 18 }}>Update your account password</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="input" type="password" placeholder="Current password"
                value={pwdForm.old} onChange={e => setPwdForm(p => ({ ...p, old: e.target.value }))} />
              <input className="input" type="password" placeholder="New password (min 6 chars)"
                value={pwdForm.new} onChange={e => setPwdForm(p => ({ ...p, new: e.target.value }))} />
              <input className="input" type="password" placeholder="Confirm new password"
                value={pwdForm.confirm} onChange={e => setPwdForm(p => ({ ...p, confirm: e.target.value }))} />
            </div>
            {pwdMsg && (
              <div style={{
                marginTop: 10, padding: '8px 12px', borderRadius: 10, fontSize: 13,
                background: pwdMsg.startsWith('\u2713') ? 'rgba(16,185,129,.15)' : 'rgba(239,68,68,.12)',
                border: `1px solid ${pwdMsg.startsWith('\u2713') ? 'rgba(16,185,129,.3)' : 'rgba(239,68,68,.25)'}`,
                color: pwdMsg.startsWith('\u2713') ? '#34d399' : '#f87171'
              }}>
                {pwdMsg}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button style={{ flex: 1, padding: '11px', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                onClick={changePassword}>Save Password</button>
              <button className={styles.cancelBtn} style={{ flex: 1 }} onClick={() => { setChangePwdModal(false); setPwdMsg(''); setPwdForm({ old: '', new: '', confirm: '' }); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── DOWNLOAD: PREMIUM ONLY MODAL ── */}
      {downloadUpgradeModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setDownloadUpgradeModal(false); }}>
          <div className={styles.smallModal} style={{ textAlign: 'center', maxWidth: 400, position: 'relative' }}>
            <div style={{ fontSize: 44, marginBottom: 10 }}>⬇️</div>
            <h3 style={{ fontWeight: 900, fontSize: 19, marginBottom: 6, background: 'linear-gradient(to right,#a78bfa,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              Downloads are Premium Only
            </h3>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16, lineHeight: 1.6 }}>
              Upgrade to Premium to download videos and watch them offline anytime.
            </p>
            <div style={{ padding: '8px 14px', background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.25)', borderRadius: 12, marginBottom: 16, fontSize: 12, fontWeight: 600 }}>
              🔥 Flash Sale ends in <strong style={{ fontFamily: 'Courier New', color: '#f59e0b' }}><SaleCountdown /></strong>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(88px,1fr))', gap: 8, marginBottom: 18 }}>
              {[
                { label: 'Trial', icon: '🔥', price: plans?.trial?.price || 59, color: '#ec4899' },
                { label: 'Basic', icon: '⚡', price: plans?.basic?.price || 100, color: '#7c3aed' },
                { label: 'Plus', icon: '🚀', price: plans?.plus?.price || 300, color: '#0ea5e9', popular: true },
                { label: 'Pro', icon: '👑', price: plans?.pro?.price || 599, color: '#f59e0b' },
              ].map(p => (
                <div key={p.label} style={{ padding: '12px 6px', background: p.popular ? `${p.color}20` : 'rgba(255,255,255,.04)', border: `1px solid ${p.popular ? p.color : 'rgba(255,255,255,.1)'}`, borderRadius: 12, cursor: 'pointer' }}
                  onClick={() => window.location.href = '/premium'}>
                  <div style={{ fontSize: 18 }}>{p.icon}</div>
                  <div style={{ fontWeight: 700, fontSize: 12, marginTop: 4 }}>{p.label}</div>
                  <div style={{ fontWeight: 900, fontSize: 16, color: p.color }}>₹{p.price}</div>
                </div>
              ))}
            </div>
            <Link href="/premium" style={{ display: 'block', padding: '13px', borderRadius: 12, background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontWeight: 800, fontSize: 14, textDecoration: 'none', marginBottom: 8, boxShadow: '0 6px 20px rgba(124,58,237,.4)' }}>
              👑 Upgrade to Premium →
            </Link>
            <button className={styles.cancelBtn} onClick={() => setDownloadUpgradeModal(false)}>Maybe later</button>
          </div>
        </div>
      )}

      {/* ── BOOKMARK LIMIT MODAL (free users: max 8) ── */}
      {bookmarkLimitModal && (
        <div className={styles.modalBg} onClick={e => { if (e.target === e.currentTarget) setBookmarkLimitModal(false); }}>
          <div className={styles.smallModal} style={{ textAlign: 'center', maxWidth: 380 }}>
            <div style={{ fontSize: 44, marginBottom: 10 }}>🔖</div>
            <h3 style={{ fontWeight: 900, fontSize: 18, marginBottom: 6 }}>Bookmark Limit Reached</h3>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 6, lineHeight: 1.6 }}>
              Free accounts can save up to <strong style={{ color: '#f59e0b' }}>8 bookmarks</strong>.
            </p>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16, lineHeight: 1.6 }}>
              Upgrade to Premium for <strong style={{ color: '#4ade80' }}>unlimited bookmarks</strong> + downloads + unlimited watches!
            </p>
            <div style={{ padding: '8px 14px', background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.25)', borderRadius: 12, marginBottom: 16, fontSize: 12, fontWeight: 600 }}>
              🔥 Sale ends in <strong style={{ fontFamily: 'Courier New', color: '#f59e0b' }}><SaleCountdown /></strong>
            </div>
            <Link href="/premium" style={{ display: 'block', padding: '13px', borderRadius: 12, background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontWeight: 800, fontSize: 14, textDecoration: 'none', marginBottom: 8, boxShadow: '0 6px 20px rgba(124,58,237,.4)' }}>
              👑 Upgrade Now →
            </Link>
            <button className={styles.cancelBtn} onClick={() => setBookmarkLimitModal(false)}>Stay Free</button>
          </div>
        </div>
      )}

      {/* ── STREAK CLICK-TO-CLAIM 7-DAY CHECK-IN MODAL ── */}
      {streakModalOpen && user && streakInfo && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.8)', backdropFilter: 'blur(10px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={() => setStreakModalOpen(false)}>
          <div style={{ background: 'linear-gradient(145deg,#180628,#0d0318)', border: '1px solid rgba(245,158,11,.45)', borderRadius: 22, padding: '26px 22px', maxWidth: 400, width: '100%', textAlign: 'center', boxShadow: '0 24px 60px rgba(0,0,0,.85)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 42, marginBottom: 6 }}>🔥</div>
            <h3 style={{ fontSize: 19, fontWeight: 900, margin: '0 0 6px', color: '#fbbf24' }}>
              7-Day Daily Streak Reward
            </h3>
            <p style={{ fontSize: 12.5, color: 'rgba(255,255,255,.7)', margin: '0 0 16px', lineHeight: 1.5 }}>
              Click check-in every day to grow your streak! Complete <strong>7 days</strong> to unlock <strong style={{ color: '#f472b6' }}>1 FREE Day VIP Premium</strong>.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 18 }}>
              {[1, 2, 3, 4, 5, 6, 7].map(day => {
                const done = (streakInfo.streak || 0) >= day;
                return (
                  <div key={day} style={{
                    padding: '8px 2px',
                    borderRadius: 10,
                    background: done ? 'linear-gradient(135deg,#f59e0b,#ec4899)' : 'rgba(255,255,255,.06)',
                    border: done ? 'none' : '1px solid rgba(255,255,255,.12)',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 800,
                  }}>
                    <div>{day === 7 ? '👑' : done ? '✓' : '•'}</div>
                    <div style={{ fontSize: 9.5, marginTop: 2 }}>D{day}</div>
                  </div>
                );
              })}
            </div>
            {streakInfo.checkedInToday ? (
              <div style={{ padding: '11px 14px', borderRadius: 12, background: 'rgba(16,185,129,.14)', border: '1px solid rgba(16,185,129,.35)', color: '#6ee7b7', fontWeight: 800, fontSize: 13, marginBottom: 10 }}>
                ✅ Day {streakInfo.streak}/7 Checked In Today! Come back tomorrow.
              </div>
            ) : (
              <button
                type="button"
                disabled={streakClaiming}
                onClick={async () => {
                  setStreakClaiming(true);
                  try {
                    const r = await fetch('/api/hwasi/streak', { method: 'POST' });
                    const d = await r.json();
                    if (d?.ok) {
                      setStreakInfo(d);
                      if (d.justUnlockedVip) {
                        setStreakModalOpen(false);
                        setStreakBanner('🔥 7-Day Streak Complete! You just unlocked 1 FREE Day of VIP Premium!');
                        setIsPremium(true);
                      }
                    }
                  } finally {
                    setStreakClaiming(false);
                  }
                }}
                style={{ width: '100%', padding: '13px', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#f59e0b,#ec4899)', color: '#fff', fontWeight: 900, fontSize: 14, cursor: 'pointer', marginBottom: 10 }}
              >
                {streakClaiming ? 'Claiming Check-In…' : `🔥 Claim Day ${(streakInfo.streak || 0) + 1} Streak Check-In`}
              </button>
            )}
            <button type="button" onClick={() => setStreakModalOpen(false)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.5)', fontSize: 12.5, cursor: 'pointer' }}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* ── STREAK 7-DAY FREE VIP POPUP ── */}
      {streakBanner && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.82)', backdropFilter: 'blur(12px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={() => setStreakBanner('')}>
          <div style={{ background: 'linear-gradient(135deg,#1f062b,#2e0b42)', border: '1px solid rgba(245,158,11,.5)', borderRadius: 24, padding: '34px 26px', maxWidth: 420, width: '100%', textAlign: 'center', boxShadow: '0 24px 70px rgba(245,158,11,.3)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 64, marginBottom: 10 }}>🔥</div>
            <h2 style={{ fontSize: 23, fontWeight: 900, margin: '0 0 8px', background: 'linear-gradient(135deg,#fbbf24,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              7-Day Streak Reward!
            </h2>
            <p style={{ fontSize: 14, color: 'rgba(255,255,255,.8)', lineHeight: 1.65, marginBottom: 20 }}>
              {streakBanner}
            </p>
            <button onClick={() => setStreakBanner('')} style={{ width: '100%', padding: 14, borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#f59e0b,#ec4899)', color: '#fff', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
              🎬 Start Unlimited VIP Watching
            </button>
          </div>
        </div>
      )}

      {/* ── PREMIUM WELCOME POPUP ── */}
      {premiumWelcomePopup && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.8)', backdropFilter: 'blur(12px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ position: 'relative', background: 'linear-gradient(135deg,#0f0518,#1a0533)', border: '1px solid rgba(245,158,11,.4)', borderRadius: 24, padding: 36, width: '100%', maxWidth: 460, textAlign: 'center', boxShadow: '0 40px 100px rgba(245,158,11,.2),0 0 0 1px rgba(255,255,255,.05)', overflow: 'hidden' }}>
            {/* Glow effects */}
            <div style={{ position: 'absolute', top: -60, left: '50%', transform: 'translateX(-50%)', width: 300, height: 200, background: 'radial-gradient(ellipse,rgba(245,158,11,.25),transparent 70%)', pointerEvents: 'none' }} />
            <div style={{ fontSize: 72, marginBottom: 4, animation: 'bounce 1s ease infinite', display: 'inline-block' }}>👑</div>
            <style>{`@keyframes bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}} @keyframes shine{0%{opacity:.5}50%{opacity:1}100%{opacity:.5}}`}</style>
            <h2 style={{ fontSize: 26, fontWeight: 900, margin: '12px 0 6px', background: 'linear-gradient(to right,#fbbf24,#f59e0b,#fbbf24)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundSize: '200%', animation: 'shine 2s ease infinite' }}>
              You're Premium Now! 🎉
            </h2>
            <p style={{ fontSize: 14, color: 'rgba(255,255,255,.6)', lineHeight: 1.8, marginBottom: 6 }}>
              Welcome to the premium experience. You now have <strong style={{ color: '#fbbf24' }}>unlimited access</strong> to all videos!
            </p>
            {viewStatus?.expiresAt && (
              <div style={{ display: 'inline-block', padding: '8px 18px', background: 'rgba(245,158,11,.12)', border: '1px solid rgba(245,158,11,.3)', borderRadius: 50, fontSize: 13, color: '#fbbf24', fontWeight: 700, marginBottom: 16 }}>
                ✅ Active until {new Date(viewStatus.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
              <button
                style={{ flex: 1, padding: '14px', borderRadius: 14, border: 'none', background: 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#fff', fontWeight: 900, fontSize: 15, cursor: 'pointer', boxShadow: '0 8px 24px rgba(245,158,11,.35)' }}
                onClick={() => setPremiumWelcomePopup(false)}
              >🎬 Start Watching</button>
            </div>
          </div>
        </div>
      )}

      {/* Admin message */}
      {adminMessage && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', backdropFilter: 'blur(8px)', zIndex: 9998, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: adminMessage.type === 'utr_rejected' ? 'linear-gradient(135deg,#1a0505,#2d0a0a)' : 'linear-gradient(135deg,#130a20,#1a0d2e)', border: `1px solid ${adminMessage.type === 'utr_rejected' ? 'rgba(248,113,113,.4)' : 'rgba(251,191,36,.4)'}`, borderRadius: 20, padding: 28, width: '100%', maxWidth: 420, textAlign: 'center', boxShadow: '0 30px 80px rgba(0,0,0,.7)' }}>
            <div style={{ fontSize: 48, marginBottom: 10 }}>{adminMessage.type === 'utr_rejected' ? '❌' : adminMessage.type === 'ticket_reply' ? '💬' : '⚠️'}</div>
            <h3 style={{ fontWeight: 900, fontSize: 18, color: adminMessage.type === 'utr_rejected' ? '#f87171' : '#fbbf24', marginBottom: 8 }}>
              {adminMessage.type === 'utr_rejected' ? 'Payment Verification Failed' : adminMessage.type === 'ticket_reply' ? 'Support Desk Reply' : 'Admin Notice'}
            </h3>
            <p style={{ fontSize: 14, color: 'rgba(255,255,255,.75)', lineHeight: 1.7, marginBottom: 20, whiteSpace: 'pre-wrap' }}>{adminMessage.message}</p>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,.3)', marginBottom: 16 }}>From: {adminMessage.from} · {new Date(adminMessage.timestamp).toLocaleString('en-IN')}</div>
            {adminMessage.type === 'ticket_reply' && (
              <button style={{ padding: '11px 24px', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', marginBottom: 8, width: '100%' }}
                onClick={() => { setAdminMessage(null); openProfile('support'); }}>
                🎧 View in Support Desk →
              </button>
            )}
            {adminMessage.type === 'utr_rejected' && (
              <button style={{ padding: '11px 24px', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', marginBottom: 8, width: '100%' }}
                onClick={() => { setAdminMessage(null); window.location.href = '/premium'; }}>
                🔄 Resubmit Payment
              </button>
            )}
            <button
              style={{ padding: '11px 28px', borderRadius: 12, border: 'none', background: adminMessage.type === 'utr_rejected' ? 'rgba(255,255,255,.1)' : 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#fff', fontWeight: 800, fontSize: 14, cursor: 'pointer', width: '100%' }}
              onClick={() => setAdminMessage(null)}
            >✓ I Understand</button>
          </div>
        </div>
      )}

      {/* ── Home Page Push Notification Ad + Desktop Instant Message (Non-VIP & Guests Only) ── */}
      {adsConfig?.adsEnabled && adsConfig?.pushZoneId && !isPrem && !isPrivileged && (
        <ExoClickZone
          zoneSpec={adsConfig.pushZoneId}
          defaultSuffix="29"
          classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
        />
      )}
      {adsConfig?.adsEnabled && adsConfig?.inPagePushZoneId && !isPrem && !isPrivileged && (
        <ExoClickZone
          zoneSpec={adsConfig.inPagePushZoneId}
          defaultSuffix="42"
          classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
        />
      )}
      {isDesktopAds && adsConfig?.adsEnabled && adsConfig?.webInstantMsgZoneId && !isPrem && !isPrivileged && (
        <ExoClickZone
          zoneSpec={adsConfig.webInstantMsgZoneId}
          defaultSuffix="6"
          classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
        />
      )}

      </div>
    </div>
  );
}

/* ════════════════════════════════════
   ProfileView — iTeraPlay style tabs
   ════════════════════════════════════ */
function ProfileView({ user, viewStatus, plans, myHistory, bookmarkIds, streakInfo, referralInfo, initialTab = 'account', onTabChange, onClose, onChangePwd, onLogout }) {
  const [tab, setTab] = useState(initialTab || 'account');
  const [refCopied, setRefCopied] = useState(false);
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [email, setEmail] = useState(user.email || '');
  const [accountUsername, setAccountUsername] = useState(user.username || '');
  const [saveMsg, setSaveMsg] = useState('');

  // Load live registered email & username from Redis (/api/hwasi/users/me)
  useEffect(() => {
    fetch('/api/hwasi/users/me')
      .then(r => r.ok ? r.json() : null)
      .then(me => {
        if (!me || me.error) return;
        if (me.username) setAccountUsername(me.username);
        if (me.displayName !== undefined) setDisplayName(prev => prev || me.displayName || '');
        if (me.email !== undefined) setEmail(me.email || '');
      })
      .catch(() => {});
  }, []);
  const [sessions, setSessions] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pwdForm, setPwdForm] = useState({ old: '', new: '', confirm: '' });
  const [pwdMsg, setPwdMsg] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [accessKeyCode, setAccessKeyCode] = useState('');
  const [accessKeyMsg, setAccessKeyMsg] = useState(null);
  const [accessKeyLoading, setAccessKeyLoading] = useState(false);
  const [tickets, setTickets] = useState([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMsg, setTicketMsg] = useState('');
  const [ticketCategory, setTicketCategory] = useState('Access Key / Payment');
  const [ticketCreating, setTicketCreating] = useState(false);
  const [ticketFormOpen, setTicketFormOpen] = useState(false);
  const [ticketSubmitMsg, setTicketSubmitMsg] = useState(null);
  const [activeTicketId, setActiveTicketId] = useState(null);
  const [ticketFilter, setTicketFilter] = useState('all');
  const tabs = ['account', 'stats', 'sessions', 'subscriptions', 'transactions', 'support'];

  async function redeemAccessKey() {
    let raw = (accessKeyCode || '').trim().toUpperCase();
    if (!raw) return;
    if (!raw.startsWith('FC-') && raw.length === 9 && raw.includes('-')) {
      raw = 'FC-' + raw;
      setAccessKeyCode(raw);
    }
    setAccessKeyLoading(true);
    setAccessKeyMsg(null);
    try {
      const res = await fetch('/api/hwasi/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: raw }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.ok) {
        setAccessKeyMsg({ ok: true, text: '✓ Activated! ' + d.days + ' days ' + d.planName + ' plan.' });
        setTimeout(() => window.location.reload(), 1200);
      } else {
        if (d.usedAt) {
          const usedStr = new Date(d.usedAt).toLocaleString('en-IN', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
          setAccessKeyMsg({ ok: false, text: 'Already used on ' + usedStr });
        } else {
          setAccessKeyMsg({ ok: false, text: d.error || 'Invalid access key' });
        }
      }
    } catch {
      setAccessKeyMsg({ ok: false, text: 'Network error' });
    } finally {
      setAccessKeyLoading(false);
    }
  }

  // Real-time Support Tickets polling when viewing Support tab (only when visible)
  useEffect(() => {
    if (tab !== 'support') return;
    const fetchSupportTickets = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetch('/api/hwasi/tickets')
        .then(r => r.json())
        .then(d => {
          if (d.ok && Array.isArray(d.tickets)) {
            setTickets(d.tickets);
          }
        })
        .catch(() => {});
    };
    const timer = setInterval(fetchSupportTickets, 5000);
    return () => clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    if (tab === 'sessions') {
      setLoading(true);
      fetch('/api/hwasi/sessions/me').then(r => r.json()).then(d => setSessions(d.sessions || [])).catch(() => {}).finally(() => setLoading(false));
    }
    if (tab === 'transactions') {
      setLoading(true);
      fetch('/api/hwasi/utr').then(r => r.json()).then(d => setTransactions(d.submissions || [])).catch(() => {}).finally(() => setLoading(false));
    }
    if (tab === 'support') {
      setTicketsLoading(true);
      fetch('/api/hwasi/tickets').then(r => r.json()).then(d => setTickets(d.tickets || [])).catch(() => {}).finally(() => setTicketsLoading(false));
    }
  }, [tab]);


  async function submitTicket() {
    if (ticketSubject.trim().length < 3) {
      setTicketSubmitMsg({ ok: false, text: 'Subject must be at least 3 characters' });
      return;
    }
    if (ticketMsg.trim().length < 5) {
      setTicketSubmitMsg({ ok: false, text: 'Please provide more details in your message' });
      return;
    }
    setTicketCreating(true);
    setTicketSubmitMsg(null);
    try {
      const res = await fetch('/api/hwasi/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: ticketSubject.trim(), message: ticketMsg.trim(), category: ticketCategory }),
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        setTicketSubmitMsg({ ok: true, text: '✓ Ticket #' + d.ticket.id + ' submitted! Our team will reply shortly.' });
        setTickets(prev => [d.ticket, ...prev]);
        setTicketSubject('');
        setTicketMsg('');
        setTimeout(() => { setTicketFormOpen(false); setTicketSubmitMsg(null); }, 2500);
      } else {
        setTicketSubmitMsg({ ok: false, text: d.error || 'Failed to submit ticket' });
      }
    } catch {
      setTicketSubmitMsg({ ok: false, text: 'Network error submitting ticket' });
    } finally {
      setTicketCreating(false);
    }
  }

  async function toggleTicketDetail(t) {
    if (activeTicketId === t.id) {
      setActiveTicketId(null);
      return;
    }
    setActiveTicketId(t.id);
    if (t.userUnread) {
      fetch('/api/hwasi/tickets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: t.id, markRead: true }),
      }).catch(() => {});
      setTickets(prev => prev.map(x => x.id === t.id ? { ...x, userUnread: false } : x));
    }
  }

  async function markTicketResolved(ticketId) {
    try {
      const r = await fetch('/api/hwasi/tickets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId, status: 'resolved' }),
      });
      const d = await r.json();
      if (d.ok) {
        setTickets(prev => prev.map(x => x.id === ticketId ? { ...x, status: 'resolved' } : x));
      }
    } catch {}
  }

  async function saveAccount() {
    setSaveMsg('');
    try {
      const r = await fetch('/api/hwasi/users/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName, email }) });
      const d = await r.json();
      if (d.ok) setSaveMsg('✓ Saved!');
      else setSaveMsg(d.error || 'Failed');
    } catch { setSaveMsg('Network error'); }
  }

  async function changePassword() {
    setPwdMsg('');
    if (pwdForm.new !== pwdForm.confirm) { setPwdMsg('New passwords do not match'); return; }
    if (pwdForm.new.length < 6) { setPwdMsg('Password must be at least 6 characters'); return; }
    try {
      const r = await fetch('/api/hwasi/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldPassword: pwdForm.old, newPassword: pwdForm.new }) });
      const d = await r.json();
      if (!r.ok) { setPwdMsg(d.error || 'Failed'); return; }
      setPwdMsg('✓ Password changed!');
      setPwdForm({ old: '', new: '', confirm: '' });
    } catch { setPwdMsg('Network error'); }
  }

  async function revokeSession(sessionId) {
    await fetch('/api/hwasi/sessions', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }) }).catch(() => {});
    setSessions(p => p.filter(s => s.id !== sessionId));
  }

  const initials = (user.displayName || user.username || 'U').slice(0, 2).toUpperCase();
  const freeCount = (viewStatus?.viewsToday ?? viewStatus?.count) ?? 0;
  const freeLimit = viewStatus?.limit ?? 5;
  const planLabel = viewStatus?.isPremium ? (viewStatus?.plan ? viewStatus.plan.toUpperCase() : 'PREMIUM') : user.role === 'admin' ? 'ADMIN' : user.role === 'advisor' ? 'ADVISOR' : `FREE (${freeCount}/${freeLimit})`;
  const watchCount = myHistory?.length || 0;

  const inp = { background: 'var(--inp)', border: '1px solid var(--inp-brd)', borderRadius: 10, padding: '10px 14px', fontSize: 14, color: 'var(--text1)', width: '100%', outline: 'none', fontFamily: 'inherit' };

  return (
    <main style={{ flex: 1, padding: '24px 20px 60px', maxWidth: 720, width: '100%', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)', fontSize: 13, fontFamily: 'inherit', padding: '4px 8px', borderRadius: 8, transition: 'background .15s' }}
            onMouseOver={e => e.currentTarget.style.background = 'var(--shi)'} onMouseOut={e => e.currentTarget.style.background = 'none'}>
            ← Back
          </button>
        </div>
        <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text1)', margin: '0 0 4px' }}>Profile Settings</h1>
        <p style={{ fontSize: 13, color: 'var(--text3)', margin: 0 }}>Manage your account information and preferences</p>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--border)', marginBottom: 24, overflowX: 'auto', scrollbarWidth: 'none' }}>
        {tabs.map(t => (
          <button key={t} onClick={() => { setTab(t); onTabChange && onTabChange(t); }}
            style={{ padding: '10px 16px', background: 'none', border: 'none', borderBottom: tab === t ? '2px solid var(--accent)' : '2px solid transparent', color: tab === t ? 'var(--accent)' : 'var(--text3)', fontWeight: 700, fontSize: 13, cursor: 'pointer', textTransform: 'capitalize', whiteSpace: 'nowrap', fontFamily: 'inherit', transition: 'color .15s', marginBottom: -1 }}>
            {t === 'support' ? '🎧 Support / Help' : t === 'subscriptions' ? '👑 Subscriptions / Extend' : t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'support' && tickets.some(tk => tk.userUnread) && (
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#ef4444', display: 'inline-block', marginLeft: 4 }} />
            )}
          </button>
        ))}
      </div>

      {/* Account Tab */}
      {tab === 'account' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Account Info */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>👤 Account Info</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20 }}>
              <div style={{ width: 56, height: 56, borderRadius: 14, background: 'linear-gradient(135deg,#7c3aed,#ec4899)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, fontWeight: 800, color: '#fff', flexShrink: 0 }}>{initials}</div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text1)' }}>{displayName || user.displayName || accountUsername || user.username}</div>
                <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                  @{accountUsername || user.username}
                  {email ? ` · ${email}` : ''}
                </div>
                <div style={{ fontSize: 11, fontWeight: 800, color: viewStatus?.isPremium ? '#a78bfa' : '#f59e0b', textTransform: 'uppercase', letterSpacing: '.06em', marginTop: 3 }}>{planLabel}</div>
              </div>
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Username</label>
              <input style={{ ...inp, opacity: 0.78, cursor: 'not-allowed', fontFamily: 'monospace' }} value={`@${accountUsername || user.username || ''}`} readOnly />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Full Name</label>
                <input style={inp} value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Your name" />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Registered Email Address</label>
                <input style={inp} value={email} onChange={e => setEmail(e.target.value)} placeholder="your@email.com" type="email" />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button onClick={saveAccount}
                style={{ padding: '10px 22px', background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                Save Changes
              </button>
              {saveMsg && <span style={{ fontSize: 13, color: saveMsg.startsWith('✓') ? '#4ade80' : '#f87171' }}>{saveMsg}</span>}
            </div>
          </div>

          {/* 7-Day Login Streak Card */}
          <div style={{ background: 'linear-gradient(135deg,rgba(245,158,11,.08),rgba(236,72,153,.06))', border: '1px solid rgba(245,158,11,.28)', borderRadius: 16, padding: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: '#fbbf24', margin: 0 }}>🔥 7-Day Login Streak = 1 Day Free VIP</h2>
              <span style={{ fontSize: 12, fontWeight: 800, padding: '3px 10px', borderRadius: 999, background: 'rgba(245,158,11,.2)', color: '#fde68a' }}>
                Day {streakInfo?.streak ?? 1} / 7
              </span>
            </div>
            <p style={{ fontSize: 13, color: 'var(--text3)', margin: '0 0 12px', lineHeight: 1.55 }}>
              Open FapZora 7 consecutive days to automatically unlock <strong>24 hours of Free VIP Premium</strong>!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
              {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                const active = (streakInfo?.streak ?? 1) >= day;
                return (
                  <div key={day} style={{
                    textAlign: 'center', padding: '8px 4px', borderRadius: 10, fontSize: 11, fontWeight: 800,
                    background: active ? 'linear-gradient(135deg,#f59e0b,#ec4899)' : 'rgba(255,255,255,.05)',
                    border: active ? '1px solid #fbbf24' : '1px solid rgba(255,255,255,.1)',
                    color: active ? '#fff' : 'var(--text3)',
                  }}>
                    {day === 7 ? '👑 D7' : `D${day}`}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Referral Bonus Card (Admin ON/OFF controlled) */}
          <div style={{ background: referralInfo?.referralsEnabled ? 'linear-gradient(135deg,rgba(124,58,237,.1),rgba(14,165,233,.06))' : 'rgba(255,255,255,.03)', border: referralInfo?.referralsEnabled ? '1px solid rgba(139,92,246,.32)' : '1px solid rgba(255,255,255,.1)', borderRadius: 16, padding: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: referralInfo?.referralsEnabled ? '#c4b5fd' : 'var(--text2)', margin: 0 }}>🎁 Refer 2 Friends → Unlock 10 Videos/Day</h2>
              {referralInfo?.referralsEnabled ? (
                <span style={{ fontSize: 12, fontWeight: 800, padding: '3px 10px', borderRadius: 999, background: referralInfo?.bonusUnlocked ? 'rgba(34,197,94,.2)' : 'rgba(139,92,246,.22)', color: referralInfo?.bonusUnlocked ? '#4ade80' : '#ddd6fe' }}>
                  {referralInfo?.bonusUnlocked ? '✅ 10/Day Unlocked!' : `${referralInfo?.qualifiedCount ?? 0} / 2 Qualified`}
                </span>
              ) : (
                <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 10px', borderRadius: 999, background: 'rgba(245,158,11,.15)', border: '1px solid rgba(245,158,11,.3)', color: '#fbbf24' }}>
                  ⏸ Temporarily Paused
                </span>
              )}
            </div>
            {referralInfo?.referralsEnabled ? (
              <>
                <p style={{ fontSize: 13, color: 'var(--text3)', margin: '0 0 12px', lineHeight: 1.55 }}>
                  Share your link below. When <strong>2 friends register</strong> and each watch <strong>5 videos (hit their daily limit)</strong>, your free daily limit automatically doubles from <strong>5 → 10 videos/day</strong>!
                </p>
                {referralInfo?.referralUrl && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input readOnly value={referralInfo.referralUrl} style={{ ...inp, flex: 1, minWidth: 200, fontFamily: 'monospace', fontSize: 12 }} />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(referralInfo.referralUrl).catch(() => {});
                        setRefCopied(true);
                        setTimeout(() => setRefCopied(false), 2000);
                      }}
                      style={{ padding: '10px 18px', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#ec4899,#7c3aed)', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer' }}
                    >
                      {refCopied ? '✓ Copied!' : '📋 Copy Invite Link'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p style={{ fontSize: 13, color: 'var(--text3)', margin: 0, lineHeight: 1.6 }}>
                The Referral Program is unavailable right now and cannot be used at the moment. Want unlimited daily videos &amp; 60% VIP access immediately? Grab the <a href="/premium" style={{ color: '#facc15', fontWeight: 800, textDecoration: 'none' }}>₹59 7-Day Trial Pass →</a>
              </p>
            )}
          </div>

          {/* Change Password */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>🔒 Change Password</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Current Password</label>
                <div style={{ position: 'relative' }}>
                  <input style={inp} type={showOld ? 'text' : 'password'} placeholder="Enter current password" value={pwdForm.old} onChange={e => setPwdForm(p => ({ ...p, old: e.target.value }))} />
                  <button onClick={() => setShowOld(v => !v)} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)', fontSize: 14 }}>{showOld ? '🚵' : '👁'}</button>
                </div>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>New Password</label>
                <div style={{ position: 'relative' }}>
                  <input style={inp} type={showNew ? 'text' : 'password'} placeholder="Min 6 characters" value={pwdForm.new} onChange={e => setPwdForm(p => ({ ...p, new: e.target.value }))} />
                  <button onClick={() => setShowNew(v => !v)} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)', fontSize: 14 }}>{showNew ? '🚵' : '👁'}</button>
                </div>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Confirm New Password</label>
                <input style={inp} type="password" placeholder="Repeat new password" value={pwdForm.confirm} onChange={e => setPwdForm(p => ({ ...p, confirm: e.target.value }))} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button onClick={changePassword}
                  style={{ padding: '10px 22px', background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Update Password
                </button>
                {pwdMsg && <span style={{ fontSize: 13, color: pwdMsg.startsWith('✓') ? '#4ade80' : '#f87171' }}>{pwdMsg}</span>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stats Tab */}
      {tab === 'stats' && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>📊 Activity Stats</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {[
              { icon: '▶️', label: 'Watched Videos', value: watchCount, color: '#7c3aed' },
              { icon: '🔖', label: 'Saved Bookmarks', value: bookmarkIds.length, color: '#10b981' },
              { icon: '⬇️', label: 'Total Downloads', value: 0, color: '#ec4899' },
              { icon: '💎', label: planLabel, value: '', sub: viewStatus?.isPremium ? 'Premium Access' : 'Free Plan', color: '#f59e0b' },
              { icon: '📅', label: 'Joined On', value: '', sub: user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A', color: '#3b82f6' },
            ].map((s, i) => (
              <div key={i} style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 28 }}>{s.icon}</div>
                {s.value !== '' && <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--text1)' }}>{s.value}</div>}
                <div style={{ fontSize: 12, color: 'var(--text3)' }}>{s.label}</div>
                {s.sub && <div style={{ fontSize: 13, fontWeight: 700, color: s.color }}>{s.sub}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sessions Tab */}
      {tab === 'sessions' && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>📱 Active Sessions</h2>
          <p style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 20 }}>Your current login sessions across devices.</p>
          {loading ? <div style={{ textAlign: 'center', padding: 40, color: 'var(--text3)' }}>Loading...</div> :
            sessions.length === 0 ? <div style={{ textAlign: 'center', padding: 40, color: 'var(--text3)' }}>No active sessions found.</div> :
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {sessions.map((s, i) => (
                <div key={i} style={{ background: s.current ? 'rgba(16,185,129,.07)' : 'var(--surface2)', border: `1px solid ${s.current ? 'rgba(16,185,129,.3)' : 'var(--border)'}`, borderRadius: 14, padding: '16px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: 24 }}>{s.deviceIcon || '💻'}</span>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text1)' }}>{s.device || 'Unknown Device'}</span>
                          {s.current && <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 100, background: 'rgba(16,185,129,.2)', color: '#34d399', letterSpacing: '.04em' }}>✓ CURRENT</span>}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text3)' }}>{s.browser || 'Browser'} · {s.ip || '—'}</div>
                      </div>
                    </div>
                    {s.loginAt && <div style={{ fontSize: 11, color: 'var(--text3)' }}>🕐 Logged in: {new Date(s.loginAt).toLocaleString('en-IN', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}</div>}
                    {s.expiresAt && <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2 }}>⏳ Expires: {new Date(s.expiresAt).toLocaleString('en-IN', { day:'numeric', month:'short', year:'numeric' })}</div>}
                  </div>
                  {!s.current && (
                    <button onClick={() => {}}
                      style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: 'rgba(239,68,68,.12)', color: '#f87171', fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          }
        </div>
      )}


      {/* Subscriptions Tab */}
      {tab === 'subscriptions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 8 }}>👑 Subscription</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 16, background: viewStatus?.isPremium ? 'rgba(124,58,237,.1)' : 'rgba(245,158,11,.08)', border: `1px solid ${viewStatus?.isPremium ? 'rgba(124,58,237,.3)' : 'rgba(245,158,11,.25)'}`, borderRadius: 14, marginBottom: 20 }}>
              <div style={{ fontSize: 32 }}>{viewStatus?.isPremium ? '👑' : '🔒'}</div>
              <div>
                <div style={{ fontWeight: 800, fontSize: 16, color: viewStatus?.isPremium ? '#a78bfa' : '#f59e0b' }}>{viewStatus?.isPremium ? 'Premium Active' : 'Free Plan'}</div>
                {viewStatus?.isPremium && viewStatus.expiresAt && (
                  <div style={{ fontSize: 13, color: 'var(--text3)', marginTop: 2 }}>Expires: {new Date(viewStatus.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
                )}
                {!viewStatus?.isPremium && <div style={{ fontSize: 13, color: 'var(--text3)', marginTop: 2 }}>Upgrade for unlimited access</div>}
              </div>
            </div>
            {!viewStatus?.isPremium && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 10, marginBottom: 16 }}>
                {(plans ? Object.values(plans) : [{ id: 'trial', label: 'Trial Pass', price: 59, days: 7, icon: '🔥' }, { id: 'basic', label: 'Basic', price: 100, days: 20, icon: '⚡' }, { id: 'plus', label: 'Plus', price: 300, days: 90, icon: '🚀', popular: true }, { id: 'pro', label: 'Pro', price: 599, days: 730, icon: '👑' }]).map(p => (
                  <a key={p.id} href="/premium"
                    style={{ display: 'block', padding: '14px 8px', borderRadius: 14, border: p.popular ? '1px solid var(--accent)' : '1px solid var(--border)', background: p.popular ? 'var(--accent-s)' : 'var(--surface2)', textAlign: 'center', textDecoration: 'none', transition: 'transform .2s' }}
                    onMouseOver={e => e.currentTarget.style.transform = 'translateY(-2px)'} onMouseOut={e => e.currentTarget.style.transform = 'none'}>
                    <div style={{ fontSize: 22 }}>{p.icon}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text2)', margin: '4px 0 2px' }}>{p.label}</div>
                    <div style={{ fontSize: 18, fontWeight: 900, color: 'var(--text1)' }}>₹{p.price}</div>
                    <div style={{ fontSize: 10, color: 'var(--text3)' }}>{p.days} days</div>
                  </a>
                ))}
              </div>
            )}
            <a href="/premium"
              style={{ display: 'block', padding: '12px', borderRadius: 12, background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', fontWeight: 800, fontSize: 14, textDecoration: 'none', textAlign: 'center' }}>
              {viewStatus?.isPremium ? 'Extend Plan →' : '👑 Upgrade to Premium →'}
            </a>
            {/* Quick Access Key redemption */}
            <div style={{ marginTop: 20, paddingTop: 20, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text1)', marginBottom: 4 }}>🔑 Have an Access Key?</div>
              <p style={{ fontSize: 12, color: 'var(--text3)', margin: '0 0 10px' }}>Enter your FC-XXXX-XXXX key from ForUs:</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  style={{ ...inp, flex: 1, fontFamily: 'monospace', letterSpacing: '.06em', textAlign: 'center' }}
                  placeholder="FC-XXXX-XXXX"
                  value={accessKeyCode}
                  onChange={e => { setAccessKeyCode(e.target.value.toUpperCase()); setAccessKeyMsg(null); }}
                  onKeyDown={e => e.key === 'Enter' && redeemAccessKey()}
                />
                <button
                  onClick={redeemAccessKey}
                  disabled={accessKeyLoading || !accessKeyCode.trim()}
                  style={{ padding: '10px 18px', background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: accessKeyLoading || !accessKeyCode.trim() ? 'not-allowed' : 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                  {accessKeyLoading ? '...' : 'Activate'}
                </button>
              </div>
              {accessKeyMsg && (
                <div style={{ marginTop: 8, fontSize: 12, color: accessKeyMsg.ok ? '#4ade80' : '#f87171', padding: '6px 10px', background: accessKeyMsg.ok ? 'rgba(74,222,128,.1)' : 'rgba(239,68,68,.1)', borderRadius: 8, border: '1px solid ' + (accessKeyMsg.ok ? 'rgba(74,222,128,.2)' : 'rgba(239,68,68,.2)') }}>
                  {accessKeyMsg.text}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transactions Tab */}
      {tab === 'transactions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text1)', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>💳 My Transactions</h2>
              <button onClick={() => { setLoading(true); fetch('/api/hwasi/utr').then(r => r.json()).then(d => setTransactions(d.submissions || [])).catch(() => {}).finally(() => setLoading(false)); }}
                style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 14px', color: 'var(--text3)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>↻ Refresh</button>
            </div>
            {loading ? <div style={{ textAlign: 'center', padding: 40, color: 'var(--text3)' }}>Loading...</div> :
              transactions.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 40 }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>💳</div>
                  <div style={{ color: 'var(--text3)', fontSize: 14, marginBottom: 4 }}>No transactions yet</div>
                  <div style={{ color: 'var(--text3)', fontSize: 12, marginBottom: 16 }}>When you activate an Access Key or submit a payment, it will appear here with its status.</div>
                  <a href="/premium" style={{ display: 'inline-block', padding: '10px 22px', background: 'linear-gradient(135deg,#7c3aed,#4f46e5)', color: '#fff', borderRadius: 10, textDecoration: 'none', fontWeight: 700, fontSize: 13 }}>Get Premium</a>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {transactions.map((txn, i) => {
                    const st = txn.status || 'pending';
                    const stColor = st === 'approved' ? { bg: 'rgba(16,185,129,.12)', text: '#34d399', icon: '✅' }
                      : st === 'rejected' ? { bg: 'rgba(239,68,68,.12)', text: '#f87171', icon: '❌' }
                      : { bg: 'rgba(245,158,11,.12)', text: '#fbbf24', icon: '⏳' };
                    const planLabel = (txn.plan || 'Unknown').charAt(0).toUpperCase() + (txn.plan || '').slice(1);
                    const dateStr = txn.timestamp ? new Date(txn.timestamp).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
                    return (
                      <div key={i} style={{ background: 'var(--surface2)', border: `1px solid ${st === 'rejected' ? 'rgba(239,68,68,.25)' : st === 'approved' ? 'rgba(16,185,129,.25)' : 'var(--border)'}`, borderRadius: 12, padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                              {txn.type === 'access_key' || txn.code || (txn.utrId && txn.utrId.startsWith('FC-')) ? (
                                <span style={{ fontSize: 13, fontWeight: 800, color: '#a78bfa', fontFamily: 'monospace', letterSpacing: '.03em', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  🔑 Key: {txn.code || txn.utrId}
                                </span>
                              ) : (
                                <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--text1)', fontFamily: 'monospace', letterSpacing: '.03em' }}>UTR: {txn.utrId}</span>
                              )}
                            </div>
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                              <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 10px', borderRadius: 20, background: 'rgba(124,58,237,.15)', color: '#a78bfa' }}>{planLabel} Plan</span>
                              <span style={{ fontSize: 11, color: 'var(--text3)' }}>{dateStr}</span>
                            </div>
                            {st === 'rejected' && (
                              <div style={{ marginTop: 8, padding: '8px 12px', background: 'rgba(239,68,68,.08)', borderRadius: 8, border: '1px solid rgba(239,68,68,.2)', fontSize: 12, color: '#f87171', lineHeight: 1.5 }}>
                                ⚠️ Payment could not be verified. Please check your UTR ID and resubmit or contact support.
                              </div>
                            )}
                            {st === 'approved' && (
                              <div style={{ marginTop: 8, padding: '8px 12px', background: 'rgba(16,185,129,.08)', borderRadius: 8, border: '1px solid rgba(16,185,129,.2)', fontSize: 12, color: '#34d399', lineHeight: 1.5 }}>
                                {txn.type === 'access_key' || (txn.utrId && txn.utrId.startsWith('FC-')) ? `✅ Access Key activated! Your ${planLabel} plan (${txn.days || 20} days) is active.` : `✅ Payment verified! Your ${planLabel} plan has been activated.`}
                              </div>
                            )}
                            {st === 'pending' && (
                              <div style={{ marginTop: 8, padding: '8px 12px', background: 'rgba(245,158,11,.08)', borderRadius: 8, border: '1px solid rgba(245,158,11,.2)', fontSize: 12, color: '#fbbf24', lineHeight: 1.5 }}>
                                ⏳ Under review — admin will verify within 24 hours.
                              </div>
                            )}
                          </div>
                          <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 800, padding: '5px 12px', borderRadius: 100, textTransform: 'uppercase', letterSpacing: '.06em', background: stColor.bg, color: stColor.text, whiteSpace: 'nowrap' }}>
                            {stColor.icon} {st}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            }
          </div>
        </div>
      )}

      {/* ── Support / Help Tab ── */}
      {tab === 'support' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 style={{ fontSize: 18, fontWeight: 800, color: 'var(--text1)', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>🎧 Support &amp; Help Desk</h2>
                <p style={{ fontSize: 13, color: 'var(--text3)', margin: 0 }}>Need help with access keys, video streaming, or your account?</p>
              </div>
              <button
                onClick={() => { setTicketFormOpen(v => !v); setTicketSubmitMsg(null); }}
                style={{
                  padding: '9px 18px', borderRadius: 10, border: 'none',
                  background: ticketFormOpen ? 'rgba(255,255,255,.1)' : 'linear-gradient(135deg,#7c3aed,#ec4899)',
                  color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                  display: 'flex', alignItems: 'center', gap: 6, transition: 'all .2s'
                }}
              >
                {ticketFormOpen ? '✕ Cancel' : '➕ Create Ticket'}
              </button>
            </div>

            {/* Create Ticket Form */}
            {ticketFormOpen && (
              <div style={{ background: 'var(--surface2)', border: '1px solid rgba(124,58,237,.3)', borderRadius: 14, padding: 20, marginBottom: 20 }}>
                <h3 style={{ fontSize: 15, fontWeight: 700, color: '#a78bfa', margin: '0 0 14px' }}>📝 Submit New Support Ticket</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Category / Issue Type</label>
                    <select
                      value={ticketCategory}
                      onChange={e => setTicketCategory(e.target.value)}
                      style={{ ...inp, cursor: 'pointer' }}
                    >
                      <option value="Access Key / Payment">🔑 Access Key / Payment Issue</option>
                      <option value="Video Playback">🎬 Video Playback / Streaming Problem</option>
                      <option value="Account / Login">👤 Account / Login Problem</option>
                      <option value="Bug Report">🐛 Bug Report / Broken Feature</option>
                      <option value="General">💬 General Inquiry</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Subject</label>
                    <input
                      style={inp}
                      placeholder="e.g. Access key not activating"
                      value={ticketSubject}
                      onChange={e => setTicketSubject(e.target.value)}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 6 }}>Detailed Description</label>
                    <textarea
                      rows={4}
                      style={{ ...inp, resize: 'vertical' }}
                      placeholder="Explain your problem in detail so our team can assist you quickly..."
                      value={ticketMsg}
                      onChange={e => setTicketMsg(e.target.value)}
                    />
                  </div>

                  {ticketSubmitMsg && (
                    <div style={{
                      padding: '10px 14px', borderRadius: 8, fontSize: 13,
                      background: ticketSubmitMsg.ok ? 'rgba(74,222,128,.12)' : 'rgba(239,68,68,.12)',
                      border: "1px solid " + (ticketSubmitMsg.ok ? 'rgba(74,222,128,.3)' : 'rgba(239,68,68,.3)'),
                      color: ticketSubmitMsg.ok ? '#4ade80' : '#f87171'
                    }}>
                      {ticketSubmitMsg.text}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                    <button
                      onClick={submitTicket}
                      disabled={ticketCreating}
                      style={{
                        padding: '10px 24px', borderRadius: 10, border: 'none',
                        background: 'linear-gradient(135deg,#7c3aed,#4f46e5)',
                        color: '#fff', fontWeight: 700, fontSize: 13,
                        cursor: ticketCreating ? 'not-allowed' : 'pointer', fontFamily: 'inherit'
                      }}
                    >
                      {ticketCreating ? 'Submitting...' : '🚀 Submit Ticket'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Filter pills */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
              {[
                { key: 'all', label: 'All', count: tickets.length },
                { key: 'open', label: '⏳ Open', count: tickets.filter(t => t.status === 'open' || !t.status).length },
                { key: 'replied', label: '💬 Replied', count: tickets.filter(t => t.status === 'replied').length },
                { key: 'resolved', label: '✅ Resolved', count: tickets.filter(t => t.status === 'resolved').length },
              ].map(f => (
                <button
                  key={f.key}
                  onClick={() => setTicketFilter(f.key)}
                  style={{
                    padding: '6px 12px', borderRadius: 8, border: '1px solid ' + (ticketFilter === f.key ? 'var(--accent)' : 'var(--border)'),
                    background: ticketFilter === f.key ? 'var(--accent-s)' : 'var(--surface2)',
                    color: ticketFilter === f.key ? 'var(--accent)' : 'var(--text3)',
                    fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit'
                  }}
                >
                  {f.label} ({f.count})
                </button>
              ))}
            </div>

            {/* Tickets List */}
            {ticketsLoading ? (
              <div style={{ textAlign: 'center', padding: 40, color: 'var(--text3)' }}>Loading tickets...</div>
            ) : (() => {
              const filtered = ticketFilter === 'all' ? tickets
                : ticketFilter === 'open' ? tickets.filter(t => t.status === 'open' || !t.status)
                : ticketFilter === 'replied' ? tickets.filter(t => t.status === 'replied')
                : tickets.filter(t => t.status === 'resolved');

              if (filtered.length === 0) return (
                <div style={{ textAlign: 'center', padding: '40px 20px', background: 'var(--surface2)', borderRadius: 12, border: '1px dashed var(--border)' }}>
                  <div style={{ fontSize: 36, marginBottom: 8 }}>🎧</div>
                  <div style={{ fontWeight: 700, color: 'var(--text1)', marginBottom: 4 }}>No {ticketFilter !== 'all' ? ticketFilter : ''} tickets found</div>
                  <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>Have an issue or question? Create a ticket and admin will reply.</div>
                  <button onClick={() => setTicketFormOpen(true)} style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                    ➕ Create Support Ticket
                  </button>
                </div>
              );

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {filtered.map(t => {
                    const isOpen = activeTicketId === t.id;
                    const st = t.status || 'open';
                    const stColor = st === 'resolved' ? { bg: 'rgba(16,185,129,.15)', text: '#34d399', icon: '✅', label: 'Resolved' }
                      : st === 'replied' ? { bg: 'rgba(14,165,233,.15)', text: '#38bdf8', icon: '💬', label: 'Admin Replied' }
                      : { bg: 'rgba(245,158,11,.15)', text: '#fbbf24', icon: '⏳', label: 'Open / Pending' };

                    return (
                      <div
                        key={t.id}
                        style={{
                          background: 'var(--surface2)',
                          border: '1px solid ' + (t.userUnread ? 'rgba(239,68,68,.5)' : isOpen ? 'rgba(124,58,237,.4)' : 'var(--border)'),
                          borderRadius: 12, padding: 16, transition: 'border-color .15s'
                        }}
                      >
                        <div
                          onClick={() => toggleTicketDetail(t)}
                          style={{ cursor: 'pointer', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 800, color: '#a78bfa', background: 'rgba(124,58,237,.15)', padding: '2px 8px', borderRadius: 6 }}>
                                #{t.id}
                              </span>
                              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: 'var(--surface)', color: 'var(--text2)' }}>
                                {t.category || 'General'}
                              </span>
                              {t.userUnread && (
                                <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 100, background: '#ef4444', color: '#fff', letterSpacing: '.04em' }}>
                                  NEW REPLY
                                </span>
                              )}
                              <span style={{ fontSize: 11, color: 'var(--text3)' }}>
                                {new Date(t.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text1)', marginBottom: 2 }}>
                              {t.subject}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            <span style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 100, background: stColor.bg, color: stColor.text }}>
                              {stColor.icon} {stColor.label}
                            </span>
                            <span style={{ color: 'var(--text3)', fontSize: 14 }}>{isOpen ? '▲' : '▼'}</span>
                          </div>
                        </div>

                        {/* Expanded details */}
                        {isOpen && (
                          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }}>
                              Your Message:
                            </div>
                            <div style={{ background: 'var(--surface)', padding: 12, borderRadius: 10, fontSize: 13, color: 'var(--text1)', lineHeight: 1.6, whiteSpace: 'pre-wrap', marginBottom: 14 }}>
                              {t.message}
                            </div>

                            {/* Admin Reply */}
                            {t.adminReply ? (
                              <div style={{ background: 'linear-gradient(135deg,rgba(124,58,237,.1),rgba(14,165,233,.1))', border: '1px solid rgba(124,58,237,.3)', borderRadius: 12, padding: 16 }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13, color: '#38bdf8' }}>
                                    <span>🛡️ Support Team Reply</span>
                                    <span style={{ fontSize: 11, color: 'var(--text3)', fontWeight: 500 }}>by {t.repliedBy || 'Admin'}</span>
                                  </div>
                                  {t.repliedAt && (
                                    <span style={{ fontSize: 11, color: 'var(--text3)' }}>
                                      {new Date(t.repliedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: 13, color: '#fff', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                                  {t.adminReply}
                                </div>
                                {st !== 'resolved' && (
                                  <button
                                    onClick={() => markTicketResolved(t.id)}
                                    style={{ marginTop: 12, padding: '7px 14px', borderRadius: 8, border: 'none', background: 'rgba(16,185,129,.2)', color: '#34d399', fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}
                                  >
                                    ✅ Issue Resolved / Close Ticket
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.2)', fontSize: 12, color: '#fbbf24', display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span>⏳</span>
                                <span>Our support team is reviewing your ticket and will reply shortly. Check back soon!</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </main>
  );
}

/* ── Logo ── */
function Logo({ size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <path d="M14 2L26 8.5V19.5L14 26L2 19.5V8.5L14 2Z" fill="url(#glog)" />
      <path d="M10 10l8 4-8 4V10z" fill="white" opacity="0.9" />
      <defs><linearGradient id="glog" x1="2" y1="2" x2="26" y2="26">
        <stop offset="0%" stopColor="#7c3aed" /><stop offset="100%" stopColor="#ec4899" />
      </linearGradient></defs>
    </svg>
  );
}

/* ── VideoCard — TeraViralHub style with Canvas Hover Preview (Blocks IDM Video Capture) ── */
function formatDurGallery(sec) {
  const s = Math.round(Number(sec) || 0);
  if (!s || s < 1) return '';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function VideoCard({ id, index, title, hasThumb, isBookmarked, isAdmin, showHash, onPlay, onDownload, onBookmark, onReport, onDelete, onCurate, onTogglePremium, isPremiumVideo, hasSprite = false, isHdSprite = false, durationSec = 0, onDurationLearned, disablePreview, activePreviewId, setActivePreviewId }) {
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState(false);
  const [showCurateMenu, setShowCurateMenu] = useState(false);
  const isHovered = activePreviewId === id;
  const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0));
  const hoverTimer = useRef(null);
  const touchStartTimeRef = useRef(0);
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const touchMovedRef = useRef(false);
  const canvasRef = useRef(null);
  const animRef = useRef(null);
  const videoObjRef = useRef(null);
  const touchVideoRef = useRef(null);

  // Force mobile inline preview playback reliably whenever this card becomes the single active preview
  useEffect(() => {
    if (isHovered && isTouchDevice && !disablePreview && touchVideoRef.current) {
      const vidEl = touchVideoRef.current;
      vidEl.muted = true;
      vidEl.play().catch(() => {});
    }
  }, [isHovered, isTouchDevice, disablePreview]);

  const handleMouseEnter = () => {
    if (disablePreview || isTouchDevice) return;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      if (setActivePreviewId) setActivePreviewId(id);
    }, 20);
  };

  const handleMouseLeave = () => {
    if (isTouchDevice) return;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    if (setActivePreviewId && activePreviewId === id) {
      setActivePreviewId(null);
    }
  };

  const handleTouchStart = (e) => {
    if (disablePreview) return;
    const t = e.touches?.[0];
    touchStartTimeRef.current = Date.now();
    touchStartPosRef.current = { x: t?.clientX || 0, y: t?.clientY || 0 };
    touchMovedRef.current = false;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // Activate ONLY this card as the single global preview even on quick finger flick!
    if (setActivePreviewId) setActivePreviewId(id);
  };

  const handleTouchMove = (e) => {
    const t = e.touches?.[0];
    if (!t) return;
    const dx = Math.abs(t.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(t.clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      // Mark moved so scroll-flicks don't open the video watch page, while KEEPING the preview playing!
      touchMovedRef.current = true;
    }
  };

  const handleTouchEnd = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // Do NOT cancel activePreviewId here — keep the flicked video previewing until another video is flicked/tapped!
  };

  const handleCardClick = (e) => {
    const holdDuration = Date.now() - touchStartTimeRef.current;
    if (touchMovedRef.current || (touchStartTimeRef.current > 0 && holdDuration > 350)) {
      touchStartTimeRef.current = 0;
      touchMovedRef.current = false;
      return;
    }
    touchStartTimeRef.current = 0;
    if (onPlay) onPlay(e);
  };

  const [isPlayingFrame, setIsPlayingFrame] = useState(false);
  const [previewPct, setPreviewPct] = useState(0);

  useEffect(() => {
    if (!isHovered || disablePreview || hasSprite) {
      if (!isHovered || disablePreview) {
        setIsPlayingFrame(false);
        setPreviewPct(0);
      }
      if (videoObjRef.current) {
        try {
          videoObjRef.current.pause();
          videoObjRef.current.src = '';
          videoObjRef.current.removeAttribute('src');
          videoObjRef.current.load();
        } catch (_) {}
        videoObjRef.current = null;
      }
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    // In-memory video element NEVER appended to DOM — IDM content script CANNOT hook this!
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', 'true');
    v.setAttribute('webkit-playsinline', 'true');
    v.crossOrigin = 'anonymous';
    v.loop = true;
    v.preload = 'auto';
    v.src = getPreviewCdnUrl(id);
    videoObjRef.current = v;

    let isCancelled = false;
    let shown = false;
    let lastDrawTs = 0;

    const render = (ts) => {
      if (isCancelled || !canvas) return;
      if (v.readyState >= 2 && v.videoWidth > 0 && ts - lastDrawTs >= 40) {
        lastDrawTs = ts;
        if (canvas.width !== v.videoWidth) {
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
        }
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        if (!shown) {
          shown = true;
          setIsPlayingFrame(true);
        }
        setPreviewPct(Math.min(100, Math.round((v.currentTime / 5) * 100)));
      }
      if (v.currentTime > 5) {
        v.currentTime = 0.2;
      }
      animRef.current = requestAnimationFrame(render);
    };

    const startPlayback = () => {
      if (isCancelled) return;
      v.play().catch(() => {});
      if (!animRef.current) {
        animRef.current = requestAnimationFrame(render);
      }
    };

    v.addEventListener('loadedmetadata', () => {
      if (v.duration > 1 && isFinite(v.duration)) {
        onDurationLearned?.(id, Math.round(v.duration));
      }
      startPlayback();
    });
    v.addEventListener('loadeddata', startPlayback);
    v.addEventListener('canplay', startPlayback);
    v.addEventListener('playing', startPlayback);

    v.play().then(() => {
      if (!isCancelled && !animRef.current) {
        animRef.current = requestAnimationFrame(render);
      }
    }).catch(() => {});

    return () => {
      isCancelled = true;
      if (animRef.current) cancelAnimationFrame(animRef.current);
      try {
        v.pause();
        v.src = '';
        v.removeAttribute('src');
        v.load();
      } catch (_) {}
    };
  }, [isHovered, disablePreview, hasSprite, id]);

  const quality = videoQuality(id);
  const qColor = qualityColor(quality);
  const views = viewCount(id);
  const displayTitle = title || (isAdmin ? `Video #${id}` : 'Exclusive Video');

  return (
    <div className={styles.vcard} style={{ animationDelay: `${Math.min(index, 15) * 20}ms` }}>
      {/* Thumbnail */}
      <div
        className={styles.vthumb}
        onClick={handleCardClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className={styles.vthumbInner}>
          {hasThumb && !err ? (
            <>
              <img src={thumbSrc(id)} alt="" className={styles.vthumbImg}
                style={{ opacity: loaded ? 1 : 0, transition: 'opacity .3s' }}
                onLoad={() => setLoaded(true)} onError={() => setErr(true)} />
              {!loaded && <div className={styles.shimmer} />}
            </>
          ) : (
            <div style={{ position: 'absolute', inset: 0, background: GRADIENT_PLACEHOLDER(id), display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Logo size={28} />
            </div>
          )}

          {/* Preview button for quick 1-tap mobile/desktop preview */}
          {!disablePreview && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (setActivePreviewId) setActivePreviewId(prev => (prev === id ? null : id));
              }}
              style={{
                position: 'absolute',
                top: 6,
                left: 6,
                zIndex: 6,
                background: isHovered ? '#7c3aed' : 'rgba(0,0,0,0.75)',
                color: '#fff',
                fontSize: 10,
                fontWeight: 700,
                padding: '2px 7px',
                borderRadius: 5,
                border: isHovered ? '1px solid #a78bfa' : '1px solid rgba(255,255,255,0.25)',
                cursor: 'pointer',
                backdropFilter: 'blur(4px)',
                lineHeight: 1.4,
              }}
              title={isHovered ? "Stop preview" : "Tap to preview"}
            >
              {isHovered ? '⏸ Preview' : '🎬 Preview'}
            </button>
          )}

          {/* Colorful top preview loading & completion progress bar (PC Hover + Mobile Tap/Flick) */}
          {isHovered && !disablePreview && (
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: '3.5px',
                background: 'rgba(255,255,255,0.16)',
                zIndex: 12,
                overflow: 'hidden',
                pointerEvents: 'none',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: isPlayingFrame ? `${Math.max(8, previewPct)}%` : '75%',
                  background: 'linear-gradient(90deg, #ec4899, #8b5cf6, #facc15, #06b6d4)',
                  boxShadow: '0 0 10px rgba(236,72,153,0.9)',
                  transition: isPlayingFrame ? 'width 0.12s linear' : 'width 0.8s ease-out',
                  animation: isPlayingFrame ? 'none' : 'fzPreviewLoad 1.1s ease-in-out infinite alternate',
                }}
              />
            </div>
          )}

          {/* Preview: D1 Zero-MP4 Sprite on Gallery -> IDM/ADM/MDM find ZERO video links! Falls back cleanly if not captured yet */}
          {isHovered && !disablePreview && hasSprite ? (
            <SpritePreviewOverlay
              id={id}
              hd={isHdSprite}
              onReady={() => setIsPlayingFrame(true)}
              onProgress={setPreviewPct}
            />
          ) : isHovered && !disablePreview && isTouchDevice ? (
            <video
              ref={touchVideoRef}
              src={getPreviewCdnUrl(id)}
              autoPlay
              muted
              loop
              playsInline
              webkit-playsinline="true"
              preload="auto"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (d > 1 && isFinite(d)) onDurationLearned?.(id, Math.round(d));
              }}
              onCanPlay={(e) => { e.currentTarget.muted = true; e.currentTarget.play().catch(() => {}); }}
              onTimeUpdate={(e) => {
                setIsPlayingFrame(true);
                const t = e.currentTarget.currentTime || 0;
                if (t > 5) e.currentTarget.currentTime = 0.2;
                setPreviewPct(Math.min(100, Math.round((t / 5) * 100)));
              }}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                zIndex: 4,
                pointerEvents: 'none',
                borderRadius: 8,
              }}
            />
          ) : isHovered && !disablePreview ? (
            <canvas
              ref={canvasRef}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                zIndex: 4,
                pointerEvents: 'none',
                borderRadius: 8,
                opacity: isPlayingFrame ? 1 : 0,
                transition: 'opacity .2s ease-in',
              }}
            />
          ) : null}

          {/* Quality / Duration badge */}
          <div className={styles.qualityBadge} style={{ background: durationSec ? 'rgba(0,0,0,0.82)' : qColor, zIndex: 5 }}>
            {durationSec ? `⏱ ${formatDurGallery(durationSec)}` : quality}
          </div>

          {/* VIP Premium Badge on Thumbnail */}
          {isPremiumVideo && (
            <div
              style={{
                position: 'absolute',
                bottom: 6,
                left: 6,
                zIndex: 6,
                background: 'linear-gradient(135deg, rgba(236,72,153,0.95), rgba(139,92,246,0.95))',
                color: '#fff',
                fontSize: 10,
                fontWeight: 900,
                padding: '2px 8px',
                borderRadius: 6,
                letterSpacing: '0.5px',
                boxShadow: '0 2px 10px rgba(0,0,0,0.6)',
                textTransform: 'uppercase',
                pointerEvents: 'none',
              }}
            >
              💎 VIP Only
            </div>
          )}

          {/* Views — tap to toggle preview on mobile */}
          <div
            className={styles.viewsBadge}
            style={{ zIndex: 5, cursor: 'pointer' }}
            title="Tap to preview"
            onClick={(e) => {
              if (disablePreview) return;
              e.stopPropagation();
              if (setActivePreviewId) setActivePreviewId(prev => prev === id ? null : id);
            }}
          >
            👁 {views}
          </div>


        </div>
      </div>

      {/* Info row (Clean Tube Aesthetic: Thumbnail + Bold Title + Subtle Subtitle) */}
      <div className={styles.vinfo}>
        <div className={styles.vinfoMeta}>
          <p className={styles.vtitle}>{displayTitle}</p>
          <p className={styles.vsub}>
            FapZora {isPremiumVideo ? <span style={{ color: '#f472b6', fontWeight: 800, marginLeft: 4 }}>· 💎 VIP Premium Only</span> : (isAdmin ? <span style={{ color: 'rgba(255,255,255,.4)', marginLeft: 4 }}>· #{id}</span> : <span style={{ color: 'rgba(255,255,255,.4)', marginLeft: 4 }}>· Exclusive HD</span>)}
          </p>
        </div>
      </div>

      {/* Action buttons (Admin & Advisor only — guest and regular users get clean card) */}
      {isAdmin && (
      <div className={styles.vactions}>

        {/* Bookmark */}
        <button className={styles.actionBtn}
          style={{ background: isBookmarked ? 'rgba(245,158,11,.18)' : 'rgba(255,255,255,.06)' }}
          onClick={e => onBookmark(e)} title={isBookmarked ? 'Saved' : 'Save'}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill={isBookmarked ? '#f59e0b' : 'none'} stroke={isBookmarked ? '#f59e0b' : '#e2e8f0'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
          </svg>
          <span className={styles.actionBtnLabel} style={{ color: isBookmarked ? '#f59e0b' : '#94a3b8' }}>{isBookmarked ? 'Saved' : 'Save'}</span>
        </button>

        {/* Download */}
        {onDownload && (
          <button className={styles.actionBtn}
            style={{ background: 'rgba(16,185,129,.13)' }}
            onClick={e => onDownload(e)} title="Download">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            <span className={styles.actionBtnLabel} style={{ color: '#10b981' }}>Download</span>
          </button>
        )}

        {/* Share */}
        <button className={styles.actionBtn}
          style={{ background: 'rgba(59,130,246,.1)' }}
          onClick={async (e) => {
            e.stopPropagation();
            try {
              const res = await fetch(`/api/hwasi/share/${id}`);
              const d = await res.json();
              const shareUrl = `${window.location.origin}/watch/${encodeVideoId(id)}`;
              if (navigator.share) navigator.share({ title: displayTitle, url: shareUrl });
              else { navigator.clipboard?.writeText(shareUrl); alert('Link copied!'); }
            } catch(err) {}
          }} title="Share">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
          </svg>
          <span className={styles.actionBtnLabel} style={{ color: '#60a5fa' }}>Share</span>
        </button>

        {/* Report */}
        <button className={styles.actionBtn}
          style={{ background: 'rgba(239,68,68,.08)' }}
          onClick={e => onReport(e)} title="Report">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/>
            <line x1="4" y1="22" x2="4" y2="15"/>
          </svg>
          <span className={styles.actionBtnLabel} style={{ color: '#f87171' }}>Report</span>
        </button>

        {/* Quick Curate (admin/advisor only) */}
        {isAdmin && onCurate && (
          <div style={{ position: 'relative' }}>
            <button className={styles.actionBtn}
              style={{ background: showCurateMenu ? 'rgba(124,58,237,.3)' : 'rgba(124,58,237,.12)' }}
              onClick={e => { e.stopPropagation(); setShowCurateMenu(p => !p); }}
              title="Add to curated section">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
              </svg>
              <span className={styles.actionBtnLabel} style={{ color: '#a78bfa' }}>Curate</span>
            </button>
            {showCurateMenu && (
              <div style={{
                position: 'absolute', bottom: '100%', left: '50%', transform: 'translateX(-50%)',
                background: 'linear-gradient(145deg,#1a0533,#0f0518)', border: '1px solid rgba(124,58,237,.4)',
                borderRadius: 14, padding: '10px 8px', zIndex: 999, display: 'flex', gap: 6,
                minWidth: 200, boxShadow: '0 8px 32px rgba(0,0,0,.6)', marginBottom: 6,
              }}>
                {[
                  { key: 'trending',   label: '🔥 Trending',   color: '#f87171' },
                  { key: 'popular',    label: '📈 Popular',    color: '#34d399' },
                  { key: 'instaviral', label: '📸 Insta Viral', color: '#f59e0b' },
                ].map(s => (
                  <button key={s.key}
                    onClick={e => { e.stopPropagation(); onCurate(s.key); setShowCurateMenu(false); }}
                    style={{
                      flex: 1, padding: '7px 4px', borderRadius: 10, border: `1px solid ${s.color}44`,
                      background: s.color + '15', color: s.color, fontSize: 10, fontWeight: 700,
                      cursor: 'pointer', transition: 'all .15s', lineHeight: 1.3, textAlign: 'center',
                    }}>
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Set Premium (Admin only — Image 2) */}
        {isAdmin && onTogglePremium && (
          <button
            className={styles.actionBtn}
            style={{
              background: isPremiumVideo ? 'rgba(236,72,153,.25)' : 'rgba(255,255,255,.06)',
              border: isPremiumVideo ? '1px solid rgba(236,72,153,.55)' : 'none',
            }}
            onClick={e => { e.stopPropagation(); onTogglePremium(); }}
            title={isPremiumVideo ? "Remove from VIP Premium" : "Set as VIP Premium (free users see preview only)"}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill={isPremiumVideo ? '#ec4899' : 'none'} stroke={isPremiumVideo ? '#ec4899' : '#e2e8f0'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
            </svg>
            <span className={styles.actionBtnLabel} style={{ color: isPremiumVideo ? '#f472b6' : '#ec4899', fontWeight: 800 }}>
              {isPremiumVideo ? 'Premium ✓' : 'Set Prem'}
            </span>
          </button>
        )}

        {/* Delete (admin only) */}
        {isAdmin && onDelete && (
          <button className={styles.actionBtn}
            style={{ background: 'rgba(220,38,38,.1)' }}
            onClick={e => onDelete(e)} title="Delete">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6"/><path d="M14 11v6"/>
              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
            </svg>
            <span className={styles.actionBtnLabel} style={{ color: '#ef4444' }}>Delete</span>
          </button>
        )}
      </div>
      )}
    </div>
  );
}

/* ── Action button — large colored SVG style ── */
function ActionBtn({ icon, label, color, activeColor, active, onClick }) {
  // Legacy fallback (not used by VideoCard but kept for compatibility)
  return (
    <button
      style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '8px 4px', borderRadius: 10, border: 'none', background: active && activeColor ? activeColor + '22' : (color || 'rgba(255,255,255,.06)') + '22', cursor: 'pointer', transition: 'all .18s', fontFamily: 'inherit' }}
      onClick={onClick} title={label}>
      <span style={{ fontSize: 16 }}>{icon}</span>
      <span style={{ fontSize: 9, fontWeight: 700, color: active && activeColor ? activeColor : 'rgba(255,255,255,.6)' }}>{label}</span>
    </button>
  );
}


/* ── Gradient placeholder ── */
function GradientPlaceholder({ seed }) {
  return (
    <div style={{ position: 'absolute', inset: 0, background: GRADIENT_PLACEHOLDER(seed), display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Logo size={26} />
    </div>
  );
}

/* ── Pagination ── */
function Pagination({ page, total, onPage }) {
  const start = Math.max(0, Math.min(page - 2, total - 5));
  const pages = Array.from({ length: Math.min(5, total) }, (_, i) => start + i);
  return (
    <div className={styles.pagination}>
      <button className={styles.pgBtn} onClick={() => onPage(0)} disabled={page === 0}>«</button>
      <button className={styles.pgBtn} onClick={() => onPage(page - 1)} disabled={page === 0}>‹</button>
      {pages.map(p => (
        <button key={p} onClick={() => onPage(p)}
          className={`${styles.pgBtn} ${p === page ? styles.pgActive : ''}`}>{p + 1}</button>
      ))}
      <button className={styles.pgBtn} onClick={() => onPage(page + 1)} disabled={page === total - 1}>›</button>
      <button className={styles.pgBtn} onClick={() => onPage(total - 1)} disabled={page === total - 1}>»</button>
    </div>
  );
}
