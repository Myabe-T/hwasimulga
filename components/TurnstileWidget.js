'use client';

import { useEffect, useRef, useState } from 'react';

export default function TurnstileWidget({ onTokenChange, onStatusChange, resetKey = 0 }) {
  const boxRef = useRef(null);
  const widgetIdRef = useRef(null);
  const [cfg, setCfg] = useState({ loaded: false, enabled: false, siteKey: '' });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/hwasi/turnstile')
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const next = {
          loaded: true,
          enabled: Boolean(d?.enabled && d?.siteKey),
          siteKey: String(d?.siteKey || ''),
        };
        setCfg(next);
        onStatusChange?.(next.enabled);
      })
      .catch(() => {
        if (!cancelled) {
          setCfg({ loaded: true, enabled: false, siteKey: '' });
          onStatusChange?.(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!cfg.loaded || !cfg.enabled || !cfg.siteKey || !boxRef.current) return;

    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !boxRef.current || !window.turnstile) return;
      try {
        if (widgetIdRef.current !== null) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(boxRef.current, {
          sitekey: cfg.siteKey,
          theme: 'dark',
          callback: (token) => onTokenChange?.(token || ''),
          'expired-callback': () => onTokenChange?.(''),
          'error-callback': () => onTokenChange?.(''),
        });
      } catch {}
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      let sc = document.getElementById('cf-turnstile-api');
      if (!sc) {
        sc = document.createElement('script');
        sc.id = 'cf-turnstile-api';
        sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        sc.async = true;
        sc.defer = true;
        document.head.appendChild(sc);
      }
      sc.addEventListener('load', renderWidget);
      return () => {
        cancelled = true;
        sc.removeEventListener('load', renderWidget);
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && window.turnstile) {
        try { window.turnstile.remove(widgetIdRef.current); } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [cfg.loaded, cfg.enabled, cfg.siteKey]);

  // Reset Turnstile widget after failed login/register attempt
  useEffect(() => {
    if (!resetKey || widgetIdRef.current === null || !window.turnstile) return;
    try {
      window.turnstile.reset(widgetIdRef.current);
      onTokenChange?.('');
    } catch {}
  }, [resetKey]);

  if (!cfg.loaded || !cfg.enabled || !cfg.siteKey) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', margin: '10px 0 14px' }}>
      <div ref={boxRef} />
      <span style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.45)', marginTop: 4 }}>
        Protected by Cloudflare Bot Verification
      </span>
    </div>
  );
}
