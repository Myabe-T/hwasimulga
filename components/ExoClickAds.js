'use client';

import { useEffect, useRef, useState } from 'react';

function splitZoneSpec(spec, defaultClass) {
  const raw = String(spec || '').trim();
  if (!raw) return null;
  if (raw.includes('|')) {
    const [cls, id] = raw.split('|');
    if (!id) return null;
    return { className: cls || defaultClass, zoneId: id };
  }
  return { className: defaultClass, zoneId: raw };
}

function ensureExoScriptLoaded() {
  if (typeof window === 'undefined') return;
  if (!document.getElementById('exoclick-adprovider-js')) {
    const sc = document.createElement('script');
    sc.id = 'exoclick-adprovider-js';
    sc.async = true;
    sc.type = 'application/javascript';
    sc.src = 'https://a.magsrv.com/ad-provider.js';
    document.head.appendChild(sc);
  }
}

export function useIsMobileViewport() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return isMobile;
}

/**
 * Renders a single ExoClick <ins> zone safely without breaking Next.js hydration.
 */
export function ExoClickZone({ zoneSpec, defaultSuffix = '2', classPrefix = 'eas6a97888e', label = '', style = {} }) {
  const hostRef = useRef(null);
  const parsed = splitZoneSpec(zoneSpec, `${classPrefix}${defaultSuffix}`);

  useEffect(() => {
    if (!parsed || !hostRef.current) return;
    ensureExoScriptLoaded();
    hostRef.current.innerHTML = '';
    const ins = document.createElement('ins');
    ins.className = parsed.className;
    ins.setAttribute('data-zoneid', parsed.zoneId);
    hostRef.current.appendChild(ins);

    try {
      (window.AdProvider = window.AdProvider || []).push({ serve: {} });
    } catch {}
  }, [parsed?.className, parsed?.zoneId]);

  if (!parsed) return null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        overflow: 'hidden',
        ...style,
      }}
    >
      {label && (
        <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
          {label}
        </div>
      )}
      <div ref={hostRef} style={{ maxWidth: '100%', overflow: 'hidden', display: 'flex', justifyContent: 'center' }} />
    </div>
  );
}

/**
 * Manages global ExoClick overlays on Watch Page for non-VIP users:
 * - Instant Message (Desktop / Mobile)
 * - Fullpage Interstitial (Desktop / Mobile)
 * - Popunder (Strictly 1 popunder per cooldown window, triggered on video click)
 */
export function ExoClickGlobalOverlays({ adsConfig, isPremium, popunderArmed = false, onPopunderConsumed }) {
  const isMobile = useIsMobileViewport();
  const [popAllowed, setPopAllowed] = useState(false);

  const prefix = adsConfig?.exoClassPrefix || 'eas6a97888e';
  const instantSpec = isMobile
    ? (adsConfig?.mobileInstantMsgZoneId || adsConfig?.webInstantMsgZoneId)
    : (adsConfig?.webInstantMsgZoneId || adsConfig?.mobileInstantMsgZoneId);
  const interstitialSpec = isMobile
    ? (adsConfig?.mobileInterstitialZoneId || adsConfig?.webInterstitialZoneId)
    : (adsConfig?.webInterstitialZoneId || adsConfig?.mobileInterstitialZoneId);
  const popSpec = isMobile
    ? (adsConfig?.mobilePopunderZoneId || adsConfig?.webPopunderZoneId)
    : (adsConfig?.webPopunderZoneId || adsConfig?.mobilePopunderZoneId);

  // Inject optional 2nd Ad Network script (e.g. Adsterra Social Bar / Native JS) for non-VIP viewers only
  useEffect(() => {
    const scriptUrl = String(adsConfig?.secondNetworkScriptUrl || '').trim();
    if (!adsConfig?.adsEnabled || isPremium || !scriptUrl.startsWith('https://')) return;
    if (document.getElementById('fz-second-ad-network-js')) return;
    const sc = document.createElement('script');
    sc.id = 'fz-second-ad-network-js';
    sc.async = true;
    sc.type = 'text/javascript';
    sc.src = scriptUrl;
    document.body.appendChild(sc);
    return () => {
      const existing = document.getElementById('fz-second-ad-network-js');
      if (existing) existing.remove();
    };
  }, [adsConfig?.adsEnabled, adsConfig?.secondNetworkScriptUrl, isPremium]);

  useEffect(() => {
    if (!adsConfig?.adsEnabled || isPremium || !popSpec || !popunderArmed) {
      setPopAllowed(false);
      return;
    }
    try {
      const cooldownMs = (Number(adsConfig.popunderCooldownHours) || 2) * 3600 * 1000;
      const lastPop = Number(localStorage.getItem('fz_last_pop_ts') || '0');
      if (Date.now() - lastPop >= cooldownMs) {
        setPopAllowed(true);
      } else {
        setPopAllowed(false);
      }
    } catch {
      setPopAllowed(true);
    }
  }, [adsConfig?.adsEnabled, adsConfig?.popunderCooldownHours, isPremium, popSpec, popunderArmed]);

  // Mark popunder consumed on first click after arming so it never fires 2+ popunders
  useEffect(() => {
    if (!popAllowed) return;
    const handleFirstClick = () => {
      try {
        localStorage.setItem('fz_last_pop_ts', String(Date.now()));
      } catch {}
      setTimeout(() => {
        setPopAllowed(false);
        onPopunderConsumed?.();
      }, 400);
    };
    window.addEventListener('click', handleFirstClick, { once: true, capture: true });
    return () => window.removeEventListener('click', handleFirstClick, { capture: true });
  }, [popAllowed, onPopunderConsumed]);

  if (!adsConfig?.adsEnabled || isPremium) return null;

  return (
    <>
      {instantSpec && (
        <ExoClickZone zoneSpec={instantSpec} defaultSuffix="35" classPrefix={prefix} />
      )}
      {interstitialSpec && (
        <ExoClickZone zoneSpec={interstitialSpec} defaultSuffix="38" classPrefix={prefix} />
      )}
      {popAllowed && popSpec && (
        <ExoClickZone zoneSpec={popSpec} defaultSuffix="31" classPrefix={prefix} />
      )}
    </>
  );
}
