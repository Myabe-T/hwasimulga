'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { ExoClickZone } from './ExoClickAds';
import { fetchVastAd } from '@/lib/vastClient';

function formatTime(seconds) {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  const remSec = s % 60;
  if (m < 60) {
    return `${m}:${remSec < 10 ? '0' : ''}${remSec}`;
  }
  const h = Math.floor(m / 60);
  const remMin = m % 60;
  return `${h}:${remMin < 10 ? '0' : ''}${remMin}:${remSec < 10 ? '0' : ''}${remSec}`;
}

export default function CustomVideoPlayer({
  src,
  loading = false,
  videoId,
  title,
  isPremium = false,
  vastUrl = '',
  pauseVastUrl = '',
  pauseBannerZoneSpec = '',
  exoClassPrefix = 'eas6a97888e',
  vastFallbackUrl = '',
  onPlayerInteract,
  isBookmarked = false,
  onBookmark,
  onDownload,
  onPrev,
  onNext,
  onAspectChange,
  onDurationDetected,
  autoPlay = true,
}) {
  const videoRef = useRef(null);
  const playerRef = useRef(null);
  const timelineRef = useRef(null);
  const hideControlsTimer = useRef(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hoverTime, setHoverTime] = useState(null);
  const [hoverPos, setHoverPos] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [showVolSlider, setShowVolSlider] = useState(false);
  const [showPlaySplash, setShowPlaySplash] = useState(false);

  // YouTube-style double-tap seeking state
  const lastTapRef = useRef({ time: 0, x: 0, y: 0, side: null });
  const singleTapTimerRef = useRef(null);
  const rippleTimerRef = useRef(null);
  const [seekRipple, setSeekRipple] = useState(null); // { side: 'left' | 'right', seconds: 10, key: 123 }

  // Quality & VIP conversion nudge states
  const [nativeQuality, setNativeQuality] = useState(1080);
  const [selectedQuality, setSelectedQuality] = useState('auto');
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [qualityToast, setQualityToast] = useState('');
  const [vipQualityPrompt, setVipQualityPrompt] = useState(false);
  const [showPreRollNudge, setShowPreRollNudge] = useState(false);

  // VAST Pre-Roll Ad states (for non-VIP viewers: 11s skip VAST video / 5s Banner gate while main video buffers underneath!)
  const [adState, setAdState] = useState('done'); // 'loading' | 'playing' | 'banner_wait' | 'done'
  const [adMedia, setAdMedia] = useState(null);
  const [adSkipLeft, setAdSkipLeft] = useState(11);
  const [adMuted, setAdMuted] = useState(true);
  const vastFiredRef = useRef(new Set());
  const adStateRef = useRef('done');
  useEffect(() => { adStateRef.current = adState; }, [adState]);

  const fireVastEvent = useCallback((evName) => {
    if (!evName || vastFiredRef.current.has(evName)) return;
    vastFiredRef.current.add(evName);
    const urls = adMedia?.trackingEvents?.[evName] || [];
    urls.forEach((u) => fetch(u, { mode: 'no-cors' }).catch(() => {}));
  }, [adMedia]);

  // In-Video Pause Banner Ad state (triggered on pause for non-VIP viewers)
  const [pauseAdOpen, setPauseAdOpen] = useState(false);
  const [pauseAdBanner, setPauseAdBanner] = useState(null);
  const [pauseAdUseFallback, setPauseAdUseFallback] = useState(false);
  const hasPlayedMainRef = useRef(false);
  const pauseAdFetchedRef = useRef(false);

  const loadPauseAd = useCallback(() => {
    if (isPremium || adState !== 'done') return;
    if (!pauseVastUrl && !pauseBannerZoneSpec) return;
    setPauseAdOpen(true);
    if (pauseAdFetchedRef.current) return;
    pauseAdFetchedRef.current = true;
    if (pauseVastUrl) {
      fetchVastAd(pauseVastUrl)
        .then((d) => {
          if (d?.ok && d?.kind === 'banner') {
            setPauseAdBanner(d);
            setPauseAdUseFallback(false);
            (d.impressions || (d.impression ? [d.impression] : [])).forEach((u) => fetch(u, { mode: 'no-cors' }).catch(() => {}));
          } else if (pauseBannerZoneSpec) {
            setPauseAdUseFallback(true);
          } else {
            setPauseAdOpen(false);
          }
        })
        .catch(() => {
          if (pauseBannerZoneSpec) setPauseAdUseFallback(true);
          else setPauseAdOpen(false);
        });
    } else if (pauseBannerZoneSpec) {
      setPauseAdUseFallback(true);
    }
  }, [isPremium, adState, pauseVastUrl, pauseBannerZoneSpec]);

  const finishAd = useCallback(() => {
    setAdState('done');
    setAdMedia(null);
    if (videoRef.current && autoPlay) {
      videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  }, [autoPlay]);

  // Controls auto-hide
  const triggerShowControls = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    if (isPlaying) {
      hideControlsTimer.current = setTimeout(() => {
        setShowControls(false);
        setShowQualityMenu(false);
      }, 2800);
    }
  }, [isPlaying]);

  // Play / Pause toggle
  const togglePlay = useCallback(() => {
    if (!videoRef.current) return;
    if (videoRef.current.paused || videoRef.current.ended) {
      videoRef.current.play().catch(() => {});
      setIsPlaying(true);
      setShowPlaySplash(true);
      setTimeout(() => setShowPlaySplash(false), 500);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
      setShowPlaySplash(true);
      setTimeout(() => setShowPlaySplash(false), 500);
    }
  }, []);

  const seekRelative = useCallback((sec) => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = Math.max(0, Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + sec));
    triggerShowControls();
  }, [triggerShowControls]);

  // Fetch VAST Pre-Roll Video Ad when non-VIP user opens video (with 5s Banner Ad gate fallback if VAST has no-fill)
  useEffect(() => {
    if (!src || isPremium || (!vastUrl && !vastFallbackUrl && !pauseBannerZoneSpec)) {
      setAdState('done');
      setAdMedia(null);
      return;
    }
    let cancelled = false;
    vastFiredRef.current = new Set();
    setAdState('loading');
    setAdMedia(null);
    setAdSkipLeft(11);

    const tryVast = async (tagUrl) => {
      const d = await fetchVastAd(tagUrl);
      if (d?.ok && d?.mediaUrl) return d;
      return null;
    };

    (async () => {
      try {
        let filled = vastUrl ? await tryVast(vastUrl) : null;
        if (!filled && !cancelled && vastFallbackUrl) {
          filled = await tryVast(vastFallbackUrl);
        }
        if (cancelled) return;
        if (filled) {
          setAdMedia(filled);
          setAdSkipLeft(Math.max(5, Math.min(11, Number(filled.skipSeconds) || 11)));
          setAdState('playing');
          (filled.impressions || (filled.impression ? [filled.impression] : [])).forEach((u) => {
            fetch(u, { mode: 'no-cors' }).catch(() => {});
          });
        } else if (pauseBannerZoneSpec) {
          // Guaranteed 5-second Sponsored Ad Gate while main video buffers cleanly behind it
          setAdSkipLeft(5);
          setAdState('banner_wait');
        } else {
          setAdState('done');
        }
      } catch {
        if (!cancelled) {
          if (pauseBannerZoneSpec) {
            setAdSkipLeft(5);
            setAdState('banner_wait');
          } else {
            setAdState('done');
          }
        }
      }
    })();

    return () => { cancelled = true; };
  }, [src, isPremium, vastUrl, vastFallbackUrl, pauseBannerZoneSpec]);

  // Countdown timer for Pre-Roll Video & 5s Banner Gate (NEVER auto-skip: waits for user click on Skip Ad!)
  useEffect(() => {
    if (adState !== 'playing' && adState !== 'banner_wait') return;
    if (adSkipLeft <= 0) return;
    const t = setTimeout(() => setAdSkipLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [adState, adSkipLeft]);

  // Auto-play main video only after Pre-Roll finishes (or immediately if no ad)
  useEffect(() => {
    if (!videoRef.current || !src) return;
    if (adState !== 'done') {
      try { videoRef.current.pause(); } catch {}
      return;
    }
    setVipQualityPrompt(false);
    if (!isPremium) {
      setShowPreRollNudge(true);
      const t = setTimeout(() => setShowPreRollNudge(false), 6000);
      if (autoPlay) {
        videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
      }
      return () => clearTimeout(t);
    } else {
      setShowPreRollNudge(false);
      if (autoPlay) {
        videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
      }
    }
  }, [src, autoPlay, isPremium, adState]);

  // Keyboard controls
  useEffect(() => {
    const handleKey = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekRelative(-10);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekRelative(10);
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePlay, seekRelative]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  // Active defense against IDM (Internet Download Manager) floating panels
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const purgeIdm = () => {
      try {
        const idmNodes = document.querySelectorAll('div[id*="idm" i], div[class*="idm" i], embed[type*="idm" i], [class*="download-panel" i], [id*="download-panel" i]');
        idmNodes.forEach(n => n.remove());

        // Also remove any injected element containing "Download this video" or "Download video from this page"
        const candidates = document.querySelectorAll('div, a, button, span');
        for (let i = 0; i < candidates.length; i++) {
          const el = candidates[i];
          if (el.closest?.('.custom-player-container') && !el.className?.includes('idm')) continue;
          const txt = (el.textContent || '').trim().toLowerCase();
          if (
            txt.includes('download this video with idm') ||
            txt === 'download this video' ||
            txt.includes('download video from this page') ||
            txt.includes('download with idm') ||
            txt.includes('download best') ||
            txt.includes('hide the download button in full screen') ||
            txt.includes('never on fapzora.com') ||
            (txt.includes('download all') && txt.includes('mp4 file'))
          ) {
            el.remove();
          }
        }
        // Purge Mister Download Manager / extension hosts outside player container
        const bodyKids = document.body?.children || [];
        for (let i = 0; i < bodyKids.length; i++) {
          const k = bodyKids[i];
          if (k.shadowRoot) {
            const stxt = (k.shadowRoot.textContent || '').toLowerCase();
            if (stxt.includes('download video') || stxt.includes('1280p') || stxt.includes('download best')) {
              k.remove();
            }
          }
        }
      } catch (_) {}
    };

    purgeIdm();
    const interval = setInterval(purgeIdm, 250);

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1) {
            const el = node;
            const text = (el.textContent || '').toLowerCase();
            const id = (el.id || '').toLowerCase();
            const cls = (el.className || '').toLowerCase();
            if (
              id.includes('idm') ||
              cls.includes('idm') ||
              text.includes('download this video') ||
              text.includes('download video from this page') ||
              text.includes('download with idm') ||
              (text.includes('download all') && text.includes('mp4 file'))
            ) {
              try { el.remove(); } catch (_) {}
            }
          }
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      clearInterval(interval);
      observer.disconnect();
    };
  }, []);

  const toggleMute = () => {
    if (!videoRef.current) return;
    const nextMuted = !isMuted;
    videoRef.current.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleVolumeChange = (newVol) => {
    if (!videoRef.current) return;
    const v = Math.max(0, Math.min(1, newVol));
    videoRef.current.volume = v;
    setVolume(v);
    if (v === 0) {
      videoRef.current.muted = true;
      setIsMuted(true);
    } else if (isMuted) {
      videoRef.current.muted = false;
      setIsMuted(false);
    }
  };

  const cycleSpeed = () => {
    if (!videoRef.current) return;
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    const currIdx = speeds.indexOf(playbackRate);
    const nextSpeed = speeds[(currIdx + 1) % speeds.length];
    videoRef.current.playbackRate = nextSpeed;
    setPlaybackRate(nextSpeed);
    triggerShowControls();
  };

  const toggleFullscreen = () => {
    if (!playerRef.current) return;
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      if (playerRef.current.requestFullscreen) {
        playerRef.current.requestFullscreen().catch(() => {});
      } else if (playerRef.current.webkitRequestFullscreen) {
        playerRef.current.webkitRequestFullscreen();
      } else if (videoRef.current && videoRef.current.webkitEnterFullscreen) {
        videoRef.current.webkitEnterFullscreen();
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    }
  };

  // Desktop & Mobile Gesture Layer:
  // - Center (28%..72%) single click/tap -> toggle Play/Pause + show controls (after 250ms debounce)
  // - Left/Right edges (<28% or >72%) single tap -> toggle controls visibility
  // - Double click/tap -> Left: -10s, Right: +10s, Center: Fullscreen
  const handleGestureAreaClick = (e) => {
    const rect = playerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const clickX = e.clientX - rect.left;
    const width = rect.width;

    const isLeft = clickX < width * 0.28;
    const isRight = clickX > width * 0.72;
    const isCenter = !isLeft && !isRight;

    const now = Date.now();
    const timeDiff = now - lastTapRef.current.time;
    const distDiff = Math.hypot(e.clientX - lastTapRef.current.x, e.clientY - lastTapRef.current.y);

    // Double tap / double click detected (within 300ms and 80px radius)
    if (timeDiff < 300 && distDiff < 80) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }

      if (isLeft) {
        seekRelative(-10);
        setSeekRipple((prev) => ({
          side: 'left',
          seconds: prev && prev.side === 'left' ? prev.seconds + 10 : 10,
          key: now,
        }));
        if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
        rippleTimerRef.current = setTimeout(() => setSeekRipple(null), 650);
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY, side: 'left' };
        return;
      } else if (isRight) {
        seekRelative(10);
        setSeekRipple((prev) => ({
          side: 'right',
          seconds: prev && prev.side === 'right' ? prev.seconds + 10 : 10,
          key: now,
        }));
        if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
        rippleTimerRef.current = setTimeout(() => setSeekRipple(null), 650);
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY, side: 'right' };
        return;
      } else {
        toggleFullscreen();
        lastTapRef.current = { time: 0, x: 0, y: 0, side: null };
        return;
      }
    }

    // First tap/click: wait briefly for potential double-tap/click, else run single click action
    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY, side: isLeft ? 'left' : isRight ? 'right' : 'center' };

    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    singleTapTimerRef.current = setTimeout(() => {
      if (isCenter) {
        togglePlay();
        triggerShowControls();
      } else {
        setShowControls((prev) => {
          const next = !prev;
          if (next) triggerShowControls();
          return next;
        });
      }
      singleTapTimerRef.current = null;
    }, 250);
  };

  // Timeline seeking calculation
  const getTimelinePercent = (e) => {
    if (!timelineRef.current) return 0;
    const rect = timelineRef.current.getBoundingClientRect();
    const clientX = e.clientX ?? (e.touches && e.touches[0]?.clientX) ?? 0;
    const offsetX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return rect.width > 0 ? offsetX / rect.width : 0;
  };

  const handleTimelineMouseDown = (e) => {
    if (!videoRef.current || !duration) return;
    setIsDragging(true);
    const pct = getTimelinePercent(e);
    const target = pct * duration;
    videoRef.current.currentTime = target;
    setCurrentTime(target);

    const onMouseMove = (moveEvt) => {
      const p = getTimelinePercent(moveEvt);
      const t = p * duration;
      if (videoRef.current) videoRef.current.currentTime = t;
      setCurrentTime(t);
    };

    const onMouseUp = () => {
      setIsDragging(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchmove', onMouseMove);
      window.removeEventListener('touchend', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('touchmove', onMouseMove);
    window.addEventListener('touchend', onMouseUp);
  };

  const handleTimelineHover = (e) => {
    if (!timelineRef.current || !duration) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const pct = rect.width > 0 ? offsetX / rect.width : 0;
    setHoverPos(offsetX);
    setHoverTime(pct * duration);
  };

  // Time & Buffer updates
  const handleTimeUpdate = () => {
    if (!videoRef.current || isDragging) return;
    setCurrentTime(videoRef.current.currentTime);
  };

  const handleProgress = () => {
    if (!videoRef.current || !videoRef.current.duration) return;
    const buf = videoRef.current.buffered;
    if (buf.length > 0) {
      setBuffered((buf.end(buf.length - 1) / videoRef.current.duration) * 100);
    }
  };

  // Calculate quality options ladder: user can only see steps <= video resolution
  const allQualitySteps = [
    { label: '1080p FHD', res: 1080, badge: '1080p' },
    { label: '720p HD',   res: 720,  badge: '720p' },
    { label: '480p SD',   res: 480,  badge: '480p' },
    { label: '360p Low',  res: 360,  badge: '360p' },
  ];

  const maxRes = Math.max(nativeQuality, 480);
  const freeMaxRes = Math.min(maxRes, 480);
  const availableQualities = allQualitySteps.filter(q => q.res <= maxRes);

  const handleSelectQuality = (res) => {
    if (!isPremium && typeof res === 'number' && res >= 720) {
      setShowQualityMenu(false);
      setVipQualityPrompt(true);
      return;
    }
    setSelectedQuality(res);
    setShowQualityMenu(false);
    const label = res === 'auto'
      ? (isPremium ? `Auto (${maxRes}p FHD)` : `Auto (${freeMaxRes}p Free)`)
      : `${res}p`;
    setQualityToast(`Quality set to ${label}`);
    setTimeout(() => setQualityToast(''), 2200);
  };

  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div
      ref={playerRef}
      onClick={() => onPlayerInteract?.()}
      onMouseMove={triggerShowControls}
      onTouchStart={triggerShowControls}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        maxHeight: isFullscreen ? '100vh' : (isPortrait ? '75vh' : '70vh'),
        background: '#000',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
        touchAction: 'manipulation',
        outline: 'none',
      }}
    >
      {/* ── VAST Pre-Roll Loading / Banner Ad 5s Gate (Buffers main video silently in background!) ── */}
      {(adState === 'loading' || (adState === 'banner_wait' && pauseBannerZoneSpec)) && !isPremium && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 70,
            background: '#060010',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '14px',
            gap: '10px',
          }}
        >
          {adState === 'loading' ? (
            <div style={{ textAlign: 'center', color: '#e2e8f0' }}>
              <div style={{ width: 34, height: 34, border: '3px solid rgba(250,204,21,0.25)', borderTop: '3px solid #facc15', borderRadius: '50%', animation: 'spin .75s linear infinite', margin: '0 auto 10px' }} />
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#fde047' }}>Loading Sponsor Ad &amp; Buffering HD Video…</div>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ background: '#facc15', color: '#000', fontSize: 10.5, fontWeight: 900, padding: '2px 8px', borderRadius: 5 }}>SPONSORED AD</span>
                <a href="/premium" style={{ fontSize: 11.5, fontWeight: 800, color: '#f472b6', textDecoration: 'none' }}>
                  💎 Skip ads forever — ₹59 Trial →
                </a>
              </div>
              <div style={{ maxWidth: '340px', width: '100%', display: 'flex', justifyContent: 'center' }}>
                <ExoClickZone zoneSpec={pauseBannerZoneSpec} defaultSuffix="2" classPrefix={exoClassPrefix} />
              </div>
              <button
                type="button"
                disabled={adSkipLeft > 0}
                onClick={() => { if (adSkipLeft === 0) finishAd(); }}
                style={{
                  background: adSkipLeft > 0 ? 'rgba(255,255,255,0.1)' : 'linear-gradient(135deg,#facc15,#eab308)',
                  color: adSkipLeft > 0 ? '#e2e8f0' : '#000',
                  border: adSkipLeft > 0 ? '1px solid rgba(255,255,255,0.25)' : 'none',
                  padding: '8px 18px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 900,
                  cursor: adSkipLeft > 0 ? 'default' : 'pointer',
                }}
              >
                {adSkipLeft > 0 ? `Skip Ad in ${adSkipLeft}s` : 'Skip Ad ▶▶'}
              </button>
            </>
          )}
        </div>
      )}

      {/* ── Real HTML5 VAST Pre-Roll Video Ad Overlay (non-VIP only) ── */}
      {adState === 'playing' && adMedia?.mediaUrl && !isPremium && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 70,
            background: '#000',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <video
            src={adMedia.mediaUrl}
            autoPlay
            muted={adMuted}
            playsInline
            webkit-playsinline="true"
            onCanPlay={(e) => { try { e.currentTarget.play().catch(() => {}); } catch {} }}
            onPlay={() => fireVastEvent('start')}
            onTimeUpdate={(e) => {
              const vid = e.currentTarget;
              if (!vid.duration || vid.duration <= 0) return;
              const ratio = vid.currentTime / vid.duration;
              if (ratio >= 0.25) fireVastEvent('firstQuartile');
              if (ratio >= 0.50) fireVastEvent('midpoint');
              if (ratio >= 0.75) fireVastEvent('thirdQuartile');
            }}
            onEnded={() => {
              fireVastEvent('complete');
              finishAd();
            }}
            onError={() => {
              if (pauseBannerZoneSpec) {
                setAdMedia(null);
                setAdSkipLeft(5);
                setAdState('banner_wait');
              } else {
                finishAd();
              }
            }}
            onClick={() => {
              if (adMedia.clickThrough) {
                window.open(adMedia.clickThrough, '_blank', 'noopener,noreferrer');
              }
            }}
            style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: adMedia.clickThrough ? 'pointer' : 'default' }}
          />
          {/* Top-left Ad badge + VIP Skip Nudge */}
          <div style={{
            position: 'absolute', top: 10, left: 10, right: 10, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', zIndex: 75, justifyContent: 'space-between',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ background: 'rgba(250,204,21,0.94)', color: '#000', fontSize: 11, fontWeight: 900, padding: '3px 8px', borderRadius: 6 }}>
                AD
              </span>
              <a
                href="/premium"
                style={{ background: 'rgba(12,4,24,0.88)', border: '1px solid rgba(250,204,21,0.45)', color: '#fde047', fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 999, textDecoration: 'none' }}
              >
                Skip ads forever — ₹59 →
              </a>
            </div>
            <button
              type="button"
              onClick={() => setAdMuted(m => !m)}
              style={{
                background: 'rgba(0,0,0,0.72)', border: '1px solid rgba(255,255,255,0.28)', color: '#fff',
                borderRadius: 999, padding: '4px 10px', fontSize: 11, fontWeight: 700, cursor: 'pointer',
              }}
            >
              {adMuted ? '🔇 Sound' : '🔊 Muted'}
            </button>
          </div>
          {/* Bottom-left Advertiser Link */}
          {adMedia.clickThrough && (
            <a
              href={adMedia.clickThrough}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                position: 'absolute', bottom: 12, left: 12, zIndex: 80,
                background: 'rgba(0,0,0,0.78)', border: '1px solid rgba(255,255,255,0.25)', color: '#fff',
                padding: '7px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none',
              }}
            >
              Visit Sponsor ↗
            </a>
          )}
          {/* Bottom-right Skip Ad Countdown Button (Desktop & Mobile Touch Ready) */}
          <button
            type="button"
            disabled={adSkipLeft > 0}
            onClick={() => {
              if (adSkipLeft === 0) {
                fireVastEvent('skip');
                finishAd();
              }
            }}
            style={{
              position: 'absolute', bottom: 12, right: 12, zIndex: 80,
              background: adSkipLeft > 0 ? 'rgba(0,0,0,0.86)' : 'linear-gradient(135deg,#facc15,#eab308)',
              color: adSkipLeft > 0 ? '#e2e8f0' : '#000',
              border: adSkipLeft > 0 ? '1px solid rgba(255,255,255,0.3)' : 'none',
              padding: '9px 16px',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 900,
              cursor: adSkipLeft > 0 ? 'default' : 'pointer',
              boxShadow: adSkipLeft === 0 ? '0 4px 18px rgba(250,204,21,0.45)' : 'none',
              touchAction: 'manipulation',
            }}
          >
            {adSkipLeft > 0 ? `Skip Ad in ${adSkipLeft}s` : 'Skip Ad ▶▶'}
          </button>
        </div>
      )}

      {/* ── In-Video Pause Banner Ad Overlay (VAST 6135238 or ExoClick Banner fallback, non-VIP only) ── */}
      {pauseAdOpen && !isPlaying && adState === 'done' && !isPremium && (pauseAdBanner || pauseAdUseFallback) && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 45,
            background: 'rgba(6, 0, 16, 0.58)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '14px',
          }}
        >
          <div
            style={{
              position: 'relative',
              background: '#0f051d',
              border: '1px solid rgba(250, 204, 21, 0.4)',
              borderRadius: '12px',
              padding: '26px 10px 10px',
              maxWidth: '340px',
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              boxShadow: '0 14px 40px rgba(0,0,0,0.85)',
            }}
          >
            <span style={{ position: 'absolute', top: 6, left: 10, fontSize: 10, fontWeight: 900, background: 'rgba(250,204,21,0.9)', color: '#000', padding: '1px 6px', borderRadius: 4 }}>
              AD
            </span>
            <button
              type="button"
              onClick={() => {
                setPauseAdOpen(false);
                if (videoRef.current?.paused) togglePlay();
              }}
              aria-label="Close Ad and Resume Video"
              style={{
                position: 'absolute',
                top: 4,
                right: 6,
                width: 24,
                height: 24,
                borderRadius: '50%',
                border: '1px solid rgba(255,255,255,0.28)',
                background: 'rgba(255,255,255,0.14)',
                color: '#fff',
                fontSize: 13,
                fontWeight: 900,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              ✕
            </button>

            {pauseAdBanner?.imageUrl ? (
              <a
                href={pauseAdBanner.clickThrough || '#'}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  (pauseAdBanner.clickTrackings || []).forEach((u) => fetch(u, { mode: 'no-cors' }).catch(() => {}));
                }}
              >
                <img
                  src={pauseAdBanner.imageUrl}
                  alt="Sponsored"
                  style={{ maxWidth: '100%', maxHeight: 250, borderRadius: 6, display: 'block' }}
                />
              </a>
            ) : pauseAdBanner?.iframeUrl ? (
              <iframe
                src={pauseAdBanner.iframeUrl}
                title="Sponsored Ad"
                sandbox="allow-popups allow-scripts allow-top-navigation-by-user-activation"
                style={{ width: Math.min(300, pauseAdBanner.width || 300), height: Math.min(250, pauseAdBanner.height || 250), border: 'none', borderRadius: 6 }}
              />
            ) : pauseAdBanner?.html ? (
              <iframe
                srcDoc={pauseAdBanner.html}
                title="Sponsored Ad"
                sandbox="allow-popups allow-scripts allow-top-navigation-by-user-activation"
                style={{ width: Math.min(300, pauseAdBanner.width || 300), height: Math.min(250, pauseAdBanner.height || 250), border: 'none', borderRadius: 6 }}
              />
            ) : pauseAdUseFallback && pauseBannerZoneSpec ? (
              <ExoClickZone
                zoneSpec={pauseBannerZoneSpec}
                defaultSuffix="2"
                classPrefix={exoClassPrefix}
              />
            ) : null}

            <a
              href="/premium"
              style={{ marginTop: 6, fontSize: 10.5, fontWeight: 700, color: '#fde047', textDecoration: 'none' }}
            >
              💎 Hide all ads forever — VIP ₹59 Trial →
            </a>
          </div>
        </div>
      )}

      {/* ── Brand Watermark (3D Yellow/White FapZora Pill) ── */}
      <div
        style={{
          position: 'absolute',
          top: '14px',
          right: '16px',
          zIndex: 18,
          pointerEvents: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: '3px',
          fontSize: '12px',
          fontWeight: 900,
          letterSpacing: '0.3px',
          background: 'rgba(6,0,16,0.55)',
          padding: '4px 8px',
          borderRadius: '7px',
          backdropFilter: 'blur(4px)',
          border: '1px solid rgba(250,204,21,0.28)',
          boxShadow: '0 2px 10px rgba(0,0,0,0.65)',
        }}
      >
        <span style={{ background: 'linear-gradient(180deg,#fde047,#facc15,#eab308)', color: '#000', WebkitTextFillColor: '#000', padding: '1px 5px', borderRadius: 4, fontWeight: 900 }}>Fap</span>
        <span style={{ color: '#fff', fontWeight: 900 }}>Zora</span>
      </div>

      {/* ── Non-VIP 5s Pre-Roll Skip/VIP Nudge Pill ── */}
      {!isPremium && showPreRollNudge && src && !loading && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: '14px',
            left: '14px',
            zIndex: 28,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: 'rgba(12, 4, 24, 0.9)',
            border: '1px solid rgba(250, 204, 21, 0.45)',
            borderRadius: '999px',
            padding: '5px 10px 5px 12px',
            fontSize: '11.5px',
            fontWeight: 700,
            color: '#fff',
            boxShadow: '0 4px 18px rgba(0,0,0,0.75)',
            backdropFilter: 'blur(8px)',
            maxWidth: 'calc(100% - 140px)',
          }}
        >
          <a
            href="/premium"
            style={{ color: '#fde047', textDecoration: 'none', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            ⚡ Tired of limits &amp; 480p? <strong style={{ color: '#fff' }}>VIP ₹59 Trial →</strong>
          </a>
          <button
            type="button"
            onClick={() => setShowPreRollNudge(false)}
            aria-label="Dismiss VIP nudge"
            style={{
              background: 'rgba(255,255,255,0.12)',
              border: 'none',
              color: '#cbd5e1',
              borderRadius: '50%',
              width: 18,
              height: 18,
              fontSize: 10,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* ── Locked 1080p HD / Download VIP Prompt ── */}
      {vipQualityPrompt && !isPremium && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 42,
            background: 'rgba(6, 0, 16, 0.78)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div style={{
            background: 'linear-gradient(145deg,#17052e,#0b0218)',
            border: '1px solid rgba(250,204,21,0.45)',
            borderRadius: '16px',
            padding: '20px 22px',
            maxWidth: '340px',
            width: '100%',
            textAlign: 'center',
            boxShadow: '0 12px 40px rgba(0,0,0,0.85)',
          }}>
            <div style={{ fontSize: '28px', marginBottom: '6px' }}>💎</div>
            <div style={{ fontSize: '15px', fontWeight: 900, color: '#fff', marginBottom: '6px' }}>
              1080p Full HD &amp; Downloads are VIP Only
            </div>
            <div style={{ fontSize: '12.5px', color: 'rgba(255,255,255,0.7)', lineHeight: 1.5, marginBottom: '14px' }}>
              Upgrade to unlock crisp <strong style={{ color: '#fde047' }}>1080p FHD</strong>, offline downloads, 60% VIP videos &amp; zero ads from just <strong style={{ color: '#f472b6' }}>₹59</strong>!
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
              <a
                href="/premium"
                style={{
                  flex: 1,
                  padding: '9px 14px',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg,#ec4899,#8b5cf6)',
                  color: '#fff',
                  textDecoration: 'none',
                  fontWeight: 800,
                  fontSize: '12.5px',
                }}
              >
                👑 Unlock VIP (₹59)
              </a>
              <button
                type="button"
                onClick={() => setVipQualityPrompt(false)}
                style={{
                  padding: '9px 12px',
                  borderRadius: '10px',
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  color: '#cbd5e1',
                  fontWeight: 700,
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Native video element (hidden native controls, never exposes CDN) ── */}
      {src && !loading ? (
        <video
          ref={videoRef}
          src={src}
          autoPlay={autoPlay && adState === 'done'}
          preload="auto"
          playsInline
          controlsList="nodownload nofullscreen noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          onContextMenu={(e) => e.preventDefault()}
          onTimeUpdate={handleTimeUpdate}
          onProgress={handleProgress}
          onLoadedMetadata={() => {
            if (videoRef.current) {
              setDuration(videoRef.current.duration || 0);
              if (onDurationDetected && videoRef.current.duration > 1 && isFinite(videoRef.current.duration)) {
                onDurationDetected(Math.round(videoRef.current.duration));
              }
              const vh = videoRef.current.videoHeight;
              const vw = videoRef.current.videoWidth;
              if (vh && vh > 0) setNativeQuality(vh);
              if (vw && vh) {
                const ratio = vw / vh;
                setAspectRatio(ratio);
                const portrait = ratio < 0.95;
                setIsPortrait(portrait);
                if (onAspectChange) {
                  onAspectChange({ isPortrait: portrait, ratio, width: vw, height: vh });
                }
              }
              if (autoPlay && adStateRef.current === 'done') {
                videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
              } else {
                try { videoRef.current.pause(); } catch {}
              }
            }
          }}
          onCanPlay={() => {
            if (autoPlay && adStateRef.current === 'done' && videoRef.current && videoRef.current.paused) {
              videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
            }
          }}
          onPlay={() => {
            setIsPlaying(true);
            hasPlayedMainRef.current = true;
            setPauseAdOpen(false);
          }}
          onPause={() => {
            setIsPlaying(false);
            if (hasPlayedMainRef.current && adState === 'done' && !isPremium) {
              loadPauseAd();
            }
          }}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => setIsBuffering(false)}
          onEnded={() => {
            setIsPlaying(false);
          }}
          style={{
            width: '100%',
            height: '100%',
            maxHeight: isFullscreen ? '100vh' : (isPortrait ? '75vh' : '70vh'),
            objectFit: 'contain',
            display: 'block',
            background: '#000',
            WebkitTapHighlightColor: 'transparent',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '280px', gap: '12px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              border: '3px solid rgba(236,72,153,.25)',
              borderTop: '3px solid #ec4899',
              borderRadius: '50%',
              animation: 'spin .8s linear infinite',
            }}
          />
          <span style={{ fontSize: '13px', color: 'rgba(255,255,255,.5)' }}>Loading media...</span>
        </div>
      )}

      {/* ── Transparent Interactive Gesture Layer (Double tap Left: -10s, Right: +10s, Single tap: Play/Pause) ── */}
      {src && !loading && (
        <div
          onClick={handleGestureAreaClick}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: '50px',
            zIndex: 15,
            cursor: isPlaying && !showControls ? 'none' : 'pointer',
            touchAction: 'manipulation',
            WebkitTapHighlightColor: 'transparent',
            outline: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        />
      )}

      {/* ── YouTube-Style Double-Tap Seek Ripples ── */}
      {seekRipple && (
        <div
          key={seekRipple.key}
          className={`double-tap-ripple ${seekRipple.side}`}
        >
          <div className="ripple-content">
            <div className="ripple-arrows">
              {seekRipple.side === 'left' ? '◀◀◀' : '▶▶▶'}
            </div>
            <div className="ripple-text">
              {seekRipple.seconds} seconds
            </div>
          </div>
        </div>
      )}

      {/* ── Central Buffering Spinner ── */}
      {isBuffering && (
        <div style={{ position: 'absolute', pointerEvents: 'none', zIndex: 12 }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              border: '4px solid rgba(236,72,153,.3)',
              borderTop: '4px solid #ec4899',
              borderRadius: '50%',
              animation: 'spin .7s linear infinite',
            }}
          />
        </div>
      )}

      {/* ── Central Play Splash Indicator ── */}
      {showPlaySplash && (
        <div
          style={{
            position: 'absolute',
            pointerEvents: 'none',
            zIndex: 14,
            width: '68px',
            height: '68px',
            borderRadius: '50%',
            background: 'rgba(0,0,0,.65)',
            backdropFilter: 'blur(8px)',
            border: '2px solid rgba(236,72,153,.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '28px',
            color: '#fff',
            animation: 'pingFade .45s ease-out forwards',
          }}
        >
          {isPlaying ? '▶' : '⏸'}
        </div>
      )}

      {/* ── Quality Change Toast ── */}
      {qualityToast && (
        <div
          style={{
            position: 'absolute',
            top: '20px',
            background: 'rgba(15, 0, 30, 0.92)',
            border: '1px solid rgba(236,72,153,.5)',
            color: '#fbcfe8',
            fontSize: '12px',
            fontWeight: 800,
            padding: '6px 14px',
            borderRadius: '20px',
            zIndex: 25,
            boxShadow: '0 4px 20px rgba(0,0,0,.8)',
            animation: 'fadeIn .2s ease',
          }}
        >
          ⚙️ {qualityToast}
        </div>
      )}

      {/* ── Quality Popup Menu ── */}
      {showQualityMenu && (
        <div
          style={{
            position: 'absolute',
            bottom: '68px',
            right: '72px',
            background: 'linear-gradient(135deg, rgba(26,0,48,0.96), rgba(15,0,26,0.98))',
            border: '1px solid rgba(236,72,153,.4)',
            borderRadius: '12px',
            padding: '8px',
            zIndex: 35,
            minWidth: '140px',
            boxShadow: '0 8px 32px rgba(0,0,0,.8)',
            backdropFilter: 'blur(12px)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'rgba(255,255,255,.4)', textTransform: 'uppercase', padding: '4px 8px 6px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
            Video Quality
          </div>
          <button
            type="button"
            onClick={() => handleSelectQuality('auto')}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 8px',
              border: 'none',
              background: selectedQuality === 'auto' ? 'rgba(236,72,153,.2)' : 'transparent',
              color: selectedQuality === 'auto' ? '#ec4899' : '#e2e8f0',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              marginTop: '4px',
            }}
          >
            <span>Auto</span>
            <span style={{ fontSize: '10px', color: 'rgba(255,255,255,.4)' }}>{isPremium ? `${maxRes}p` : `${freeMaxRes}p`}</span>
          </button>
          {availableQualities.map((q) => {
            const lockedForFree = !isPremium && q.res >= 720;
            return (
              <button
                key={q.res}
                type="button"
                onClick={() => handleSelectQuality(q.res)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '7px 8px',
                  border: 'none',
                  background: selectedQuality === q.res ? 'rgba(236,72,153,.2)' : 'transparent',
                  color: lockedForFree ? '#fde047' : (selectedQuality === q.res ? '#ec4899' : '#e2e8f0'),
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <span>{q.label}</span>
                {lockedForFree ? (
                  <span style={{ fontSize: '9.5px', padding: '1px 5px', borderRadius: 4, background: 'rgba(250,204,21,0.18)', color: '#facc15', fontWeight: 900 }}>💎 VIP</span>
                ) : (
                  selectedQuality === q.res && <span>✓</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* ── Sleek Responsive Custom Controls Bar ── */}
      {src && (
        <div
          className="player-controls-bar"
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 50,
            padding: '14px 14px 10px 14px',
            background: 'linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.55) 65%, transparent 100%)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            opacity: showControls || !isPlaying ? 1 : 0,
            transform: showControls || !isPlaying ? 'translateY(0)' : 'translateY(10px)',
            transition: 'opacity 0.25s ease, transform 0.25s ease',
            pointerEvents: showControls || !isPlaying ? 'auto' : 'none',
            boxSizing: 'border-box',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* 1. Full-Width Timeline Scrubber Bar */}
          <div
            ref={timelineRef}
            onMouseDown={handleTimelineMouseDown}
            onTouchStart={handleTimelineMouseDown}
            onMouseMove={handleTimelineHover}
            onMouseLeave={() => setHoverTime(null)}
            style={{
              position: 'relative',
              width: '100%',
              height: '18px',
              display: 'flex',
              alignItems: 'center',
              cursor: 'pointer',
              touchAction: 'none',
            }}
          >
            {/* Scrubber Background Track */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '6px',
                borderRadius: '6px',
                background: 'rgba(255, 255, 255, 0.22)',
                overflow: 'hidden',
              }}
            >
              {/* Buffered Progress */}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${buffered}%`,
                  background: 'rgba(255, 255, 255, 0.38)',
                  borderRadius: '6px',
                  transition: 'width 0.2s ease',
                }}
              />
              {/* Played Progress (Glowing Gradient) */}
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${playedPct}%`,
                  background: 'linear-gradient(90deg, #ec4899, #8b5cf6)',
                  borderRadius: '6px',
                }}
              />
            </div>

            {/* Glowing Scrubber Thumb Circle */}
            <div
              style={{
                position: 'absolute',
                left: `${playedPct}%`,
                width: '14px',
                height: '14px',
                borderRadius: '50%',
                background: '#ec4899',
                boxShadow: '0 0 10px rgba(236,72,153,0.9), 0 0 4px #fff',
                transform: 'translate(-50%, 0)',
                pointerEvents: 'none',
                transition: isDragging ? 'none' : 'transform 0.1s ease',
              }}
            />

            {/* Hover Tooltip Timestamp */}
            {hoverTime !== null && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '24px',
                  left: `${hoverPos}px`,
                  transform: 'translateX(-50%)',
                  background: 'rgba(15, 0, 30, 0.95)',
                  border: '1px solid rgba(236,72,153,0.4)',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  color: '#fff',
                  fontSize: '11px',
                  fontWeight: 700,
                  fontFamily: 'monospace, sans-serif',
                  pointerEvents: 'none',
                  whiteSpace: 'nowrap',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.6)',
                }}
              >
                {formatTime(hoverTime)}
              </div>
            )}
          </div>

          {/* 2. Control Buttons & Status Row */}
          <div
            className="controls-row"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'nowrap',
              width: '100%',
              boxSizing: 'border-box',
            }}
          >
            {/* Left Controls: Play/Pause, Rewind/Forward (desktop), Volume, Time */}
            <div className="controls-left" style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              {/* Play / Pause */}
              <button
                type="button"
                onClick={togglePlay}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#fff',
                  fontSize: '18px',
                  cursor: 'pointer',
                  padding: '4px 6px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '6px',
                  transition: 'transform 0.15s, color 0.15s',
                  flexShrink: 0,
                }}
                onMouseOver={(e) => { e.currentTarget.style.color = '#ec4899'; e.currentTarget.style.transform = 'scale(1.1)'; }}
                onMouseOut={(e) => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.transform = 'scale(1)'; }}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              >
                {isPlaying ? '⏸' : '▶'}
              </button>

              {/* Desktop Rewind -10s button */}
              <button
                type="button"
                className="desktop-seek"
                onClick={() => seekRelative(-10)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'rgba(255,255,255,.8)',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: '4px 5px',
                  borderRadius: '6px',
                  fontFamily: 'inherit',
                  flexShrink: 0,
                }}
                onMouseOver={(e) => e.currentTarget.style.color = '#ec4899'}
                onMouseOut={(e) => e.currentTarget.style.color = 'rgba(255,255,255,.8)'}
                title="Rewind 10s (Double-tap left screen / Left Arrow)"
              >
                ↺ 10s
              </button>

              {/* Desktop Fast Forward +10s button */}
              <button
                type="button"
                className="desktop-seek"
                onClick={() => seekRelative(10)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'rgba(255,255,255,.8)',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: '4px 5px',
                  borderRadius: '6px',
                  fontFamily: 'inherit',
                  flexShrink: 0,
                }}
                onMouseOver={(e) => e.currentTarget.style.color = '#ec4899'}
                onMouseOut={(e) => e.currentTarget.style.color = 'rgba(255,255,255,.8)'}
                title="Forward 10s (Double-tap right screen / Right Arrow)"
              >
                10s ↻
              </button>

              {/* Volume / Mute with Hover Slider */}
              <div
                style={{ display: 'flex', alignItems: 'center', position: 'relative', flexShrink: 0 }}
                onMouseEnter={() => setShowVolSlider(true)}
                onMouseLeave={() => setShowVolSlider(false)}
              >
                <button
                  type="button"
                  onClick={toggleMute}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#fff',
                    fontSize: '15px',
                    cursor: 'pointer',
                    padding: '4px 5px',
                    borderRadius: '6px',
                  }}
                  title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
                >
                  {isMuted || volume === 0 ? '🔇' : volume < 0.5 ? '🔉' : '🔊'}
                </button>

                {showVolSlider && (
                  <div className="volume-slider-wrap" style={{ width: '55px', display: 'flex', alignItems: 'center', marginLeft: '3px' }}>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                      style={{
                        width: '100%',
                        height: '4px',
                        accentColor: '#ec4899',
                        cursor: 'pointer',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Monospaced Video Time Display */}
              <div
                className="video-time-display"
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  fontFamily: 'monospace, sans-serif',
                  color: '#e2e8f0',
                  letterSpacing: '0.02em',
                  whiteSpace: 'nowrap',
                  marginLeft: '2px',
                  flexShrink: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                }}
              >
                <span>{formatTime(currentTime)}</span>
                <span className="time-divider" style={{ color: 'rgba(255,255,255,.4)', margin: '0 2px' }}>/</span>
                <span className="time-total">{formatTime(duration)}</span>
              </div>
            </div>

            {/* Right Controls: Quality, Speed, Fullscreen (Permanently Anchored) */}
            <div className="controls-right" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, marginLeft: 'auto' }}>
              {/* Quality Selector Button */}
              <button
                type="button"
                className="player-btn quality-btn"
                onClick={() => setShowQualityMenu(!showQualityMenu)}
                style={{
                  background: showQualityMenu ? 'rgba(236,72,153,.25)' : 'rgba(255,255,255,.08)',
                  border: showQualityMenu ? '1px solid #ec4899' : '1px solid rgba(255,255,255,.18)',
                  borderRadius: '6px',
                  color: showQualityMenu ? '#ec4899' : '#fff',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 6px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '2px',
                  flexShrink: 0,
                }}
                title="Change Video Quality"
              >
                <span>⚙️</span>
                <span className="quality-text">{selectedQuality === 'auto' ? (isPremium ? `${maxRes}p` : `${freeMaxRes}p · 💎1080p`) : `${selectedQuality}p`}</span>
              </button>

              {/* Playback Speed selector */}
              <button
                type="button"
                className="player-btn speed-btn"
                onClick={cycleSpeed}
                style={{
                  background: 'rgba(255,255,255,.08)',
                  border: '1px solid rgba(255,255,255,.18)',
                  borderRadius: '6px',
                  color: '#fff',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 6px',
                  cursor: 'pointer',
                  fontFamily: 'monospace, sans-serif',
                  flexShrink: 0,
                }}
                title="Playback speed"
              >
                {playbackRate}x
              </button>

              {/* Fullscreen toggle (Always Anchored and Fully Visible on Mobile) */}
              <button
                type="button"
                className="player-btn fullscreen-btn"
                onClick={toggleFullscreen}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#fff',
                  fontSize: '16px',
                  cursor: 'pointer',
                  padding: '3px 6px',
                  borderRadius: '6px',
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: '28px',
                }}
                title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              >
                {isFullscreen ? '✕' : '⛶'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Animations & Responsive Mobile Stylesheet ── */}
      <style>{`
        * {
          -webkit-tap-highlight-color: transparent !important;
        }
        ::selection {
          background: transparent !important;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        @keyframes pingFade {
          0% { transform: scale(0.7); opacity: 0.9; }
          100% { transform: scale(1.4); opacity: 0; }
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(-6px); }
          to { opacity: 1; transform: translateY(0); }
        }

        /* YouTube-Style Double-Tap Seek Ripples */
        .double-tap-ripple {
          position: absolute;
          top: 0;
          bottom: 50px;
          width: 42%;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          pointer-events: none;
          z-index: 22;
          overflow: hidden;
        }
        .double-tap-ripple.left {
          left: 0;
          border-top-right-radius: 50% 100%;
          border-bottom-right-radius: 50% 100%;
          background: radial-gradient(circle at 15% 50%, rgba(236,72,153,0.38) 0%, rgba(139,92,246,0.18) 50%, transparent 100%);
          animation: rippleFadeLeft 0.65s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
        }
        .double-tap-ripple.right {
          right: 0;
          border-top-left-radius: 50% 100%;
          border-bottom-left-radius: 50% 100%;
          background: radial-gradient(circle at 85% 50%, rgba(236,72,153,0.38) 0%, rgba(139,92,246,0.18) 50%, transparent 100%);
          animation: rippleFadeRight 0.65s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
        }
        .ripple-content {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          color: #ffffff;
          text-shadow: 0 2px 8px rgba(0,0,0,0.85);
          user-select: none;
        }
        .ripple-arrows {
          font-size: 26px;
          letter-spacing: -2px;
          color: #fbcfe8;
          animation: arrowPulse 0.35s ease-in-out infinite alternate;
        }
        .ripple-text {
          font-size: 13px;
          font-weight: 800;
          letter-spacing: 0.5px;
          color: #fff;
        }
        @keyframes rippleFadeLeft {
          0% { opacity: 0; transform: scale(0.85); }
          30% { opacity: 0.95; transform: scale(1); }
          100% { opacity: 0; transform: scale(1.05); }
        }
        @keyframes rippleFadeRight {
          0% { opacity: 0; transform: scale(0.85); }
          30% { opacity: 0.95; transform: scale(1); }
          100% { opacity: 0; transform: scale(1.05); }
        }
        @keyframes arrowPulse {
          0% { transform: scale(0.9); opacity: 0.7; }
          100% { transform: scale(1.15); opacity: 1; }
        }

        /* ── Mobile Responsive Optimizations (< 640px) ── */
        @media (max-width: 640px) {
          .player-controls-bar {
            padding: 8px 8px 6px 8px !important;
          }
          .controls-row {
            gap: 4px !important;
          }
          .controls-left {
            gap: 4px !important;
          }
          .controls-right {
            gap: 4px !important;
          }
          /* Hide inline text ↺ 10s and 10s ↻ buttons on mobile since double-tap handles seeking */
          .desktop-seek {
            display: none !important;
          }
          /* Hide text words in Bookmark and Download buttons on mobile to keep icons compact */
          .btn-text {
            display: none !important;
          }
          .player-btn {
            padding: 3px 6px !important;
            font-size: 11px !important;
          }
          .video-time-display {
            font-size: 10px !important;
          }
        }

        /* Narrow screens (< 420px) */
        @media (max-width: 420px) {
          .controls-row {
            gap: 3px !important;
          }
          .controls-left {
            gap: 3px !important;
          }
          .controls-right {
            gap: 3px !important;
          }
          .player-btn {
            padding: 2px 5px !important;
            font-size: 10px !important;
          }
          .video-time-display {
            font-size: 9px !important;
          }
          .quality-text {
            font-size: 9px !important;
          }
        }

        /* Ultra-narrow screens (< 360px) */
        @media (max-width: 360px) {
          .time-total, .time-divider {
            display: none !important;
          }
        }

        /* Suppress IDM extension download panel inside the player container */
        div[id*="idm"], div[class*="idm"], .idm_panel, #idm-panel, embed[type*="idm"], object[type*="idm"] {
          display: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
          pointer-events: none !important;
          width: 0 !important;
          height: 0 !important;
        }
      `}</style>
    </div>
  );
}
