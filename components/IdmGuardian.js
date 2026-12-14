'use client';

import { useEffect } from 'react';

/**
 * IdmGuardian (Zero-Lag Edition)
 * Purges Internet Download Manager (IDM) overlays including Shadow DOM panels
 * WITHOUT scanning thousands of DOM nodes every 80ms on mobile.
 */
export default function IdmGuardian() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const styleId = 'idm-annihilation-shield';
    if (!document.getElementById(styleId)) {
      const styleEl = document.createElement('style');
      styleEl.id = styleId;
      styleEl.textContent = `
        *[id*="idm" i]:not(.vactions *):not(.vcard *):not([class*="actionBtn"]),
        *[class*="idm" i]:not(.vactions *):not(.vcard *):not([class*="actionBtn"]),
        *[id*="downloader-panel" i],
        *[class*="downloader-panel" i],
        embed[type*="idm" i],
        object[type*="idm" i],
        iframe[src*="chrome-extension://" i][src*="idm" i],
        iframe[src*="moz-extension://" i][src*="idm" i],
        #idm_panel, .idm_panel, #idm-panel, .idm-panel, #idm_panel_container,
        *[title*="download this video" i],
        *[title*="download video from this page" i] {
          display: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
          pointer-events: none !important;
        }
      `;
      document.head.appendChild(styleEl);
    }

    const isIdmNode = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.id === '__next' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') return false;
      if (el.closest?.('.custom-player-container') || el.closest?.('.watch-page-wrapper') || el.closest?.('.vcard')) return false;
      const idCls = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`.toLowerCase();
      if (idCls.includes('idm') || idCls.includes('downloader-panel')) return true;
      // Inspect Shadow DOM hosts injected by IDM Chrome extension ("Download video 1280p")
      if (el.shadowRoot) {
        const st = (el.shadowRoot.textContent || '').toLowerCase();
        if (st.includes('download video') || st.includes('download this video') || st.includes('with idm') || st.includes('1280p')) {
          return true;
        }
      }
      const txt = (el.textContent || '').toLowerCase();
      if (txt.length > 0 && txt.length < 300) {
        if (txt.includes('download video from this page') || txt.includes('download this video with idm') || txt.includes('download with idm')) {
          return true;
        }
      }
      return false;
    };

    const purgeTopInjected = () => {
      try {
        const roots = [document.body, document.documentElement];
        for (const root of roots) {
          if (!root) continue;
          const children = root.children;
          for (let i = children.length - 1; i >= 0; i--) {
            const el = children[i];
            if (isIdmNode(el)) {
              try { el.remove(); } catch {}
            }
          }
        }
      } catch {}
    };

    purgeTopInjected();

    // Only watch top-level insertions on body/html (zero subtree DOM-thrashing on gallery cards!)
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (isIdmNode(node)) {
            try { node.remove(); } catch {}
          }
        }
      }
    });

    try {
      observer.observe(document.documentElement, { childList: true });
      if (document.body) observer.observe(document.body, { childList: true });
    } catch {}

    // Light 1.5s fallback ONLY on non-touch desktop screens while a video element exists
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const interval = isTouch ? null : setInterval(() => {
      if (document.querySelector('video')) purgeTopInjected();
    }, 1500);

    return () => {
      if (interval) clearInterval(interval);
      observer.disconnect();
    };
  }, []);

  return null;
}
