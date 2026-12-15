'use client';
export const runtime = 'edge';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { secureFetch } from '@/lib/crypto';
import CustomVideoPlayer from '@/components/CustomVideoPlayer';
import { ExoClickZone, ExoClickGlobalOverlays, useIsMobileViewport } from '@/components/ExoClickAds';
import SpritePreviewOverlay from '@/components/SpritePreviewOverlay';
import { captureSpriteSheetFromUrl } from '@/lib/spriteCapture';
import { encodeVideoId, decodeVideoId } from '@/lib/videoToken';
import { isVideoPremiumLocked } from '@/lib/premiumLock';
import { getLightFingerprint } from '@/lib/clientFp';

// Common significant erotic/tag keywords for smart related video matching
const KEYWORDS = [
  'bhabhi', 'sis', 'sister', 'girlfriend', 'gf', 'boob', 'boobs', 'sexy', 'hot',
  'tamil', 'mallu', 'desi', 'mms', 'viral', 'milf', 'wife', 'aunt', 'cheating',
  'threesome', 'blowjob', 'creampie', 'pussy', 'dick', 'leaked', 'hard', 'couple',
  'teen', 'maid', 'daughter', 'hidden', 'scandal', 'romance', 'hindi'
];

function extractKeywords(title) {
  if (!title) return [];
  const lower = title.toLowerCase();
  const matched = KEYWORDS.filter(k => lower.includes(k));
  // Also extract alphanumeric words > 3 chars that aren't stop words
  const stopWords = new Set(['with', 'and', 'the', 'for', 'this', 'that', 'from', 'video', 'full', 'your', 'have', 'more']);
  const words = lower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !stopWords.has(w));
  return Array.from(new Set([...matched, ...words]));
}

