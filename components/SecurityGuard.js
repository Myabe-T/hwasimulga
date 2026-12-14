'use client';

import { useEffect, useState } from 'react';

export default function SecurityGuard() {
  const [isDevToolsOpen, setIsDevToolsOpen] = useState(false);

  useEffect(() => {
    // 1. Block right click across the entire site
    const handleContextMenu = (e) => {
      e.preventDefault();
      return false;
    };
    document.addEventListener('contextmenu', handleContextMenu, true);

    // 2. Block inspection and source view keyboard shortcuts
    const handleKeyDown = (e) => {
      // F12
      if (e.key === 'F12' || e.keyCode === 123) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
      const isCmdOrCtrl = e.ctrlKey || e.metaKey;
      if (isCmdOrCtrl) {
        // Ctrl+Shift+I (Inspect), Ctrl+Shift+J (Console), Ctrl+Shift+C (Inspect Element)
        if (e.shiftKey && ['i', 'j', 'c'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          e.stopPropagation();
          return false;
        }
        // Ctrl+U (View Source)
        if (e.key.toLowerCase() === 'u') {
          e.preventDefault();
          e.stopPropagation();
          return false;
        }
        // Ctrl+S (Save Page)
        if (e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.stopPropagation();
          return false;
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);

    // 3. DevTools open detector (mobile-safe: ignores touch keyboards & browser toolbars)
    let detected = false;
    const isTouchViewport = () =>
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia?.('(pointer: coarse)')?.matches);

    const checkDevTools = () => {
      let open = false;
      const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

      // Check A: Docked DevTools on desktop only (mobile soft keyboards shrink innerHeight > 250px)
      if (!isTouchViewport() && !isTyping) {
        const widthDiff = window.outerWidth - window.innerWidth;
        const heightDiff = window.outerHeight - window.innerHeight;
        if (widthDiff > 240 || heightDiff > 240) {
          open = true;
        }
      }

      // Check B: Undocked DevTools via console getter trick (desktop)
      if (!isTouchViewport()) {
        let getterTriggered = false;
        const obj = {};
        Object.defineProperty(obj, 'id', {
          get: () => {
            getterTriggered = true;
            return '';
          },
        });
        try {
          console.dir(obj);
        } catch {}
        if (getterTriggered) {
          open = true;
        }
      }

      if (open !== detected) {
        detected = open;
        setIsDevToolsOpen(open);
        if (open) {
          // Pause all media playback
          document.querySelectorAll('video, audio').forEach(el => {
            try { el.pause(); } catch {}
          });
        }
      }
    };

    const isTouch = isTouchViewport();
    const interval = isTouch ? null : setInterval(checkDevTools, 1500);
    if (!isTouch) window.addEventListener('resize', checkDevTools);

    return () => {
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      if (interval) clearInterval(interval);
      if (!isTouch) window.removeEventListener('resize', checkDevTools);
    };
  }, []);

  if (!isDevToolsOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999999,
        background: 'rgba(3, 0, 16, 0.98)',
        backdropFilter: 'blur(20px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        color: '#fff',
        textAlign: 'center',
        userSelect: 'none',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        style={{
          maxWidth: '460px',
          width: '100%',
          background: 'linear-gradient(135deg, rgba(26, 0, 48, 0.95), rgba(15, 0, 26, 0.98))',
          border: '1px solid rgba(239, 68, 68, 0.4)',
          borderRadius: '24px',
          padding: '40px 28px',
          boxShadow: '0 0 80px rgba(239, 68, 68, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            width: '76px',
            height: '76px',
            borderRadius: '50%',
            background: 'rgba(239, 68, 68, 0.15)',
            border: '2px solid rgba(239, 68, 68, 0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '38px',
            marginBottom: '20px',
            boxShadow: '0 0 30px rgba(239, 68, 68, 0.3)',
          }}
        >
          🛡️
        </div>

        <h2
          style={{
            fontSize: '22px',
            fontWeight: 900,
            marginBottom: '10px',
            background: 'linear-gradient(135deg, #f87171, #ec4899)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            letterSpacing: '0.02em',
          }}
        >
          Developer Tools Detected
        </h2>

        <p
          style={{
            fontSize: '14px',
            color: 'rgba(255, 255, 255, 0.7)',
            lineHeight: 1.6,
            marginBottom: '24px',
          }}
        >
          Developer tools and element inspection are strictly disabled on <strong>FapZora</strong> to protect copyrighted media content and user privacy.
        </p>

        <div
          style={{
            padding: '12px 18px',
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: '12px',
            fontSize: '13px',
            color: '#fbcfe8',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <span>⚠️</span>
          <span>Please close Developer Tools / Inspect to continue browsing.</span>
        </div>
      </div>
    </div>
  );
}
