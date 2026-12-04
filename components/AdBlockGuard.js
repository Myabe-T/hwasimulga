'use client';

import { useEffect, useState, useCallback } from 'react';
import { usePathname } from 'next/navigation';

/**
 * AdBlockGuard
 * Detects active AdBlockers / DNS-or-extension ad filters (uBlock Origin, AdBlock Plus,
 * Brave Shields, AdGuard, Opera Adblock) using dual DOM-bait + network-bait checks.
 * Shows a clean non-dismissible prompt asking the viewer to pause AdBlocker and refresh.
 * Skips /admin and /advisor so staff workflows are never interrupted.
 */
export default function AdBlockGuard() {
  const pathname = usePathname() || '';
  const [adBlockDetected, setAdBlockDetected] = useState(false);
  const [checking, setChecking] = useState(false);

  const isStaffRoute = pathname.startsWith('/admin') || pathname.startsWith('/advisor');

  const runCheck = useCallback(async () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (isStaffRoute) return false;
    if (navigator.onLine === false) return false;

    setChecking(true);
    let detected = false;

    // 1. DOM Bait Check: AdBlockers inject cosmetic CSS hiding ad-class elements
    let baitEl = null;
    try {
      baitEl = document.createElement('div');
      baitEl.className = 'adsbox ad-banner ad-placement pub_300x250 pub_728x90 textad banner_ad';
      baitEl.setAttribute('aria-hidden', 'true');
      baitEl.style.cssText = 'position:absolute;top:-9999px;left:-9999px;width:16px;height:16px;pointer-events:none;opacity:0.01;display:block;';
      baitEl.innerHTML = '&nbsp;';
      document.body.appendChild(baitEl);

      await new Promise((r) => setTimeout(r, 250));
      const cs = window.getComputedStyle(baitEl);
      if (
        baitEl.offsetHeight === 0 ||
        baitEl.offsetWidth === 0 ||
        cs.display === 'none' ||
        cs.visibility === 'hidden'
      ) {
        detected = true;
      }
    } catch (_) {
    } finally {
      try { baitEl?.remove(); } catch (_) {}
    }

    // 2. Network Bait Check: fetch our own local /advertisement.js bait file
    // Only flags if network is online AND the browser extension blocks /advertisement.js
    if (!detected && navigator.onLine !== false) {
      try {
        const res = await fetch(`/advertisement.js?_t=${Date.now()}`, {
          method: 'GET',
          cache: 'no-store',
        });
        if (!res.ok && res.status === 0) {
          detected = true;
        }
      } catch (err) {
        // Double-check against a neutral endpoint (/favicon.ico) so general offline/DNS drops don't false-flag
        try {
          const neutralRes = await fetch(`/favicon.ico?_t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
          if (neutralRes && neutralRes.status > 0) {
            // Site is reachable, yet /advertisement.js was specifically blocked -> AdBlocker confirmed!
            detected = true;
          }
        } catch (_) {
          // Entire network offline — do NOT false-flag user
        }
      }
    }

    setAdBlockDetected(detected);
    if (detected) {
      document.querySelectorAll('video, audio').forEach((el) => {
        try { el.pause(); } catch (_) {}
      });
    }
    setChecking(false);
    return detected;
  }, [isStaffRoute]);

  useEffect(() => {
    if (isStaffRoute) {
      setAdBlockDetected(false);
      return;
    }

    const t1 = setTimeout(() => { runCheck(); }, 600);
    const t2 = setTimeout(() => { runCheck(); }, 3500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [isStaffRoute, runCheck]);

  if (!adBlockDetected || isStaffRoute) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999998,
        background: 'rgba(4, 2, 14, 0.96)',
        backdropFilter: 'blur(18px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        color: '#fff',
      }}
    >
      <div
        style={{
          maxWidth: 460,
          width: '100%',
          background: 'linear-gradient(145deg, rgba(24, 10, 44, 0.98), rgba(12, 6, 22, 0.99))',
          border: '1px solid rgba(245, 158, 11, 0.45)',
          borderRadius: 24,
          padding: '32px 24px',
          textAlign: 'center',
          boxShadow: '0 0 80px rgba(245, 158, 11, 0.25)',
        }}
      >
        <div
          style={{
            width: 72,
            height: 72,
            margin: '0 auto 16px',
            borderRadius: '50%',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '2px solid rgba(245, 158, 11, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 34,
          }}
        >
          🛡️
        </div>

        <h2
          style={{
            fontSize: 22,
            fontWeight: 900,
            margin: '0 0 10px',
            background: 'linear-gradient(135deg, #fbbf24, #ec4899)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          AdBlocker Detected
        </h2>

        <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.75)', lineHeight: 1.65, margin: '0 0 16px' }}>
          Please <strong style={{ color: '#fbbf24' }}>pause / disable your AdBlocker</strong> on <strong>DesiHawas</strong> and refresh the page to continue watching.
        </p>

        <div
          style={{
            textAlign: 'left',
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.09)',
            borderRadius: 14,
            padding: '12px 16px',
            fontSize: 12.5,
            color: 'rgba(255,255,255,0.68)',
            lineHeight: 1.7,
            marginBottom: 20,
          }}
        >
          <div><strong>1.</strong> Click your AdBlocker icon (uBlock, AdBlock, AdGuard) or Brave Shields 🦁 in the address bar.</div>
          <div><strong>2.</strong> Select <strong>&ldquo;Pause on this site&rdquo;</strong> / turn off Shields.</div>
          <div><strong>3.</strong> Click the <strong>Refresh Page</strong> button below.</div>
          <div style={{ marginTop: 6, color: '#a78bfa', fontWeight: 600 }}>
            💡 Want zero ads + unlimited VIP videos? Upgrade to Premium anytime!
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              width: '100%',
              padding: '14px 20px',
              borderRadius: 12,
              border: 'none',
              background: 'linear-gradient(135deg, #f59e0b, #ec4899)',
              color: '#fff',
              fontSize: 15,
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 8px 26px rgba(245, 158, 11, 0.35)',
            }}
          >
            🔄 I Paused AdBlocker — Refresh Page
          </button>

          <button
            type="button"
            disabled={checking}
            onClick={runCheck}
            style={{
              width: '100%',
              padding: '11px 16px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.06)',
              color: 'rgba(255,255,255,0.85)',
              fontSize: 13,
              fontWeight: 600,
              cursor: checking ? 'wait' : 'pointer',
            }}
          >
            {checking ? 'Checking...' : 'Check Again Without Reloading'}
          </button>
        </div>
      </div>
    </div>
  );
}