function timeAgo(dateString) {
  if (!dateString) return 'Just now';
  const diff = Date.now() - new Date(dateString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

export default function WatchPage() {
  const params = useParams();
  const router = useRouter();

  // URL token decoding: supports both encrypted "v_..." and legacy raw IDs
  const rawParam = params?.id;
  const rawVideoId = decodeVideoId(rawParam) || rawParam;
  const encodedVideoId = encodeVideoId(rawVideoId);

  const [state, setState] = useState('loading'); // loading | auth | limit | playing | blocked
  const [src, setSrc] = useState(null);
  const [title, setTitle] = useState('');
  const [viewInfo, setViewInfo] = useState(null);
  const [user, setUser] = useState(null);

  // Drawer state (☰ Hamburger Menu)
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Likes & Dislikes state
  const [liked, setLiked] = useState(false);
  const [disliked, setDisliked] = useState(false);
  const [likesCount, setLikesCount] = useState(null);
  const [dislikesCount, setDislikesCount] = useState(null);

  // Bookmarks
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [bookmarkToast, setBookmarkToast] = useState('');

  // Share
  const [shareCopied, setShareCopied] = useState(false);

  // Report Modal
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('Broken video');
  const [reportSuccess, setReportSuccess] = useState(false);

  // Comments state
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [commentLoading, setCommentLoading] = useState(false);
  const commentsSectionRef = useRef(null);

  // Related videos catalogue
  const [allTitles, setAllTitles] = useState({});
  const [thumbIds, setThumbIds] = useState(new Set());
  const [allVideoIds, setAllVideoIds] = useState([]);
  const [relatedLimit, setRelatedLimit] = useState(12);

  // Header Search State
  const [headerSearch, setHeaderSearch] = useState('');

  // Video Aspect Ratio / Portrait Mode (removes black bars for vertical videos)
  const [isPortrait, setIsPortrait] = useState(false);
  const [activeRelatedPreviewId, setActiveRelatedPreviewId] = useState(null);
  const [watchSettings, setWatchSettings] = useState({ autoPremiumPercent: 60, autoPremiumSeed: 'fapzora-vip-60', deletedIds: [] });
  const [watchCurated, setWatchCurated] = useState({ instaviral: [], premium: [], freeOverrides: [] });
  const [vipModalId, setVipModalId] = useState(null);

  // Interactive Video Tags State (Image 3)
  const [tags, setTags] = useState([]);
  const [showTagModal, setShowTagModal] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [tagError, setTagError] = useState('');
  const [tagSubmitting, setTagSubmitting] = useState(false);
  const [userHasAddedTag, setUserHasAddedTag] = useState(false);
  const [adsConfig, setAdsConfig] = useState(null);
  const [popunderArmed, setPopunderArmed] = useState(false);
  const isMobileAdViewport = useIsMobileViewport();
  const [theme, setTheme] = useState('dark');
  const [mobileGridCols, setMobileGridCols] = useState(1);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [streakInfo, setStreakInfo] = useState(null);
  const [streakModalOpen, setStreakModalOpen] = useState(false);
  const [streakClaiming, setStreakClaiming] = useState(false);
  const [showDownloadVipModal, setShowDownloadVipModal] = useState(false);
  const [videoDurations, setVideoDurations] = useState({});
  const [spriteIds, setSpriteIds] = useState(new Set());
  const [hdSpriteIds, setHdSpriteIds] = useState(new Set());
  const [d1Ready, setD1Ready] = useState(false);
  const [rewardAdOpen, setRewardAdOpen] = useState(false);
  const [rewardAdCountdown, setRewardAdCountdown] = useState(10);
  const [rewardClaiming, setRewardClaiming] = useState(false);
  const [rewardMsg, setRewardMsg] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!d1Ready || !rawVideoId || state !== 'playing' || !src) return;
    if (hdSpriteIds.has(Number(rawVideoId))) return;
    const t = setTimeout(() => {
      captureSpriteSheetFromUrl(`/api/hwasi/preview/${rawVideoId}`, { cols: 5, rows: 5, cellW: 320, cellH: 180 })
        .then(cap => fetch(`/api/hwasi/preview-sprite/${rawVideoId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cap),
        }))
        .then(r => {
          if (r?.ok) {
            setSpriteIds(p => new Set([...p, Number(rawVideoId)]));
            setHdSpriteIds(p => new Set([...p, Number(rawVideoId)]));
          }
        })
        .catch(() => {});
    }, 4500);
    return () => clearTimeout(t);
  }, [d1Ready, rawVideoId, state, src, hdSpriteIds]);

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

  useEffect(() => {
    if (!rewardAdOpen || rewardAdCountdown <= 0) return;
    const t = setTimeout(() => setRewardAdCountdown(s => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [rewardAdOpen, rewardAdCountdown]);

  const handleClaimAdReward = async () => {
    if (rewardAdCountdown > 0 || rewardClaiming) return;
    setRewardClaiming(true);
    setRewardMsg('');
    try {
      const r = await secureFetch('/api/hwasi/reward-watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: getLightFingerprint() }),
      });
      const d = await r.json();
      if (d?.ok) {
        setViewInfo(prev => ({ ...(prev || {}), ...d }));
        setRewardAdOpen(false);
        setRetryNonce(n => n + 1);
      } else {
        setRewardMsg(d?.alreadyClaimed ? 'Already claimed +2 bonus videos today! Upgrade to VIP or wait for 24h reset.' : 'Could not verify reward, please try again.');
      }
    } catch {
      setRewardMsg('Network error verifying ad reward.');
    } finally {
      setRewardClaiming(false);
    }
  };
  const [streakBanner, setStreakBanner] = useState('');

  useEffect(() => {
    try {
      const th = localStorage.getItem('dh_theme');
      if (th) {
        setTheme(th);
        document.documentElement.setAttribute('data-theme', th);
      }
      const g = localStorage.getItem('dh_grid');
      if (g) setMobileGridCols(Number(g) || 1);
      const hp = localStorage.getItem('dh_preview');
      if (hp !== null) setHoverPreviewEnabled(hp === '1');
    } catch {}
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('dh_theme', next); } catch {}
  };
  const toggleMobileGrid = (cols) => {
    setMobileGridCols(cols);
    try { localStorage.setItem('dh_grid', String(cols)); } catch {}
  };
  const toggleHoverPreview = (val) => {
    setHoverPreviewEnabled(val);
    if (!val) setActiveRelatedPreviewId(null);
    try { localStorage.setItem('dh_preview', val ? '1' : '0'); } catch {}
  };

  const thumbSrc = useCallback((id) => {
    return Number(id) >= 10000 ? `/api/hwasi/thumb-extra/${id}` : `/api/hwasi/thumbnail/${id}`;
  }, []);

  // Guard against browser bfcache replaying an old video after daily limit was exhausted
  useEffect(() => {
    const onPageShow = (e) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Arm single frequency-capped ExoClick popunder once video stream loads for non-VIP viewers
  useEffect(() => {
    if (src && adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor')) {
      setPopunderArmed(true);
    } else {
      setPopunderArmed(false);
    }
  }, [src, adsConfig?.adsEnabled, viewInfo?.isPremium, user?.role]);

  // 1. Silently replace raw numbers in browser address bar with encrypted "v_..." token
  useEffect(() => {
    if (typeof window !== 'undefined' && rawParam && rawParam !== encodedVideoId) {
      window.history.replaceState(null, '', '/watch/' + encodedVideoId);
    }
  }, [rawParam, encodedVideoId]);

  // 2. Initial Load: Check Auth, Stream Token, Titles, Thumbs
  useEffect(() => {
    if (!rawVideoId) return;
    setState('loading');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    async function loadData() {
      try {
        // Auth check
        const authRes = await secureFetch('/api/verify').then(r => r.json()).catch(() => ({ auth: false }));
        const authUser = authRes.auth ? authRes : null;
        setUser(authUser);
        if (authUser && !['admin', 'advisor'].includes(authUser.role)) {
          fetch('/api/hwasi/streak').then(r => r.json()).then(sd => {
            if (sd?.ok) setStreakInfo(sd);
          }).catch(() => {});
        }

        // Fetch titles catalogue, thumbnail IDs, curated sets, settings & ads config
        Promise.all([
          fetch('/api/hwasi/titles').then(r => r.json()).catch(() => ({ titles: {} })),
          fetch('/api/hwasi/thumbnails').then(r => r.json()).catch(() => ({ ids: [] })),
          fetch('/api/hwasi/curated').then(r => r.json()).catch(() => ({})),
          secureFetch('/api/hwasi/settings').then(r => r.json()).catch(() => ({})),
          fetch('/api/hwasi/ads').then(r => r.json()).catch(() => null),
          fetch('/api/hwasi/durations').then(r => r.json()).catch(() => ({ durations: {} })),
          fetch('/api/hwasi/preview-sprites').then(r => r.json()).catch(() => ({ configured: false, ids: [] })),
        ]).then(([td, th, cd, st, ads, durRes, spRes]) => {
          if (ads && typeof ads === 'object') setAdsConfig(ads);
          if (durRes?.durations) setVideoDurations(prev => ({ ...durRes.durations, ...prev }));
          if (spRes?.configured) {
            setD1Ready(true);
            if (Array.isArray(spRes.ids)) setSpriteIds(new Set(spRes.ids.map(Number)));
            if (Array.isArray(spRes.hdIds)) setHdSpriteIds(new Set(spRes.hdIds.map(Number)));
          }
          const titles = td.titles || {};
          setAllTitles(titles);
          const curTitle = titles[String(rawVideoId)] || '';
          if (curTitle) {
            setTitle(curTitle);
          } else {
            setTitle(authUser?.role === 'admin' || authUser?.role === 'advisor' ? `Exclusive Video #${rawVideoId}` : 'Exclusive FapZora Video');
          }
          const tIds = new Set((th.ids || []).map(Number));
          setThumbIds(tIds);
          const delSet = new Set((st?.deletedIds || []).map(Number));
          const vIds = Object.keys(titles).map(Number).filter(id => !delSet.has(id)).sort((a, b) => b - a);
          setAllVideoIds(vIds.length > 0 ? vIds : Array.from({ length: 1177 }, (_, i) => 1177 - i).filter(id => !delSet.has(id)));

          setWatchSettings(st && !st.error ? st : { autoPremiumPercent: 60, autoPremiumSeed: 'fapzora-vip-60', deletedIds: [] });
          setWatchCurated(cd && !cd.error ? cd : { instaviral: [], premium: [], freeOverrides: [] });

          // Load / Initialize Tags with video title
          fetch(`/api/hwasi/tags?videoId=${rawVideoId}&title=${encodeURIComponent(curTitle)}`)
            .then(r => r.json())
            .then(d => {
              if (d.tags) {
                setTags(d.tags);
                setUserHasAddedTag(Boolean(d.userHasAdded));
              }
            })
            .catch(() => {});
        });

        // Request video stream token from views API (send light fingerprint for CGNAT-safe 2-of-3 tracking)
        const viewRes = await secureFetch('/api/hwasi/views', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId: Number(rawVideoId), fingerprint: getLightFingerprint() }),
        });
        const vData = await viewRes.json();
        setViewInfo(vData);

        if (!vData.allowed) {
          if (vData.code === 'VIDEO_DELETED') {
            setState('deleted');
            return;
          }
          if (viewRes.status === 401 || vData.code === 'LOGIN_REQUIRED' || vData.code === 'GUEST_LIMIT_REACHED') {
            setState('auth');
            return;
          }
          if (vData.code === 'INSTAVIRAL_PREMIUM_ONLY' || vData.code === 'PREMIUM_ONLY') {
            setState('blocked');
            return;
          }
          setState('limit');
          return;
        }

        if (vData.token) {
          setSrc('/api/v/' + vData.token);
          setState('playing');
          fetch('/api/hwasi/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoId: Number(rawVideoId) }),
          }).catch(() => {});
        } else {
          setState('auth');
        }

        // Check if bookmarked
        fetch('/api/hwasi/bookmarks').then(r => r.json()).then(d => {
          if (d.ids) setIsBookmarked(d.ids.includes(Number(rawVideoId)) || d.ids.includes(String(rawVideoId)));
        }).catch(() => {});

        // Load Likes / Dislikes
        fetch(`/api/hwasi/likes?id=${rawVideoId}`).then(r => r.json()).then(d => {
          setLiked(Boolean(d.liked));
          setDisliked(Boolean(d.disliked));
          if (d.likesCount !== undefined) setLikesCount(d.likesCount);
          if (d.dislikesCount !== undefined) setDislikesCount(d.dislikesCount);
        }).catch(() => {});

        // Load Comments
        fetch(`/api/hwasi/comments?id=${rawVideoId}`).then(r => r.json()).then(d => {
          if (d.comments) setComments(d.comments);
        }).catch(() => {});

      } catch (err) {
        setState('auth');
      }
    }

    loadData();
  }, [rawVideoId, retryNonce]);

  // Smart Related Videos: Rank catalogue videos by keyword similarity & keep >= 50% Free for non-VIP visitors
  const relatedVideos = useMemo(() => {
    if (!rawVideoId) return [];
    const currentKeywords = extractKeywords(title);
    const currId = Number(rawVideoId);
    const delSet = new Set((watchSettings?.deletedIds || []).map(Number));

    const candidates = [];
    for (const [idStr, t] of Object.entries(allTitles)) {
      const id = Number(idStr);
      if (id === currId || delSet.has(id)) continue;
      const tLower = (t || '').toLowerCase();
      let score = 0;
      for (const kw of currentKeywords) {
        if (tLower.includes(kw)) score++;
      }
      candidates.push({ id, title: t, score });
    }

    // Sort by keyword match score descending, then fallback to recent IDs
    candidates.sort((a, b) => b.score - a.score || b.id - a.id);

    const hasFullVip = Boolean(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor');
    if (hasFullVip) {
      return candidates.map(c => c.id);
    }

    // Interleave at least 50% Free + 50% VIP so free/guest viewers always see clickable free videos
    const freeIds = [];
    const vipIds = [];
    for (const c of candidates) {
      if (isVideoPremiumLocked(c.id, watchSettings, watchCurated)) vipIds.push(c.id);
      else freeIds.push(c.id);
    }
    const mixed = [];
    let fi = 0;
    let vi = 0;
    while (fi < freeIds.length || vi < vipIds.length) {
      if (fi < freeIds.length) mixed.push(freeIds[fi++]);
      if (vi < vipIds.length) mixed.push(vipIds[vi++]);
    }
    return mixed;
  }, [rawVideoId, title, allTitles, watchSettings, watchCurated, viewInfo?.isPremium, user?.role]);

  // Handle Like click (toggles like, hides count for viewers, visible to admin)
  const handleLike = async () => {
    const nextLiked = !liked;
    setLiked(nextLiked);
    if (nextLiked && disliked) setDisliked(false);

    try {
      const action = nextLiked ? 'like' : 'unlike';
      const res = await fetch('/api/hwasi/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: Number(rawVideoId), action }),
      });
      const d = await res.json();
      if (d.likesCount !== undefined) setLikesCount(d.likesCount);
      if (d.dislikesCount !== undefined) setDislikesCount(d.dislikesCount);
    } catch {}
  };

  // Handle Dislike click
  const handleDislike = async () => {
    const nextDisliked = !disliked;
    setDisliked(nextDisliked);
    if (nextDisliked && liked) setLiked(false);

    try {
      const action = nextDisliked ? 'dislike' : 'undislike';
      const res = await fetch('/api/hwasi/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: Number(rawVideoId), action }),
      });
      const d = await res.json();
      if (d.likesCount !== undefined) setLikesCount(d.likesCount);
      if (d.dislikesCount !== undefined) setDislikesCount(d.dislikesCount);
    } catch {}
  };

  // Handle Bookmark toggle (5 free limit, unlimited for premium)
  const handleToggleBookmark = async () => {
    if (!user) {
      router.push(`/login?redirect=/watch/${encodedVideoId}`);
      return;
    }
    const nextBm = !isBookmarked;
    setIsBookmarked(nextBm);
    setBookmarkToast(nextBm ? '★ Saved to Bookmarks!' : 'Removed from Bookmarks');
    setTimeout(() => setBookmarkToast(''), 2500);

    try {
      const res = await fetch('/api/hwasi/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: Number(rawVideoId) }),
      });
      const d = await res.json();
      if (!res.ok && d.code === 'BOOKMARK_LIMIT_REACHED') {
        setIsBookmarked(false);
        setBookmarkToast('Free limit reached (max 5). Upgrade to Premium for unlimited bookmarks!');
        setTimeout(() => setBookmarkToast(''), 4000);
      }
    } catch {}
  };

  // Handle Download (All users see Download button; non-VIP sees clean Get Premium modal)
  const handleDownload = () => {
    if (viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') {
      window.location.href = `/api/download/${encodedVideoId}`;
    } else {
      setShowDownloadVipModal(true);
    }
  };

  // Handle Share link copy (encrypted URL)
  const handleShare = () => {
    const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/watch/${encodedVideoId}` : '';
    if (navigator.share) {
      navigator.share({ title, url: shareUrl }).catch(() => {});
    } else {
      navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
  };

  // Handle Submit Comment
  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!user) {
      router.push(`/login?redirect=/watch/${encodedVideoId}`);
      return;
    }
    if (!newComment.trim() || commentLoading) return;

    setCommentLoading(true);
    try {
      const res = await fetch('/api/hwasi/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: Number(rawVideoId), text: newComment }),
      });
      const d = await res.json();
      if (d.ok && d.comment) {
        setComments(prev => [d.comment, ...prev]);
        setNewComment('');
      }
    } catch {} finally {
      setCommentLoading(false);
    }
  };

  // Handle Add Tag (Image 3)
  const handleAddTag = async (customTag) => {
    const tagText = (customTag || newTagInput).trim();
    if (!tagText) return;
    if (!user) {
      router.push(`/login?redirect=/watch/${encodedVideoId}`);
      return;
    }
    setTagError('');
    setTagSubmitting(true);
    try {
      const res = await fetch('/api/hwasi/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: Number(rawVideoId),
          tag: tagText,
          title: title || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTagError(data.error || 'Failed to add tag');
      } else {
        setTags(data.tags || []);
        setUserHasAddedTag(true);
        setNewTagInput('');
        setShowTagModal(false);
      }
    } catch (e) {
      setTagError('Network error while adding tag');
    } finally {
      setTagSubmitting(false);
    }
  };

  // Handle Delete Tag (Image 3)
  const handleDeleteTag = async (tagObj) => {
    if (!user) return;
    try {
      const res = await fetch('/api/hwasi/tags', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: Number(rawVideoId),
          tagId: tagObj.id,
          tag: tagObj.tag,
        }),
      });
      const data = await res.json();
      if (res.ok && data.tags) {
        setTags(data.tags);
        const currentUserId = user.id || user.username;
        const stillHas = data.tags.some(t => !t.isDefault && (t.userId === currentUserId || t.username === user.username));
        setUserHasAddedTag(stillHas);
      }
    } catch (e) {
      console.warn('Failed to delete tag:', e);
    }
  };

  // Navigate to another video smoothly (show in-page VIP popup if locked so closing keeps user on suggestions!)
  const handleOpenRelated = (id) => {
    setActiveRelatedPreviewId(null);
    const isPriv = Boolean(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor');
    if (!isPriv && isVideoPremiumLocked(id, watchSettings, watchCurated)) {
      setVipModalId(Number(id));
      return;
    }
    router.push(`/watch/${encodeVideoId(id)}`);
  };

  // ── Auth, Limit, Blocked States ──
  if (state === 'loading') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#080014', color: '#fff' }}>
        <div style={{ width: 44, height: 44, border: '3px solid rgba(236,72,153,.3)', borderTop: '3px solid #ec4899', borderRadius: '50%', animation: 'spin .8s linear infinite' }} />
        <span style={{ marginTop: 16, fontSize: 13, color: 'rgba(255,255,255,.5)' }}>Loading media stream...</span>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  if (state === 'deleted') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#0a0015,#18002e)', color: '#fff', textAlign: 'center', padding: 24 }}>
        <div style={{ fontSize: 56, marginBottom: 16 }}>🚫</div>
        <h1 style={{ fontSize: 24, fontWeight: 900, marginBottom: 10 }}>Video Unavailable</h1>
        <p style={{ color: 'rgba(255,255,255,.6)', marginBottom: 24, maxWidth: 400 }}>This video has been removed or replaced.</p>
        <Link href="/gallery" style={{ padding: '12px 26px', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', borderRadius: 12, color: '#fff', fontWeight: 700, textDecoration: 'none', fontSize: 15 }}>← Back to Gallery</Link>
      </div>
    );
  }

  if (state === 'auth') {
    const gLimit = viewInfo?.limit ?? 2;
    const uLimit = viewInfo?.userLimit ?? 5;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#0a0015,#18002e)', color: '#fff', textAlign: 'center', padding: 24 }}>
        <div style={{ fontSize: 56, marginBottom: 14 }}>🔒</div>
        <h1 style={{ fontSize: 25, fontWeight: 900, marginBottom: 10, background: 'linear-gradient(to right,#fbcfe8,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          {viewInfo?.code === 'GUEST_LIMIT_REACHED' ? `Guest Free Limit Reached (${gLimit}/${gLimit})` : 'Login to Continue Watching'}
        </h1>
        <p style={{ color: 'rgba(255,255,255,.72)', marginBottom: 14, maxWidth: 440, lineHeight: 1.6, fontSize: 14 }}>
          {viewInfo?.code === 'GUEST_LIMIT_REACHED'
            ? <>You&apos;ve watched your <strong style={{ color: '#f59e0b' }}>{gLimit} free guest videos</strong> on this network/device.{viewInfo?.resetLabel ? <> Guest quota resets in <strong style={{ color: '#4ade80' }}>{viewInfo.resetLabel}</strong>.</> : ''}</>
            : 'Sign in or create a free account to watch more exclusive videos.'}
        </p>
        <div style={{ maxWidth: 420, width: '100%', background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.1)', borderRadius: 14, padding: '12px 16px', marginBottom: 22, fontSize: 13, color: 'rgba(255,255,255,.82)', textAlign: 'left', lineHeight: 1.65 }}>
          <div>✅ <strong>Free Account:</strong> Watch <strong>{uLimit} videos every 24h</strong> + Bookmarks</div>
          <div>👑 <strong>VIP Premium (₹59+):</strong> <strong>Unlimited streaming</strong>, 60%+ VIP collection, Downloads &amp; Zero Ads</div>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link href="/register" style={{ padding: '12px 26px', background: 'linear-gradient(135deg,#ec4899,#8b5cf6)', borderRadius: 12, color: '#fff', fontWeight: 800, textDecoration: 'none', fontSize: 15 }}>🚀 Create Free Account ({uLimit}/day)</Link>
          <Link href={`/login?redirect=/watch/${encodedVideoId}`} style={{ padding: '12px 26px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 12, color: '#fff', fontWeight: 700, textDecoration: 'none', fontSize: 15 }}>🔑 Login</Link>
        </div>
        {!viewInfo?.adBonusGranted && (
          <button
            type="button"
            onClick={() => { setRewardAdCountdown(10); setRewardMsg(''); setRewardAdOpen(true); }}
            style={{ marginTop: 14, padding: '11px 22px', borderRadius: 12, border: '1px solid rgba(56,189,248,.45)', background: 'linear-gradient(135deg, rgba(14,165,233,.22), rgba(139,92,246,.22))', color: '#7dd3fc', fontWeight: 800, fontSize: 13.5, cursor: 'pointer' }}
          >
            🎁 Watch 10s Sponsor Ad → Unlock +2 Free Videos Now
          </button>
        )}
        <Link href="/premium" style={{ marginTop: 12, padding: '10px 22px', borderRadius: 10, border: '1px solid rgba(245,158,11,.4)', background: 'rgba(245,158,11,.12)', color: '#fbbf24', fontWeight: 800, textDecoration: 'none', fontSize: 13 }}>💎 Or Go VIP Unlimited (₹59 Trial) →</Link>
        <Link href="/gallery" style={{ marginTop: 18, color: 'rgba(255,255,255,.45)', fontSize: 13, textDecoration: 'none' }}>← Back to Gallery</Link>

        {rewardAdOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(4,0,14,.9)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
            <div style={{ width: '100%', maxWidth: 400, background: '#110622', border: '1px solid rgba(56,189,248,.4)', borderRadius: 18, padding: 20, textAlign: 'center', position: 'relative' }}>
              <button type="button" onClick={() => setRewardAdOpen(false)} style={{ position: 'absolute', top: 10, right: 10, width: 28, height: 28, borderRadius: '50%', border: '1px solid rgba(255,255,255,.2)', background: 'rgba(255,255,255,.08)', color: '#fff', cursor: 'pointer' }}>✕</button>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#facc15', marginBottom: 8 }}>SPONSORED REWARD · +2 FREE VIDEOS</div>
              <div style={{ minHeight: 160, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.35)', borderRadius: 10, marginBottom: 14, padding: 8 }}>
                {(adsConfig?.webBannerSideZoneId || adsConfig?.mobileBannerSideZoneId || adsConfig?.webBannerTopZoneId) ? (
                  <ExoClickZone
                    zoneSpec={isMobileAdViewport ? (adsConfig?.mobileBannerSideZoneId || adsConfig?.webBannerSideZoneId) : (adsConfig?.webBannerSideZoneId || adsConfig?.webBannerTopZoneId)}
                    defaultSuffix="2"
                    classPrefix={adsConfig?.exoClassPrefix || 'eas6a97888e'}
                  />
                ) : (
                  <div style={{ fontSize: 13, color: 'rgba(255,255,255,.7)' }}>Sponsored by FapZora Partners</div>
                )}
              </div>
              {rewardMsg && <div style={{ color: '#fca5a5', fontSize: 12.5, marginBottom: 10 }}>{rewardMsg}</div>}
              <button
                type="button"
                disabled={rewardAdCountdown > 0 || rewardClaiming}
                onClick={handleClaimAdReward}
                style={{ width: '100%', padding: '12px 16px', borderRadius: 12, border: 'none', background: rewardAdCountdown > 0 ? 'rgba(255,255,255,.12)' : 'linear-gradient(135deg,#06b6d4,#3b82f6)', color: '#fff', fontWeight: 800, fontSize: 14, cursor: rewardAdCountdown > 0 ? 'default' : 'pointer' }}
              >
                {rewardAdCountdown > 0 ? `Unlocking +2 Videos in ${rewardAdCountdown}s…` : rewardClaiming ? 'Unlocking…' : '🎁 Claim +2 Free Videos & Play ▶'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (state === 'limit') {
    const lim = viewInfo?.limit ?? 5;
    const resetText = viewInfo?.resetLabel || (viewInfo?.hoursLeft ? `${viewInfo.hoursLeft}h` : '24h');
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#0a0015,#18002e)', color: '#fff', textAlign: 'center', padding: 24 }}>
        <div style={{ fontSize: 56, marginBottom: 14 }}>⏳</div>
        <h1 style={{ fontSize: 26, fontWeight: 900, marginBottom: 10, background: 'linear-gradient(to right,#fbcfe8,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          24h Free Watch Limit Reached ({lim}/{lim})
        </h1>
        <p style={{ color: 'rgba(255,255,255,.72)', marginBottom: 10, maxWidth: 440, lineHeight: 1.6 }}>
          {viewInfo?.limitMsg
            ? viewInfo.limitMsg
            : <>You have watched all <strong>{lim} free videos</strong> allowed per 24 hours on this account &amp; IP.</>}
        </p>
        <div style={{ padding: '10px 18px', borderRadius: 999, background: 'rgba(74,222,128,.12)', border: '1px solid rgba(74,222,128,.3)', color: '#4ade80', fontWeight: 800, fontSize: 13, marginBottom: 18 }}>
          🔄 After 24h ({resetText} remaining) you can watch {lim} more free videos again!
        </div>
        <div style={{ maxWidth: 420, width: '100%', background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.3)', borderRadius: 16, padding: '14px 18px', marginBottom: 22, fontSize: 13, color: 'rgba(255,255,255,.82)', textAlign: 'left', lineHeight: 1.7 }}>
          <div style={{ fontWeight: 800, color: '#fbbf24', marginBottom: 4 }}>👑 Why upgrade to VIP Premium?</div>
          <div>• Unlimited videos 24/7 — never wait for timer resets</div>
          <div>• Instant unlock of all 60%+ VIP Exclusive &amp; Insta Viral clips</div>
          <div>• Offline HD downloads + Zero Ads · Starts at ₹59</div>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link href="/premium" style={{ padding: '13px 28px', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', borderRadius: 12, color: '#fff', fontWeight: 800, textDecoration: 'none', fontSize: 15, boxShadow: '0 8px 25px rgba(236,72,153,.35)' }}>🚀 Unlock Unlimited VIP (from ₹59)</Link>
          {!viewInfo?.adBonusGranted && (
            <button
              type="button"
              onClick={() => { setRewardAdCountdown(10); setRewardMsg(''); setRewardAdOpen(true); }}
              style={{ padding: '13px 22px', background: 'linear-gradient(135deg,#0284c7,#4f46e5)', borderRadius: 12, color: '#fff', border: 'none', fontWeight: 800, fontSize: 14, cursor: 'pointer', boxShadow: '0 8px 22px rgba(14,165,233,.35)' }}
            >
              🎁 Watch Ad → +2 Free Videos
            </button>
          )}
          {watchSettings?.referralsEnabled === true && (
            <Link href="/gallery?view=profile" style={{ padding: '13px 22px', background: 'rgba(139,92,246,.16)', border: '1px solid rgba(139,92,246,.35)', borderRadius: 12, color: '#c4b5fd', fontWeight: 700, textDecoration: 'none', fontSize: 14 }}>🎁 Invite 2 Friends = 10/Day</Link>
          )}
          <Link href="/gallery" style={{ padding: '13px 24px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 12, color: '#fff', fontWeight: 700, textDecoration: 'none', fontSize: 15 }}>Back to Gallery</Link>
        </div>

        {rewardAdOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(4,0,14,.9)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
            <div style={{ width: '100%', maxWidth: 400, background: '#110622', border: '1px solid rgba(56,189,248,.4)', borderRadius: 18, padding: 20, textAlign: 'center', position: 'relative' }}>
              <button type="button" onClick={() => setRewardAdOpen(false)} style={{ position: 'absolute', top: 10, right: 10, width: 28, height: 28, borderRadius: '50%', border: '1px solid rgba(255,255,255,.2)', background: 'rgba(255,255,255,.08)', color: '#fff', cursor: 'pointer' }}>✕</button>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#facc15', marginBottom: 8 }}>SPONSORED REWARD · +2 FREE VIDEOS</div>
              <div style={{ minHeight: 160, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.35)', borderRadius: 10, marginBottom: 14, padding: 8 }}>
                {(adsConfig?.webBannerSideZoneId || adsConfig?.mobileBannerSideZoneId || adsConfig?.webBannerTopZoneId) ? (
                  <ExoClickZone
                    zoneSpec={isMobileAdViewport ? (adsConfig?.mobileBannerSideZoneId || adsConfig?.webBannerSideZoneId) : (adsConfig?.webBannerSideZoneId || adsConfig?.webBannerTopZoneId)}
                    defaultSuffix="2"
                    classPrefix={adsConfig?.exoClassPrefix || 'eas6a97888e'}
                  />
                ) : (
                  <div style={{ fontSize: 13, color: 'rgba(255,255,255,.7)' }}>Sponsored by FapZora Partners</div>
                )}
              </div>
              {rewardMsg && <div style={{ color: '#fca5a5', fontSize: 12.5, marginBottom: 10 }}>{rewardMsg}</div>}
              <button
                type="button"
                disabled={rewardAdCountdown > 0 || rewardClaiming}
                onClick={handleClaimAdReward}
                style={{ width: '100%', padding: '12px 16px', borderRadius: 12, border: 'none', background: rewardAdCountdown > 0 ? 'rgba(255,255,255,.12)' : 'linear-gradient(135deg,#06b6d4,#3b82f6)', color: '#fff', fontWeight: 800, fontSize: 14, cursor: rewardAdCountdown > 0 ? 'default' : 'pointer' }}
              >
                {rewardAdCountdown > 0 ? `Unlocking +2 Videos in ${rewardAdCountdown}s…` : rewardClaiming ? 'Unlocking…' : '🎁 Claim +2 Free Videos & Play ▶'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (state === 'blocked') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#0a0015,#18002e)', color: '#fff', textAlign: 'center', padding: 24, position: 'relative' }}>
        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined' && window.history.length > 1) router.back();
            else router.push('/gallery');
          }}
          aria-label="Close"
          style={{ position: 'fixed', top: 20, right: 20, width: 40, height: 40, borderRadius: '50%', background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.2)', color: '#fff', fontSize: 18, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          ✕
        </button>
        <div style={{ fontSize: 56, marginBottom: 16 }}>💎</div>
        <h1 style={{ fontSize: 26, fontWeight: 900, marginBottom: 10, background: 'linear-gradient(to right,#fbcfe8,#ec4899)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>Exclusive VIP Video</h1>
        <p style={{ color: 'rgba(255,255,255,.65)', marginBottom: 24, maxWidth: 420, lineHeight: 1.6 }}>This video belongs to our VIP Collection. Unlock all 60%+ VIP clips, Insta Viral &amp; unlimited streaming starting at ₹59!</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link href="/premium" style={{ padding: '12px 26px', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', borderRadius: 12, color: '#fff', fontWeight: 800, textDecoration: 'none', fontSize: 15 }}>💎 Get Premium VIP (from ₹59)</Link>
          {!user && (
            <Link href={`/login?redirect=/watch/${encodedVideoId}`} style={{ padding: '12px 26px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 12, color: '#fff', fontWeight: 700, textDecoration: 'none', fontSize: 15 }}>🔑 Login</Link>
          )}
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && window.history.length > 1) router.back();
              else router.push('/gallery');
            }}
            style={{ padding: '12px 26px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 12, color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer' }}
          >
            ✕ Close / Go Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="watch-page-wrapper">
      {/* ── Slide-out Left Navigation Drawer (Unified with Home Sidebar) ── */}
      {drawerOpen && (
        <div className="drawer-overlay" onClick={() => setDrawerOpen(false)} />
      )}
      <aside className={`drawer-sidebar ${drawerOpen ? 'drawer-open' : ''}`}>
        <div className="drawer-header" style={{ padding: '14px 16px' }}>
          <Link href="/gallery" className="brand-logo" onClick={() => setDrawerOpen(false)}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <span style={{ background: 'linear-gradient(180deg,#fde047,#facc15,#eab308)', color: '#000', padding: '2px 7px', borderRadius: 6, fontWeight: 900 }}>Fap</span>
              <span style={{ color: '#fff', fontWeight: 900 }}>Zora</span>
            </span>
          </Link>
          <button className="drawer-close-btn" onClick={() => setDrawerOpen(false)} aria-label="Close menu">✕</button>
        </div>

        {/* Appearance row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
          <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.08em', color: 'rgba(255,255,255,.45)', textTransform: 'uppercase' }}>APPEARANCE</span>
          <button type="button" onClick={toggleTheme} style={{ background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 999, padding: '4px 12px', color: '#f1f5f9', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            {theme === 'dark' ? '☀️ Light' : '🌙 Dark'}
          </button>
        </div>

        {/* Mobile Video Layout (Controls Suggested Videos Grid!) */}
        <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.06em', color: 'rgba(255,255,255,.45)', textTransform: 'uppercase', marginBottom: 8 }}>📱 VIDEO LAYOUT</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={() => toggleMobileGrid(1)} style={{ flex: 1, padding: '7px 4px', borderRadius: 9, border: mobileGridCols === 1 ? '1px solid #ec4899' : '1px solid rgba(255,255,255,.12)', background: mobileGridCols === 1 ? 'rgba(236,72,153,.14)' : 'rgba(255,255,255,.04)', color: mobileGridCols === 1 ? '#f472b6' : '#94a3b8', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ▬ Single
            </button>
            <button type="button" onClick={() => toggleMobileGrid(2)} style={{ flex: 1, padding: '7px 4px', borderRadius: 9, border: mobileGridCols === 2 ? '1px solid #ec4899' : '1px solid rgba(255,255,255,.12)', background: mobileGridCols === 2 ? 'rgba(236,72,153,.14)' : 'rgba(255,255,255,.04)', color: mobileGridCols === 2 ? '#f472b6' : '#94a3b8', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ⊞ 2 per row
            </button>
          </div>
        </div>

        {/* Hover Video Preview Toggle (Controls Suggested Video Previews!) */}
        <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.06em', color: 'rgba(255,255,255,.45)', textTransform: 'uppercase', marginBottom: 8 }}>🎬 HOVER VIDEO PREVIEW</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={() => toggleHoverPreview(true)} style={{ flex: 1, padding: '7px 4px', borderRadius: 9, border: hoverPreviewEnabled ? '1px solid #ec4899' : '1px solid rgba(255,255,255,.12)', background: hoverPreviewEnabled ? 'rgba(236,72,153,.14)' : 'rgba(255,255,255,.04)', color: hoverPreviewEnabled ? '#f472b6' : '#94a3b8', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ▶ ON
            </button>
            <button type="button" onClick={() => toggleHoverPreview(false)} style={{ flex: 1, padding: '7px 4px', borderRadius: 9, border: !hoverPreviewEnabled ? '1px solid #ec4899' : '1px solid rgba(255,255,255,.12)', background: !hoverPreviewEnabled ? 'rgba(236,72,153,.14)' : 'rgba(255,255,255,.04)', color: !hoverPreviewEnabled ? '#f472b6' : '#94a3b8', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
              ✕ OFF
            </button>
          </div>
        </div>

        <nav className="drawer-nav">
          <Link href="/gallery" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
            <span className="drawer-nav-icon">🏠</span>
            <span>Home</span>
          </Link>
          {user && (
            <>
              <Link href="/gallery?view=bookmarks" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
                <span className="drawer-nav-icon">🔖</span>
                <span>Bookmarks</span>
              </Link>
              <Link href="/gallery?view=history" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
                <span className="drawer-nav-icon">🕒</span>
                <span>History</span>
              </Link>
            </>
          )}
          {user?.role === 'admin' && (
            <Link href="/admin" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
              <span className="drawer-nav-icon">⚙️</span>
              <span>Admin Panel</span>
            </Link>
          )}
          {user?.role === 'advisor' && (
            <Link href="/advisor" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
              <span className="drawer-nav-icon">💼</span>
              <span>Advisor Panel</span>
            </Link>
          )}
          <div style={{ height: 1, background: 'rgba(255,255,255,.08)', margin: '4px 8px' }} />
          <Link href="/premium" className="drawer-nav-item drawer-nav-highlight" onClick={() => setDrawerOpen(false)}>
            <span className="drawer-nav-icon">👑</span>
            <span>{viewInfo?.isPremium ? 'Extend Premium' : 'Buy Premium'}</span>
          </Link>
          {user && (
            <Link href="/gallery?view=profile" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
              <span className="drawer-nav-icon">👤</span>
              <span>My Profile / Settings</span>
            </Link>
          )}
          {!user && (
            <Link href="/support" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
              <span className="drawer-nav-icon">💬</span>
              <span>Help &amp; Support</span>
            </Link>
          )}
          <Link href="/terms" className="drawer-nav-item" onClick={() => setDrawerOpen(false)}>
            <span className="drawer-nav-icon">📄</span>
            <span>Terms of Service</span>
          </Link>
          {!user && (
            <>
              <Link href={`/login?redirect=/watch/${encodedVideoId}`} className="drawer-nav-item" onClick={() => setDrawerOpen(false)} style={{ color: '#60a5fa' }}>
                <span className="drawer-nav-icon">🔑</span>
                <span>Login</span>
              </Link>
              <Link href="/register" className="drawer-nav-item" onClick={() => setDrawerOpen(false)} style={{ color: '#ec4899', fontWeight: 700 }}>
                <span className="drawer-nav-icon">🚀</span>
                <span>Register Free</span>
              </Link>
            </>
          )}
        </nav>

        <div className="drawer-footer" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="drawer-avatar" style={{ borderRadius: '50%', width: 34, height: 34, fontSize: 12 }}>
            {user?.displayName?.slice(0, 2).toUpperCase() || user?.username?.slice(0, 2).toUpperCase() || 'DH'}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {user?.displayName || user?.username || 'Guest Visitor'}
            </div>
            <div style={{ fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,.5)', textTransform: 'uppercase' }}>
              {user?.role === 'admin' ? 'ADMIN' : user?.role === 'advisor' ? 'ADVISOR' : viewInfo?.isPremium ? 'VIP' : user ? 'MEMBER' : 'GUEST'}
            </div>
          </div>
          {user ? (
            <button
              type="button"
              onClick={async () => {
                await fetch('/api/logout', { method: 'POST' });
                window.location.href = '/login';
              }}
              style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
            >
              ⏏ Logout
            </button>
          ) : (
            <Link href={`/login?redirect=/watch/${encodedVideoId}`} style={{ color: '#60a5fa', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>
              Login
            </Link>
          )}
        </div>
      </aside>

      {/* ── Top Navbar (Unified with Home Header!) ── */}
      <header className="watch-header">
        <div className="watch-header-inner">
          <div className="watch-brand">
            <button
              type="button"
              className="hamburger-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open Navigation Menu"
            >
              ☰
            </button>
            <Link href="/gallery" className="brand-logo">
              <span className="brand-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <span style={{ background: '#facc15', color: '#000', padding: '1px 6px', borderRadius: 5, fontWeight: 900 }}>Fap</span>
                <span style={{ color: '#fff', fontWeight: 900 }}>Zora</span>
              </span>
            </Link>
          </div>

          {/* Header Search Banner */}
          <form
            className="watch-search-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              if (headerSearch.trim()) {
                router.push('/gallery?q=' + encodeURIComponent(headerSearch.trim()));
              }
            }}
          >
            <span className="watch-search-icon">🔍</span>
            <input
              type="text"
              className="watch-search-input"
              placeholder="Search 20k+ videos..."
              value={headerSearch}
              onChange={(e) => setHeaderSearch(e.target.value)}
            />
            {headerSearch && (
              <button
                type="button"
                className="watch-search-clear"
                onClick={() => setHeaderSearch('')}
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </form>

          <div className="watch-header-right">
            <button
              type="button"
              onClick={toggleTheme}
              title="Toggle theme"
              className="watch-theme-btn"
              style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.14)', color: '#e2e8f0', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>

            {user && !['admin', 'advisor'].includes(user.role) && !viewInfo?.isPremium && (
              <Link
                href="/premium"
                className="views-badge"
                style={{ textDecoration: 'none', background: 'rgba(124,58,237,.18)', borderColor: 'rgba(139,92,246,.38)', color: '#ddd6fe' }}
                title={viewInfo?.resetLabel ? `Resets in ${viewInfo.resetLabel}` : 'Rolling 24h free quota'}
              >
                🎬 {viewInfo?.remaining ?? Math.max(0, (viewInfo?.limit ?? 5) - ((viewInfo?.viewsToday ?? viewInfo?.count) ?? 0))} of {viewInfo?.limit ?? 5} free left today
              </Link>
            )}

            {user && streakInfo && !['admin', 'advisor'].includes(user.role) && (
              <button
                type="button"
                onClick={() => setStreakModalOpen(true)}
                style={{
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
                title="Click to check in today (7-day streak = 1 Day Free VIP)"
              >
                🔥 {streakInfo.streak || 0}/7
                {!streakInfo.checkedInToday && (
                  <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#f97316', marginLeft: 4, boxShadow: '0 0 8px #f97316' }} />
                )}
              </button>
            )}

            {user ? (
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen(o => !o)}
                  style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', padding: '4px 10px 4px 4px', borderRadius: 100, background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.14)', color: '#fff' }}
                >
                  <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800 }}>
                    {user?.displayName?.slice(0, 2).toUpperCase() || user?.username?.slice(0, 2).toUpperCase() || 'U'}
                  </span>
                  <span className="watch-user-name" style={{ fontSize: 12, fontWeight: 700, maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {user.displayName || user.username}
                  </span>
                  <span style={{ fontSize: 9, fontWeight: 800, textTransform: 'uppercase', padding: '2px 7px', borderRadius: 100, background: viewInfo?.isPremium ? 'rgba(124,58,237,.22)' : 'rgba(245,158,11,.15)', color: viewInfo?.isPremium ? '#a78bfa' : '#f59e0b' }}>
                    {user.role === 'admin' ? 'ADMIN' : user.role === 'advisor' ? 'ADVISOR' : viewInfo?.isPremium ? 'VIP' : 'MEMBER'}
                  </span>
                  <span style={{ fontSize: 10, color: 'rgba(255,255,255,.5)' }}>▾</span>
                </button>
                {userMenuOpen && (
                  <div style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, background: '#120720', border: '1px solid rgba(255,255,255,.12)', borderRadius: 14, padding: 8, minWidth: 200, zIndex: 120, boxShadow: '0 16px 40px rgba(0,0,0,.6)' }}>
                    <Link href="/gallery?view=profile" onClick={() => setUserMenuOpen(false)} style={{ display: 'block', padding: '8px 10px', borderRadius: 8, color: '#e2e8f0', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>👤 My Profile / Settings</Link>
                    <Link href="/gallery?view=bookmarks" onClick={() => setUserMenuOpen(false)} style={{ display: 'block', padding: '8px 10px', borderRadius: 8, color: '#e2e8f0', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}>🔖 My Bookmarks</Link>
                    {!viewInfo?.isPremium && user.role === 'viewer' && (
                      <Link href="/premium" onClick={() => setUserMenuOpen(false)} style={{ display: 'block', padding: '8px 10px', borderRadius: 8, color: '#fbbf24', fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>👑 Buy Premium</Link>
                    )}
                    <div style={{ height: 1, background: 'rgba(255,255,255,.08)', margin: '4px 0' }} />
                    <button
                      type="button"
                      onClick={async () => { await fetch('/api/logout', { method: 'POST' }); window.location.href = '/login'; }}
                      style={{ width: '100%', textAlign: 'left', padding: '8px 10px', borderRadius: 8, border: 'none', background: 'none', color: '#f87171', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                    >
                      🚪 Sign Out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="views-badge" title={viewInfo?.resetLabel ? `Resets in ${viewInfo.resetLabel}` : 'Guest 24h limit'}>
                  {viewInfo?.remaining ?? Math.max(0, (viewInfo?.limit ?? 2) - ((viewInfo?.viewsToday ?? viewInfo?.count) ?? 0))} of {viewInfo?.limit ?? 2} left
                </span>
                <Link href={`/login?redirect=/watch/${encodedVideoId}`} className="vip-btn" style={{ padding: '5px 10px', fontSize: 11.5 }}>
                  Login
                </Link>
                <Link href="/register" className="vip-btn" style={{ background: 'linear-gradient(135deg,#ec4899,#8b5cf6)', padding: '5px 10px', fontSize: 11.5, border: 'none' }}>
                  Register 🚀
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ── Main Watch Content Area ── */}
      <main className="watch-main-content">
        <div className="player-container">
          {/* Video Title & Meta Bar at Top */}
          <div className="video-title-row">
            <h1 className="video-main-heading">{title}</h1>
            <div className="video-badges-row">
              <span className="badge-item badge-quality">720p HD</span>
              <span className="badge-item badge-cat">Exclusive HD</span>
              {(user?.role === 'admin' || user?.role === 'advisor') && Number(rawVideoId) >= 10000 && (
                <span className="badge-item badge-cdn">HindiBF</span>
              )}

              {/* ── Interactive Tags Row (Matching Image 3) ── */}
              <div className="tags-row-wrapper">
                <span className="tags-heading-label">Tags:</span>
                <div className="tags-pills-container">
                  {tags.map((t) => (
                    <span
                      key={t.id || t.tag}
                      className="tag-badge-pill"
                      onClick={() => router.push(`/gallery?q=${encodeURIComponent(t.tag)}`)}
                      title={`Filter by tag "${t.tag}"`}
                    >
                      {t.tag}
                      {t.canDelete && (
                        <button
                          type="button"
                          className="tag-delete-x"
                          title="Delete tag"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteTag(t);
                          }}
                        >
                          ✕
                        </button>
                      )}
                    </span>
                  ))}

                  {/* ✏️ Edit tags button (Image 3) */}
                  {tags.length < 10 && (
                    <button
                      type="button"
                      className="edit-tags-action-btn"
                      onClick={() => {
                        if (!user) {
                          router.push(`/login?redirect=/watch/${encodedVideoId}`);
                          return;
                        }
                        setShowTagModal(true);
                        setTagError('');
                      }}
                      title={userHasAddedTag ? 'Edit or delete your tag' : 'Add a tag to this video'}
                    >
                      ✏️ Edit tags
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ── Top Banner Above Video Player (Desktop Non-VIP Only — removed on mobile to eliminate lag) ── */}
          {!isMobileAdViewport && adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') && (adsConfig.webBannerTopZoneId || adsConfig.mobileBannerTopZoneId) && (
            <ExoClickZone
              zoneSpec={adsConfig.webBannerTopZoneId || adsConfig.mobileBannerTopZoneId}
              defaultSuffix="2"
              classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
              label="Sponsored"
              style={{ marginBottom: 4 }}
            />
          )}

          {/* Custom Video Player + Desktop Side Banner */}
          <div className={`player-stage-grid ${(adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') && (adsConfig.webBannerSideZoneId || adsConfig.mobileBannerSideZoneId)) ? 'has-side-ad' : ''}`}>
            <div className={`player-viewport ${isPortrait ? 'portrait-mode' : 'landscape-mode'}`}>
              <CustomVideoPlayer
                key={src || rawVideoId}
                src={src}
                videoId={rawVideoId}
                title={title}
                isPremium={Boolean(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor')}
                vastUrl={adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? (adsConfig.vastUrl || '') : ''}
                pauseVastUrl={adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? (adsConfig.pauseVastUrl || '') : ''}
                pauseBannerZoneSpec={adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? (isMobileAdViewport ? (adsConfig.mobileBannerSideZoneId || adsConfig.webBannerSideZoneId || adsConfig.webBannerTopZoneId) : (adsConfig.webBannerSideZoneId || adsConfig.webBannerTopZoneId)) : ''}
                exoClassPrefix={adsConfig?.exoClassPrefix || 'eas6a97888e'}
                vastFallbackUrl={adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? (adsConfig.vastFallbackUrl || '') : ''}
                onPlayerInteract={() => setPopunderArmed(true)}
                onDownload={handleDownload}
                onDurationDetected={(sec) => reportLearnedDuration(rawVideoId, sec)}
                autoPlay={true}
                onAspectChange={({ isPortrait }) => setIsPortrait(Boolean(isPortrait))}
                onNext={null} /* NO auto-play next video on ended */
              />
            </div>

            {adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') && (adsConfig.webBannerSideZoneId || adsConfig.mobileBannerSideZoneId) && (
              <aside className="player-side-ad-col">
                <ExoClickZone
                  zoneSpec={isMobileAdViewport ? (adsConfig.mobileBannerSideZoneId || adsConfig.webBannerSideZoneId) : (adsConfig.webBannerSideZoneId || adsConfig.mobileBannerSideZoneId)}
                  defaultSuffix="2"
                  classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
                  label="Advertisement"
                />
              </aside>
            )}
          </div>

          {/* Toast Notification */}
          {bookmarkToast && (
            <div className="toast-notification">
              {bookmarkToast}
            </div>
          )}

          {/* ── Interactive Tag Editor Modal (Image 3) ── */}
          {showTagModal && (
            <div className="tag-modal-overlay" onClick={() => setShowTagModal(false)}>
              <div className="tag-modal-box" onClick={(e) => e.stopPropagation()}>
                <div className="tag-modal-header">
                  <h3 className="tag-modal-title">🏷️ Video Tags ({tags.length}/10)</h3>
                  <button type="button" className="tag-modal-close" onClick={() => setShowTagModal(false)}>✕</button>
                </div>

                <p className="tag-modal-sub">
                  {user?.role === 'admin' || user?.role === 'advisor'
                    ? '🛡️ Admin Mode: You can add and delete any tag on this video (max 10).'
                    : userHasAddedTag
                    ? '✓ You have added 1 tag to this video. You can delete or edit it below.'
                    : 'Add 1 relevant tag to this video (e.g. bhabhi, boobs, romantic). Max 10 per video.'}
                </p>

                {tagError && <div className="tag-modal-err">{tagError}</div>}

                {/* Add new tag form if user has not added or is admin */}
                {(user?.role === 'admin' || user?.role === 'advisor' || !userHasAddedTag) && tags.length < 10 && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleAddTag();
                    }}
                    className="tag-modal-form"
                  >
                    <input
                      type="text"
                      className="tag-modal-input"
                      placeholder="e.g. big boobs, bhabhi, cute..."
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      maxLength={25}
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="tag-modal-submit-btn"
                      disabled={tagSubmitting || !newTagInput.trim()}
                    >
                      {tagSubmitting ? 'Adding...' : '+ Add Tag'}
                    </button>
                  </form>
                )}

                {/* Quick suggestions */}
                {(!userHasAddedTag || user?.role === 'admin' || user?.role === 'advisor') && tags.length < 10 && (
                  <div className="tag-suggestions-wrap">
                    <span className="tag-sugg-title">Quick suggestions:</span>
                    <div className="tag-sugg-pills">
                      {['bhabhi', 'boobs', 'sexy', 'desi', 'mms', 'viral', 'romantic', 'cute']
                        .filter(s => !tags.some(t => t.tag.toLowerCase() === s))
                        .slice(0, 6)
                        .map(s => (
                          <button
                            key={s}
                            type="button"
                            className="tag-sugg-chip"
                            onClick={() => handleAddTag(s)}
                            disabled={tagSubmitting}
                          >
                            +{s}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {/* Current tags in this video */}
                <div className="tag-modal-current">
                  <div className="tag-current-heading">Active tags on this video:</div>
                  <div className="tag-current-list">
                    {tags.map(t => (
                      <div key={t.id || t.tag} className="tag-current-item">
                        <span className="tag-badge-pill static-view">{t.tag}</span>
                        {t.canDelete && (
                          <button
                            type="button"
                            className="tag-current-del-btn"
                            onClick={() => handleDeleteTag(t)}
                            title="Delete this tag"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Eporner/YouTube Action Bar Directly Below Video ── */}
          <div className="video-action-bar">
            {/* Left: Views, Like & Dislike */}
            <div className="action-bar-left">
              <div className="views-counter">
                👁️ <strong>{Math.max(120, (Number(rawVideoId) * 37) % 500000 + 450).toLocaleString()}</strong> views
              </div>

              <div className="like-dislike-group">
                {/* Like Button */}
                <button
                  type="button"
                  onClick={handleLike}
                  className={`action-btn vote-btn ${liked ? 'active-like' : ''}`}
                  title={user?.role === 'admin' ? `Likes: ${likesCount ?? 0}` : 'Like this video'}
                >
                  <span className="btn-icon">👍</span>
                  <span className="btn-txt">Like</span>
                  {user?.role === 'admin' && likesCount !== null && (
                    <span className="admin-vote-badge">{likesCount}</span>
                  )}
                </button>

                {/* Dislike Button */}
                <button
                  type="button"
                  onClick={handleDislike}
                  className={`action-btn vote-btn ${disliked ? 'active-dislike' : ''}`}
                  title={user?.role === 'admin' ? `Dislikes: ${dislikesCount ?? 0}` : 'Dislike this video'}
                >
                  <span className="btn-icon">👎</span>
                  <span className="btn-txt">Dislike</span>
                  {user?.role === 'admin' && dislikesCount !== null && (
                    <span className="admin-vote-badge">{dislikesCount}</span>
                  )}
                </button>
              </div>
            </div>

            {/* Right: Comments Shortcut, Save, Report, Download, Share */}
            <div className="action-bar-right">
              <button
                type="button"
                className="action-btn"
                onClick={() => commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
              >
                <span className="btn-icon">💬</span>
                <span className="btn-txt">Comments ({comments.length})</span>
              </button>

              <button
                type="button"
                className={`action-btn ${isBookmarked ? 'active-save' : ''}`}
                onClick={handleToggleBookmark}
              >
                <span className="btn-icon">{isBookmarked ? '★' : '🔖'}</span>
                <span className="btn-txt">{isBookmarked ? 'Saved' : 'Save'}</span>
              </button>

              <button
                type="button"
                className="action-btn"
                onClick={() => setShowReport(true)}
              >
                <span className="btn-icon">🚩</span>
                <span className="btn-txt">Report</span>
              </button>

              <button
                type="button"
                className="action-btn download-highlight"
                onClick={handleDownload}
                title={(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? 'Download HD MP4' : 'VIP Only — Click to Unlock'}
              >
                <span className="btn-icon">⬇</span>
                <span className="btn-txt">{(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') ? 'Download' : 'Download 💎'}</span>
              </button>

              <button
                type="button"
                className="action-btn"
                onClick={handleShare}
              >
                <span className="btn-icon">🔗</span>
                <span className="btn-txt">{shareCopied ? 'Copied!' : 'Share'}</span>
              </button>
            </div>
          </div>

          {/* ── High-RPM Native 4x1 / 2x2 Recommendation Widget (PC & Mobile Non-VIP) ── */}
          {adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') && adsConfig.nativeWidgetZoneId && (
            <div style={{ width: '100%', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 14, padding: '10px 12px', marginTop: 14 }}>
              <ExoClickZone
                zoneSpec={adsConfig.nativeWidgetZoneId}
                defaultSuffix="20"
                classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
                label="Recommended For You · Sponsored"
              />
            </div>
          )}

          {/* ── 1. Related Videos Grid (Positioned directly after action bar) ── */}
          <section className="related-videos-section">
            <div className="related-head">
              <h2 className="related-heading">
                Videos related to <span className="related-title-accent">{title.slice(0, 40)}...</span>
              </h2>
            </div>

            <div className={`related-grid ${mobileGridCols === 1 ? 'mobile-single' : 'mobile-cols2'}`}>
              {relatedVideos.slice(0, relatedLimit).map(relId => (
                <RelatedVideoCard
                  key={relId}
                  relId={relId}
                  title={allTitles[String(relId)] || (user?.role === 'admin' || user?.role === 'advisor' ? `Exclusive Video #${relId}` : 'Exclusive FapZora Video')}
                  thumbSrc={thumbSrc}
                  user={user}
                  isPremiumVideo={isVideoPremiumLocked(relId, watchSettings, watchCurated)}
                  hasSprite={spriteIds.has(Number(relId))}
                  isHdSprite={hdSpriteIds.has(Number(relId))}
                  durationSec={videoDurations[String(relId)]}
                  onDurationLearned={reportLearnedDuration}
                  disablePreview={!hoverPreviewEnabled}
                  activePreviewId={activeRelatedPreviewId}
                  setActivePreviewId={setActiveRelatedPreviewId}
                  onOpen={handleOpenRelated}
                />
              ))}
            </div>

            {/* "Show more related videos" Button */}
            {relatedVideos.length > relatedLimit && (
              <div className="show-more-wrap">
                <button
                  type="button"
                  className="btn-show-more"
                  onClick={() => setRelatedLimit(prev => prev + 12)}
                >
                  Show more related videos ⬇
                </button>
              </div>
            )}
          </section>

          {/* ── Banner Near Comments (Desktop Non-VIP Only — mobile keeps only Pause + Side Banner + Pre-Roll + Popunder) ── */}
          {!isMobileAdViewport && adsConfig?.adsEnabled && !(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor') && (adsConfig.webBannerBottomZoneId || adsConfig.mobileBannerBottomZoneId) && (
            <ExoClickZone
              zoneSpec={adsConfig.webBannerBottomZoneId || adsConfig.mobileBannerBottomZoneId}
              defaultSuffix="2"
              classPrefix={adsConfig.exoClassPrefix || 'eas6a97888e'}
              label="Sponsored"
              style={{ margin: '10px 0' }}
            />
          )}

          {/* ── 2. Comments Section (Positioned at the very bottom) ── */}
          <section ref={commentsSectionRef} className="comments-section">
            <div className="comments-head">
              <h2 className="comments-heading">Comments ({comments.length})</h2>
              <p className="comments-sub">Share your thoughts on this video with other members.</p>
            </div>

            {/* Add Comment Box */}
            <form onSubmit={handleAddComment} className="comment-input-box">
              <label className="comment-label">Your comment:</label>
              <textarea
                className="comment-textarea"
                rows={3}
                placeholder={user ? "Write a respectful comment..." : "Sign in to write a comment..."}
                value={newComment}
                onChange={e => setNewComment(e.target.value)}
                maxLength={500}
                disabled={!user}
              />
              <div className="comment-form-footer">
                <span className="char-count">{newComment.length}/500</span>
                <button
                  type="submit"
                  className="btn-add-comment"
                  disabled={!user || !newComment.trim() || commentLoading}
                >
                  {commentLoading ? 'Posting...' : 'Add comment'}
                </button>
              </div>
            </form>

            {/* Comments List */}
            <div className="comments-list">
              {comments.length === 0 ? (
                <div className="no-comments">No comments yet. Be the first to comment on this video!</div>
              ) : (
                comments.map(c => (
                  <div key={c.id} className="comment-card">
                    <div className="comment-avatar">
                      {c.displayName?.slice(0, 2).toUpperCase() || c.username?.slice(0, 2).toUpperCase() || 'U'}
                    </div>
                    <div className="comment-body">
                      <div className="comment-meta">
                        <span className="comment-author">@{c.username}</span>
                        <span className="comment-dot">·</span>
                        <span className="comment-time">{timeAgo(c.timestamp)}</span>
                      </div>
                      <div className="comment-text">{c.text}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>

      {/* ── ExoClick Global Overlays: Instant Message, Fullpage Interstitial & 1 Popunder on Video Click ── */}
      <ExoClickGlobalOverlays
        adsConfig={adsConfig}
        isPremium={Boolean(viewInfo?.isPremium || user?.role === 'admin' || user?.role === 'advisor')}
        popunderArmed={popunderArmed}
        onPopunderConsumed={() => setPopunderArmed(false)}
      />

      {/* ── Report Modal ── */}
      {showReport && (
        <div className="modal-overlay" onClick={() => setShowReport(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>🚩 Report Video</h3>
            {reportSuccess ? (
              <p style={{ color: '#22c55e', fontWeight: 700 }}>Thank you! Your report has been submitted to admin.</p>
            ) : (
              <>
                <p style={{ fontSize: 13, color: 'rgba(255,255,255,.6)', marginBottom: 14 }}>Please select a reason for reporting this video:</p>
                <select
                  value={reportReason}
                  onChange={e => setReportReason(e.target.value)}
                  style={{ width: '100%', padding: '10px 14px', borderRadius: 10, background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.15)', color: '#fff', marginBottom: 16 }}
                >
                  <option value="Broken video">Broken video / Won't play</option>
                  <option value="Audio issues">No sound / Audio out of sync</option>
                  <option value="Duplicate">Duplicate video</option>
                  <option value="Incorrect title">Wrong title or thumbnail</option>
                  <option value="Other">Other issue</option>
                </select>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    style={{ flex: 1, padding: '10px', borderRadius: 10, background: '#ec4899', color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer' }}
                    onClick={async () => {
                      try {
                        await fetch('/api/hwasi/report', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ videoId: Number(rawVideoId), reason: reportReason }),
                        });
                        setReportSuccess(true);
                        setTimeout(() => { setShowReport(false); setReportSuccess(false); }, 1800);
                      } catch {}
                    }}
                  >
                    Submit Report
                  </button>
                  <button
                    type="button"
                    style={{ padding: '10px 18px', borderRadius: 10, background: 'rgba(255,255,255,.1)', color: '#fff', border: 'none', cursor: 'pointer' }}
                    onClick={() => setShowReport(false)}
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── VIP Suggestion Modal (stay on page with ✕ close) ── */}
      {vipModalId && (
        <div className="modal-overlay" onClick={() => setVipModalId(null)}>
          <div
            className="modal-box"
            onClick={e => e.stopPropagation()}
            style={{ position: 'relative', textAlign: 'center', maxWidth: 420 }}
          >
            <button
              type="button"
              aria-label="Close VIP modal"
              onClick={() => setVipModalId(null)}
              style={{
                position: 'absolute',
                top: 12,
                right: 12,
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#cbd5e1',
                fontSize: 15,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              ✕
            </button>
            <div style={{ fontSize: 38, marginBottom: 8 }}>💎</div>
            <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8, color: '#fff' }}>
              VIP Exclusive Video #{vipModalId}
            </h3>
            <p style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.7)', lineHeight: 1.5, marginBottom: 18 }}>
              This video requires a VIP Pass. Unlock unlimited HD streams, zero daily caps, and all VIP exclusives — Trial Pass starts from just ₹59.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                onClick={() => {
                  setVipModalId(null);
                  router.push('/premium');
                }}
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'linear-gradient(135deg, #ec4899, #8b5cf6)',
                  color: '#fff',
                  border: 'none',
                  fontWeight: 800,
                  fontSize: 14.5,
                  cursor: 'pointer',
                }}
              >
                💎 Get VIP Premium →
              </button>
              {!user && (
                <button
                  type="button"
                  onClick={() => {
                    setVipModalId(null);
                    router.push('/?auth=login');
                  }}
                  style={{
                    width: '100%',
                    padding: '11px 16px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.08)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#f1f5f9',
                    fontWeight: 700,
                    fontSize: 13.5,
                    cursor: 'pointer',
                  }}
                >
                  🔐 Login to Account
                </button>
              )}
              <button
                type="button"
                onClick={() => setVipModalId(null)}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  borderRadius: 12,
                  background: 'transparent',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.65)',
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                ✕ Maybe Later (Stay Here)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Download VIP Only Modal (Free/Guest clicks Download) ── */}
      {showDownloadVipModal && (
        <div className="modal-overlay" onClick={() => setShowDownloadVipModal(false)}>
          <div className="modal-box" onClick={e => e.stopPropagation()} style={{ position: 'relative', textAlign: 'center', maxWidth: 420 }}>
            <button type="button" aria-label="Close" onClick={() => setShowDownloadVipModal(false)} style={{ position: 'absolute', top: 12, right: 12, width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: '#cbd5e1', fontSize: 15, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
            <div style={{ fontSize: 38, marginBottom: 8 }}>⬇️</div>
            <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8, color: '#fff' }}>HD Offline Downloads are VIP Only</h3>
            <p style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.7)', lineHeight: 1.5, marginBottom: 18 }}>
              Free accounts can stream directly inside FapZora. Upgrade to VIP Premium (starting at <strong>₹59</strong>) to unlock instant HD MP4 downloads, 1080p FHD, zero ads &amp; all VIP videos!
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button type="button" onClick={() => { setShowDownloadVipModal(false); router.push('/premium?reason=download'); }} style={{ width: '100%', padding: '12px 16px', borderRadius: 12, background: 'linear-gradient(135deg, #ec4899, #8b5cf6)', color: '#fff', border: 'none', fontWeight: 800, fontSize: 14.5, cursor: 'pointer' }}>
                👑 Get Premium to Download (₹59+) →
              </button>
              <button type="button" onClick={() => setShowDownloadVipModal(false)} style={{ width: '100%', padding: '10px 16px', borderRadius: 12, background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.65)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
                Keep Watching Free
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Click-Only 7-Day Streak Check-In Modal ── */}
      {streakModalOpen && user && streakInfo && (
        <div className="modal-overlay" onClick={() => setStreakModalOpen(false)}>
          <div className="modal-box" style={{ textAlign: 'center', maxWidth: 400 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 40, marginBottom: 6 }}>🔥</div>
            <h3 style={{ fontSize: 18, fontWeight: 900, margin: '0 0 6px', color: '#fbbf24' }}>7-Day Daily Streak Reward</h3>
            <p style={{ fontSize: 12.5, color: 'rgba(255,255,255,.7)', margin: '0 0 14px', lineHeight: 1.5 }}>
              Click check-in every day to grow your streak! Complete <strong>7 days</strong> for <strong style={{ color: '#f472b6' }}>1 FREE Day VIP Premium</strong>.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 16 }}>
              {[1, 2, 3, 4, 5, 6, 7].map(day => {
                const done = (streakInfo.streak || 0) >= day;
                return (
                  <div key={day} style={{ padding: '7px 2px', borderRadius: 9, background: done ? 'linear-gradient(135deg,#f59e0b,#ec4899)' : 'rgba(255,255,255,.06)', border: done ? 'none' : '1px solid rgba(255,255,255,.12)', color: '#fff', fontSize: 11, fontWeight: 800 }}>
                    <div>{day === 7 ? '👑' : done ? '✓' : '•'}</div>
                    <div style={{ fontSize: 9.5, marginTop: 2 }}>D{day}</div>
                  </div>
                );
              })}
            </div>
            {streakInfo.checkedInToday ? (
              <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(16,185,129,.14)', border: '1px solid rgba(16,185,129,.35)', color: '#6ee7b7', fontWeight: 800, fontSize: 13, marginBottom: 10 }}>
                ✅ Day {streakInfo.streak}/7 Checked In Today!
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
                      }
                    }
                  } finally { setStreakClaiming(false); }
                }}
                style={{ width: '100%', padding: 12, borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#f59e0b,#ec4899)', color: '#fff', fontWeight: 900, fontSize: 14, cursor: 'pointer', marginBottom: 10 }}
              >
                {streakClaiming ? 'Claiming…' : `🔥 Claim Day ${(streakInfo.streak || 0) + 1} Check-In`}
              </button>
            )}
            <button type="button" onClick={() => setStreakModalOpen(false)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.5)', fontSize: 12.5, cursor: 'pointer' }}>Close</button>
          </div>
        </div>
      )}
      {streakBanner && (
        <div className="modal-overlay" onClick={() => setStreakBanner('')}>
          <div className="modal-box" style={{ textAlign: 'center', maxWidth: 400 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 54, marginBottom: 8 }}>🔥</div>
            <h3 style={{ fontSize: 20, fontWeight: 900, color: '#fbbf24', margin: '0 0 8px' }}>7-Day Streak Reward!</h3>
            <p style={{ fontSize: 14, color: 'rgba(255,255,255,.85)', marginBottom: 16 }}>{streakBanner}</p>
            <button type="button" onClick={() => window.location.reload()} style={{ width: '100%', padding: 12, borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,#f59e0b,#ec4899)', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>🎬 Start VIP Watching</button>
          </div>
        </div>
      )}

      {/* ── Responsive Styling ── */}
      <style>{`
        .watch-page-wrapper {
          min-height: 100vh;
          background: #060010;
          color: #f1f5f9;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          display: flex;
          flex-direction: column;
        }

        /* ── Slide-out Left Drawer ── */
        .drawer-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.7);
          backdrop-filter: blur(4px);
          z-index: 99;
          animation: fadeIn 0.2s ease;
        }
        .drawer-sidebar {
          position: fixed;
          top: 0;
          left: 0;
          bottom: 0;
          width: 280px;
          max-width: 85vw;
          background: #0e0717;
          border-right: 1px solid rgba(255, 255, 255, 0.1);
          z-index: 100;
          display: flex;
          flex-direction: column;
          transform: translateX(-100%);
          transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
          box-shadow: 10px 0 30px rgba(0, 0, 0, 0.6);
        }
        .drawer-sidebar.drawer-open {
          transform: translateX(0);
        }
        .drawer-header {
          padding: 18px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .drawer-user-info {
          display: flex;
          align-items: center;
          gap: 12px;
          overflow: hidden;
        }
        .drawer-avatar {
          width: 38px;
          height: 38px;
          border-radius: 10px;
          background: linear-gradient(135deg, #ec4899, #8b5cf6);
          color: #fff;
          font-weight: 800;
          font-size: 14px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .drawer-user-meta {
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .drawer-user-name {
          font-size: 14px;
          font-weight: 700;
          color: #fff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .drawer-user-plan {
          font-size: 11px;
          color: #a78bfa;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .drawer-close-btn {
          background: none;
          border: none;
          color: rgba(255, 255, 255, 0.6);
          font-size: 18px;
          cursor: pointer;
          padding: 4px;
          border-radius: 6px;
        }
        .drawer-close-btn:hover {
          color: #fff;
        }
        .drawer-nav {
          flex: 1;
          overflow-y: auto;
          padding: 14px 10px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .drawer-nav-item {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 10px 14px;
          border-radius: 10px;
          color: rgba(255, 255, 255, 0.85);
          text-decoration: none;
          font-size: 13px;
          font-weight: 600;
          transition: background 0.15s, color 0.15s;
        }
        .drawer-nav-item:hover {
          background: rgba(255, 255, 255, 0.08);
          color: #fff;
        }
        .drawer-nav-icon {
          font-size: 16px;
          width: 22px;
          text-align: center;
        }
        .drawer-nav-highlight {
          background: rgba(236, 72, 153, 0.12);
          border: 1px solid rgba(236, 72, 153, 0.25);
          color: #f472b6;
        }
        .drawer-footer {
          padding: 14px 16px;
          border-top: 1px solid rgba(255, 255, 255, 0.08);
        }
        .drawer-logout-btn {
          width: 100%;
          background: rgba(239, 68, 68, 0.12);
          border: 1px solid rgba(239, 68, 68, 0.25);
          color: #f87171;
          font-weight: 700;
          font-size: 13px;
          padding: 10px;
          border-radius: 10px;
          cursor: pointer;
          transition: background 0.15s;
        }
        .drawer-logout-btn:hover {
          background: rgba(239, 68, 68, 0.22);
        }

        /* ── Top Header ── */
        .watch-header {
          position: sticky;
          top: 0;
          z-index: 50;
          background: rgba(6, 0, 16, 0.95);
          backdrop-filter: blur(12px);
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          padding: 10px 16px;
        }
        .watch-header-inner {
          max-width: 1280px;
          margin: 0 auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .watch-brand {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .hamburger-btn {
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.15);
          color: #fff;
          font-size: 18px;
          width: 36px;
          height: 36px;
          border-radius: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 0.15s;
        }
        .hamburger-btn:hover {
          background: rgba(255, 255, 255, 0.16);
        }
        .brand-logo {
          display: flex;
          align-items: center;
          gap: 6px;
          text-decoration: none;
          color: #fff;
          font-weight: 900;
          font-size: 18px;
          letter-spacing: -0.5px;
        }
        .brand-icon {
          font-size: 20px;
        }
        .back-link {
          color: rgba(255, 255, 255, 0.6);
          text-decoration: none;
          font-size: 13px;
          font-weight: 600;
          padding: 4px 10px;
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.05);
          transition: background 0.15s, color 0.15s;
        }
        .back-link:hover {
          background: rgba(255, 255, 255, 0.12);
          color: #fff;
        }

        /* ── Header Search ── */
        .watch-search-wrap {
          flex: 1;
          max-width: 480px;
          margin: 0 12px;
          position: relative;
          display: flex;
          align-items: center;
        }
        .watch-search-input {
          width: 100%;
          background: rgba(255, 255, 255, 0.07);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 20px;
          color: #fff;
          font-size: 13px;
          padding: 7px 32px 7px 34px;
          outline: none;
          transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
        }
        .watch-search-input:focus {
          background: rgba(255, 255, 255, 0.12);
          border-color: #ec4899;
          box-shadow: 0 0 12px rgba(236, 72, 153, 0.25);
        }
        .watch-search-input::placeholder {
          color: rgba(255, 255, 255, 0.4);
        }
        .watch-search-icon {
          position: absolute;
          left: 11px;
          font-size: 13px;
          pointer-events: none;
          opacity: 0.7;
        }
        .watch-search-clear {
          position: absolute;
          right: 9px;
          background: none;
          border: none;
          color: rgba(255, 255, 255, 0.6);
          font-size: 13px;
          cursor: pointer;
          padding: 2px 5px;
          border-radius: 50%;
        }
        .watch-search-clear:hover {
          color: #fff;
        }

        .watch-header-right {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .views-badge {
          font-size: 11px;
          font-weight: 700;
          color: #fbbf24;
          background: rgba(245, 158, 11, 0.12);
          border: 1px solid rgba(245, 158, 11, 0.25);
          padding: 4px 10px;
          border-radius: 20px;
          white-space: nowrap;
        }
        .vip-badge-pill {
          font-size: 12px;
          font-weight: 800;
          padding: 5px 12px;
          border-radius: 20px;
          white-space: nowrap;
        }
        .admin-pill {
          background: rgba(239, 68, 68, 0.15);
          border: 1px solid rgba(239, 68, 68, 0.35);
          color: #f87171;
        }
        .advisor-pill {
          background: rgba(59, 130, 246, 0.15);
          border: 1px solid rgba(59, 130, 246, 0.35);
          color: #60a5fa;
        }
        .premium-pill {
          background: linear-gradient(135deg, #7c3aed, #ec4899);
          color: #fff;
          box-shadow: 0 4px 12px rgba(236, 72, 153, 0.3);
        }
        .vip-btn {
          font-size: 12px;
          font-weight: 800;
          color: #fff;
          background: linear-gradient(135deg, #ec4899, #8b5cf6);
          padding: 6px 14px;
          border-radius: 20px;
          text-decoration: none;
          box-shadow: 0 4px 12px rgba(236, 72, 153, 0.3);
          white-space: nowrap;
        }

        .watch-main-content {
          flex: 1;
          max-width: 1280px;
          width: 100%;
          margin: 0 auto;
          padding: 16px 16px 60px 16px;
          box-sizing: border-box;
        }

        .player-container {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }

        .video-title-row {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .video-main-heading {
          font-size: 20px;
          font-weight: 800;
          color: #ffffff;
          margin: 0;
          line-height: 1.35;
          letter-spacing: -0.3px;
        }
        .video-badges-row {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .badge-item {
          font-size: 11px;
          font-weight: 700;
          padding: 3px 8px;
          border-radius: 6px;
        }
        .badge-quality {
          background: rgba(59, 130, 246, 0.18);
          color: #60a5fa;
          border: 1px solid rgba(59, 130, 246, 0.3);
        }
        .badge-cat {
          background: rgba(236, 72, 153, 0.15);
          color: #f472b6;
          border: 1px solid rgba(236, 72, 153, 0.28);
        }
        .badge-cdn {
          background: rgba(139, 92, 246, 0.15);
          color: #c084fc;
          border: 1px solid rgba(139, 92, 246, 0.3);
        }

        /* ── Tags Row (Image 3) ── */
        .tags-row-wrapper {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
          margin-left: 4px;
        }
        .tags-heading-label {
          font-style: italic;
          text-decoration: underline;
          color: #ffffff;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.3px;
          user-select: none;
        }
        .tags-pills-container {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .tag-badge-pill {
          background: #3b82f6;
          color: #ffffff;
          font-size: 11px;
          font-weight: 700;
          padding: 3px 8px;
          border-radius: 4px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          text-decoration: none;
          letter-spacing: 0.2px;
          box-shadow: 0 2px 6px rgba(59, 130, 246, 0.3);
          transition: background 0.15s, transform 0.1s;
          white-space: nowrap;
        }
        .tag-badge-pill:hover {
          background: #2563eb;
          transform: translateY(-1px);
        }
        .tag-badge-pill.static-view {
          cursor: default;
          transform: none;
        }
        .tag-delete-x {
          background: rgba(0, 0, 0, 0.25);
          border: none;
          color: #fff;
          font-size: 9px;
          border-radius: 50%;
          width: 14px;
          height: 14px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          padding: 0;
          line-height: 1;
          transition: background 0.1s;
        }
        .tag-delete-x:hover {
          background: rgba(239, 68, 68, 0.85);
        }
        .edit-tags-action-btn {
          background: none;
          border: none;
          color: rgba(255, 255, 255, 0.7);
          font-size: 12px;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          cursor: pointer;
          padding: 2px 6px;
          border-radius: 4px;
          transition: color 0.15s, background 0.15s;
        }
        .edit-tags-action-btn:hover {
          color: #fff;
          background: rgba(255, 255, 255, 0.1);
        }

        /* ── Player Stage Grid (Video + Desktop Side Banner) ── */
        .player-stage-grid {
          display: flex;
          flex-direction: column;
          gap: 14px;
          width: 100%;
        }
        .player-stage-grid.has-side-ad {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 300px;
          align-items: start;
          gap: 16px;
        }
        .player-side-ad-col {
          width: 300px;
          min-height: 250px;
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.07);
          border-radius: 12px;
          padding: 10px 6px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        @media (max-width: 1024px) {
          .player-stage-grid.has-side-ad {
            grid-template-columns: 1fr;
          }
          .player-side-ad-col {
            width: 100%;
            min-height: auto;
          }
        }

        /* ── Player Viewport (Cinema Mode) ── */
        .player-viewport {
          position: relative;
          width: 100%;
          background: #000;
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
        }
        .player-viewport.landscape-mode {
          aspect-ratio: 16/9;
          max-height: 70vh;
        }
        .player-viewport.portrait-mode {
          aspect-ratio: auto;
          max-height: 75vh;
          height: 65vh;
        }
        @media (max-width: 768px) {
          .player-viewport.landscape-mode {
            aspect-ratio: 16/9;
            max-height: 50vh;
          }
          .player-viewport.portrait-mode {
            max-height: 72vh;
            height: 62vh;
          }
        }

        /* ── Tag Editor Modal ── */
        .tag-modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.75);
          backdrop-filter: blur(6px);
          z-index: 100;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
        }
        .tag-modal-box {
          background: #130a21;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 16px;
          width: 100%;
          max-width: 480px;
          padding: 22px;
          box-shadow: 0 16px 50px rgba(0, 0, 0, 0.8);
          animation: fadeIn 0.2s ease;
        }
        .tag-modal-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
        }
        .tag-modal-title {
          font-size: 18px;
          font-weight: 800;
          color: #fff;
          margin: 0;
        }
        .tag-modal-close {
          background: none;
          border: none;
          color: rgba(255, 255, 255, 0.6);
          font-size: 18px;
          cursor: pointer;
          padding: 4px;
          border-radius: 6px;
        }
        .tag-modal-close:hover {
          color: #fff;
        }
        .tag-modal-sub {
          font-size: 13px;
          color: rgba(255, 255, 255, 0.65);
          line-height: 1.5;
          margin: 0 0 16px 0;
        }
        .tag-modal-err {
          background: rgba(239, 68, 68, 0.15);
          border: 1px solid rgba(239, 68, 68, 0.35);
          color: #f87171;
          padding: 8px 12px;
          border-radius: 8px;
          font-size: 12px;
          margin-bottom: 12px;
        }
        .tag-modal-form {
          display: flex;
          gap: 8px;
          margin-bottom: 16px;
        }
        .tag-modal-input {
          flex: 1;
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 10px;
          padding: 10px 14px;
          color: #fff;
          font-size: 14px;
          outline: none;
        }
        .tag-modal-input:focus {
          border-color: #3b82f6;
          box-shadow: 0 0 10px rgba(59, 130, 246, 0.3);
        }
        .tag-modal-submit-btn {
          background: #3b82f6;
          border: none;
          color: #fff;
          font-size: 13px;
          font-weight: 700;
          padding: 0 16px;
          border-radius: 10px;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.15s;
        }
        .tag-modal-submit-btn:hover:not(:disabled) {
          background: #2563eb;
        }
        .tag-modal-submit-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .tag-suggestions-wrap {
          margin-bottom: 18px;
        }
        .tag-sugg-title {
          font-size: 11px;
          font-weight: 700;
          color: rgba(255, 255, 255, 0.45);
          text-transform: uppercase;
          letter-spacing: 0.5px;
          display: block;
          margin-bottom: 6px;
        }
        .tag-sugg-pills {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
        }
        .tag-sugg-chip {
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.12);
          color: rgba(255, 255, 255, 0.85);
          font-size: 12px;
          font-weight: 600;
          padding: 4px 10px;
          border-radius: 6px;
          cursor: pointer;
          transition: background 0.15s, border-color 0.15s;
        }
        .tag-sugg-chip:hover:not(:disabled) {
          background: rgba(59, 130, 246, 0.2);
          border-color: #3b82f6;
          color: #fff;
        }
        .tag-modal-current {
          border-top: 1px solid rgba(255, 255, 255, 0.08);
          padding-top: 14px;
        }
        .tag-current-heading {
          font-size: 12px;
          font-weight: 700;
          color: rgba(255, 255, 255, 0.6);
          margin-bottom: 10px;
        }
        .tag-current-list {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        .tag-current-item {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: rgba(255, 255, 255, 0.05);
          padding: 4px 8px;
          border-radius: 6px;
        }
        .tag-current-del-btn {
          background: rgba(239, 68, 68, 0.15);
          border: 1px solid rgba(239, 68, 68, 0.3);
          color: #f87171;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 4px;
          cursor: pointer;
        }
        .tag-current-del-btn:hover {
          background: rgba(239, 68, 68, 0.35);
          color: #fff;
        }

        .toast-notification {
          background: linear-gradient(90deg, #ec4899, #8b5cf6);
          color: #fff;
          font-size: 13px;
          font-weight: 700;
          padding: 8px 16px;
          border-radius: 10px;
          text-align: center;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
          animation: fadeIn 0.2s ease;
        }

        /* ── Eporner/YouTube Action Bar ── */
        .video-action-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 12px;
          padding: 10px 14px;
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 12px;
        }
        .action-bar-left {
          display: flex;
          align-items: center;
          gap: 14px;
          flex-wrap: wrap;
        }
        .views-counter {
          font-size: 13px;
          font-weight: 600;
          color: rgba(255, 255, 255, 0.7);
        }
        .views-counter strong {
          color: #fff;
          font-weight: 800;
        }
        .like-dislike-group {
          display: flex;
          align-items: center;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 20px;
          padding: 2px;
        }
        .vote-btn {
          border: none !important;
          background: transparent !important;
          border-radius: 18px !important;
          padding: 5px 12px !important;
        }
        .active-like {
          color: #4ade80 !important;
          background: rgba(74, 222, 128, 0.15) !important;
        }
        .active-dislike {
          color: #f87171 !important;
          background: rgba(248, 113, 113, 0.15) !important;
        }
        .admin-vote-badge {
          background: rgba(255, 255, 255, 0.15);
          padding: 1px 6px;
          border-radius: 10px;
          font-size: 10px;
          margin-left: 4px;
          color: #fff;
        }

        .action-bar-right {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .action-btn {
          display: flex;
          align-items: center;
          gap: 6px;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.1);
          color: rgba(255, 255, 255, 0.85);
          padding: 6px 12px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.15s, transform 0.1s, color 0.15s;
          white-space: nowrap;
        }
        .action-btn:hover {
          background: rgba(255, 255, 255, 0.12);
          color: #fff;
          transform: translateY(-1px);
        }
        .active-save {
          background: rgba(245, 158, 11, 0.18) !important;
          border-color: #f59e0b !important;
          color: #f59e0b !important;
        }
        .download-highlight {
          background: linear-gradient(135deg, rgba(124, 58, 237, 0.25), rgba(236, 72, 153, 0.25));
          border-color: rgba(236, 72, 153, 0.4);
          color: #fff;
        }
        .crown-mini {
          font-size: 11px;
          margin-left: 2px;
        }

        /* ── Related Videos Grid ── */
        .related-videos-section {
          display: flex;
          flex-direction: column;
          gap: 14px;
          margin-top: 10px;
        }
        .related-heading {
          font-size: 16px;
          font-weight: 800;
          color: #fff;
          margin: 0;
        }
        .related-title-accent {
          color: #ec4899;
        }
        .related-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
          gap: 14px;
        }
        .related-card {
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid rgba(255, 255, 255, 0.07);
          border-radius: 12px;
          overflow: hidden;
          cursor: pointer;
          transition: transform 0.15s, border-color 0.15s, box-shadow 0.15s;
          display: flex;
          flex-direction: column;
        }
        .related-card:hover {
          transform: translateY(-3px);
          border-color: rgba(236, 72, 153, 0.4);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
        }
        .related-thumb-wrap {
          position: relative;
          width: 100%;
          aspect-ratio: 16/9;
          background: #110822;
          overflow: hidden;
        }
        .related-thumb-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .related-badge-dur {
          position: absolute;
          bottom: 6px;
          right: 6px;
          background: rgba(0, 0, 0, 0.75);
          color: #fff;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 4px;
        }
        .related-card-info {
          padding: 10px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .related-card-title {
          font-size: 13px;
          font-weight: 700;
          color: #fff;
          margin: 0;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          line-height: 1.35;
        }
        .related-card-meta {
          font-size: 11px;
          color: rgba(255, 255, 255, 0.45);
          font-weight: 500;
        }
        .show-more-wrap {
          display: flex;
          justify-content: center;
          margin-top: 10px;
        }
        .btn-show-more {
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.15);
          color: #fff;
          font-weight: 700;
          font-size: 13px;
          padding: 10px 24px;
          border-radius: 10px;
          cursor: pointer;
          transition: background 0.15s, transform 0.15s;
        }
        .btn-show-more:hover {
          background: rgba(236, 72, 153, 0.25);
          border-color: #ec4899;
          transform: translateY(-1px);
        }

        /* ── Comments Section (At the Bottom) ── */
        .comments-section {
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.07);
          border-radius: 14px;
          padding: 20px;
          display: flex;
          flex-direction: column;
          gap: 16px;
          margin-top: 16px;
        }
        .comments-head {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .comments-heading {
          font-size: 18px;
          font-weight: 800;
          color: #fff;
          margin: 0;
        }
        .comments-sub {
          font-size: 12px;
          color: rgba(255, 255, 255, 0.5);
          margin: 0;
        }
        .comment-input-box {
          display: flex;
          flex-direction: column;
          gap: 8px;
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 12px;
          padding: 12px;
        }
        .comment-label {
          font-size: 12px;
          font-weight: 700;
          color: rgba(255, 255, 255, 0.8);
        }
        .comment-textarea {
          width: 100%;
          background: rgba(0, 0, 0, 0.35);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 8px;
          color: #fff;
          padding: 10px 12px;
          font-size: 13px;
          font-family: inherit;
          resize: vertical;
          box-sizing: border-box;
          outline: none;
        }
        .comment-textarea:focus {
          border-color: #ec4899;
        }
        .comment-form-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .char-count {
          font-size: 11px;
          color: rgba(255, 255, 255, 0.4);
        }
        .btn-add-comment {
          background: linear-gradient(135deg, #ec4899, #8b5cf6);
          border: none;
          color: #fff;
          font-weight: 700;
          font-size: 12px;
          padding: 7px 18px;
          border-radius: 8px;
          cursor: pointer;
          transition: opacity 0.15s;
        }
        .btn-add-comment:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .comments-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .no-comments {
          font-size: 13px;
          color: rgba(255, 255, 255, 0.4);
          text-align: center;
          padding: 16px 0;
        }
        .comment-card {
          display: flex;
          gap: 12px;
          padding: 10px 12px;
          background: rgba(255, 255, 255, 0.02);
          border-radius: 10px;
        }
        .comment-avatar {
          width: 34px;
          height: 34px;
          border-radius: 8px;
          background: linear-gradient(135deg, #7c3aed, #4f46e5);
          color: #fff;
          font-weight: 800;
          font-size: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .comment-body {
          flex: 1;
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .comment-meta {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .comment-author {
          font-size: 12px;
          font-weight: 700;
          color: #a78bfa;
        }
        .comment-dot {
          color: rgba(255, 255, 255, 0.3);
          font-size: 10px;
        }
        .comment-time {
          font-size: 11px;
          color: rgba(255, 255, 255, 0.4);
        }
        .comment-text {
          font-size: 13px;
          color: rgba(255, 255, 255, 0.9);
          line-height: 1.45;
          word-break: break-word;
        }

        /* ── Modal Overlay ── */
        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.75);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          z-index: 100;
        }
        .modal-box {
          background: #110722;
          border: 1px solid rgba(255, 255, 255, 0.15);
          border-radius: 16px;
          padding: 24px;
          max-width: 420px;
          width: 100%;
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.8);
        }

        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        /* ── Mobile & Tablet Responsiveness ── */
        @media (max-width: 768px) {
          .watch-search-wrap {
            max-width: 180px;
            margin: 0 4px;
          }
          .watch-search-input {
            font-size: 11px;
            padding: 5px 22px 5px 26px;
          }
          .watch-search-icon {
            left: 7px;
            font-size: 11px;
          }
          .watch-main-content {
            padding: 10px 10px 50px 10px;
          }
          .video-main-heading {
            font-size: 17px;
          }
          .video-action-bar {
            flex-direction: column;
            align-items: stretch;
            padding: 8px 10px;
            gap: 8px;
          }
          .action-bar-left {
            display: flex;
            align-items: center;
            justify-content: space-between;
            width: 100%;
          }
          .action-bar-right {
            display: flex;
            align-items: center;
            justify-content: flex-start;
            gap: 8px;
            width: 100%;
            overflow-x: auto;
            flex-wrap: nowrap;
            padding: 2px 0 4px;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
          }
          .action-bar-right::-webkit-scrollbar {
            display: none;
          }
          .action-btn {
            padding: 6px 12px;
            font-size: 11px;
            flex-shrink: 0;
            white-space: nowrap;
          }
          .related-grid.mobile-single {
            grid-template-columns: 1fr;
            gap: 12px;
          }
          .related-grid.mobile-cols2 {
            grid-template-columns: repeat(2, 1fr);
            gap: 10px;
          }
          .watch-theme-btn, .watch-user-name {
            display: none !important;
          }
          .action-btn {
            padding: 5px 9px;
            font-size: 11px;
          }
        }
        @keyframes fzPreviewLoad {
          0% { transform: translateX(-25%); opacity: .75; }
          100% { transform: translateX(35%); opacity: 1; }
        }
        @media (max-width: 480px) {
          .back-link {
            display: none;
          }
          .brand-title {
            display: none;
          }
          .watch-search-wrap {
            max-width: 140px;
          }
        }
      `}</style>
    </div>
  );
}

function formatDurShort(sec) {
  const s = Math.round(Number(sec) || 0);
  if (!s || s < 1) return '';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function RelatedVideoCard({ relId, title, thumbSrc, user, isPremiumVideo, hasSprite = false, isHdSprite = false, durationSec = 0, onDurationLearned, disablePreview = false, onOpen, activePreviewId, setActivePreviewId }) {
  const isHovered = !disablePreview && activePreviewId === relId;
  const [isPlayingFrame, setIsPlayingFrame] = useState(false);
  const [previewPct, setPreviewPct] = useState(0);
  const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0));
  const hoverTimer = useRef(null);
  const touchStartTimeRef = useRef(0);
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const touchMovedRef = useRef(false);
  const canvasRef = useRef(null);
  const animRef = useRef(null);
  const videoObjRef = useRef(null);
  const touchVideoRef = useRef(null);

  useEffect(() => {
    if (isHovered && isTouchDevice && touchVideoRef.current) {
      const vidEl = touchVideoRef.current;
      vidEl.muted = true;
      vidEl.play().catch(() => {});
    }
  }, [isHovered, isTouchDevice]);

  const handleMouseEnter = () => {
    if (isTouchDevice) return;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      if (setActivePreviewId) setActivePreviewId(relId);
    }, 20);
  };

  const handleMouseLeave = () => {
    if (isTouchDevice) return;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    if (setActivePreviewId && activePreviewId === relId) {
      setActivePreviewId(null);
    }
  };

  const handleTouchStart = (e) => {
    const t = e.touches?.[0];
    touchStartTimeRef.current = Date.now();
    touchStartPosRef.current = { x: t?.clientX || 0, y: t?.clientY || 0 };
    touchMovedRef.current = false;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // Activate ONLY this card as the single global preview on finger touch/flick
    if (setActivePreviewId) setActivePreviewId(relId);
  };

  const handleTouchMove = (e) => {
    const t = e.touches?.[0];
    if (!t) return;
    const dx = Math.abs(t.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(t.clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      // Mark moved so scrolling doesn't trigger navigation, while KEEPING the preview playing!
      touchMovedRef.current = true;
    }
  };

  const handleTouchEnd = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // Keep preview running until user flicks/taps another video
  };

  const handleCardClick = (e) => {
    const holdDuration = Date.now() - touchStartTimeRef.current;
    if (touchMovedRef.current || (touchStartTimeRef.current > 0 && holdDuration > 350)) {
      touchStartTimeRef.current = 0;
      touchMovedRef.current = false;
      return;
    }
    touchStartTimeRef.current = 0;
    if (setActivePreviewId) setActivePreviewId(null);
    if (onOpen) onOpen(relId);
  };

  useEffect(() => {
    return () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    };
  }, []);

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

    const v = document.createElement('video');
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.setAttribute('muted', '');
    v.crossOrigin = 'anonymous';
    v.loop = true;
    v.preload = 'auto';
    v.src = `/api/hwasi/preview/${relId}`;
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
        onDurationLearned?.(relId, Math.round(v.duration));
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
  }, [isHovered, hasSprite, relId]);

  return (
    <div
      className="related-card"
      onClick={handleCardClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      <div className="related-thumb-wrap" style={{ position: 'relative', overflow: 'hidden' }}>
        <img
          src={thumbSrc(relId)}
          alt=""
          className="related-thumb-img"
          loading="lazy"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
        {/* Colorful top preview loading & completion progress bar */}
        {isHovered && !disablePreview && (
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '3.5px', background: 'rgba(255,255,255,0.16)', zIndex: 12, overflow: 'hidden', pointerEvents: 'none' }}>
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

        {/* Preview button for quick 1-tap mobile/desktop preview */}
        {!disablePreview && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (setActivePreviewId) {
                setActivePreviewId(prev => (prev === relId ? null : relId));
              }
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

        {isHovered && !disablePreview && hasSprite ? (
          <SpritePreviewOverlay
            id={relId}
            hd={isHdSprite}
            onReady={() => setIsPlayingFrame(true)}
            onProgress={setPreviewPct}
          />
        ) : isHovered && !disablePreview && isTouchDevice ? (
          <video
            ref={touchVideoRef}
            src={`/api/hwasi/preview/${relId}`}
            autoPlay
            muted
            loop
            playsInline
            webkit-playsinline="true"
            preload="auto"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (d > 1 && isFinite(d)) onDurationLearned?.(relId, Math.round(d));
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
              zIndex: 3,
              pointerEvents: 'none',
              borderRadius: 8,
            }}
          />
        ) : isHovered ? (
          <canvas
            ref={canvasRef}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              zIndex: 3,
              pointerEvents: 'none',
              borderRadius: 8,
              opacity: isPlayingFrame ? 1 : 0,
              transition: 'opacity .2s ease-in',
            }}
          />
        ) : null}
        <span className="related-badge-dur" style={{ zIndex: 4 }}>{durationSec ? formatDurShort(durationSec) : '720p'}</span>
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
              padding: '2px 7px',
              borderRadius: 6,
              letterSpacing: '0.5px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.6)',
              textTransform: 'uppercase',
              pointerEvents: 'none',
            }}
          >
            💎 VIP Only
          </div>
        )}
      </div>
      <div className="related-card-info">
        <h3 className="related-card-title">{title}</h3>
        <div className="related-card-meta">
          {isPremiumVideo ? (
            <span style={{ color: '#f472b6', fontWeight: 800 }}>FapZora · 💎 VIP Premium Only</span>
          ) : (user?.role === 'admin' || user?.role === 'advisor')
            ? `FapZora · #${relId}`
            : 'FapZora · Exclusive HD'}
        </div>
      </div>
    </div>
  );
}
