'use client';

import { useEffect, useRef, useState } from 'react';

export function splitZoneSpec(spec, defaultClass) {
  const raw = String(spec || '').trim();
  if (!raw) return null;
  const parts = raw.split('|');
  if (parts.length === 3) {
    const [host, mid, id] = parts;
    if (!id) return null;
    if (mid === 'pop') {
      return { host: host === 'pemsrv' ? 'pemsrv' : 'magsrv', mode: 'pop', className: defaultClass, zoneId: id };
    }
    return { host: host === 'pemsrv' ? 'pemsrv' : 'magsrv', mode: 'ins', className: mid || defaultClass, zoneId: id };
  }
  if (parts.length === 2) {
    const [cls, id] = parts;
    if (!id) return null;
    return { host: 'magsrv', mode: 'ins', className: cls || defaultClass, zoneId: id };
  }
  return { host: 'magsrv', mode: 'ins', className: defaultClass, zoneId: raw };
}

function ensureExoScriptLoaded(host = 'magsrv') {
  if (typeof window === 'undefined') return;
  const safeHost = host === 'pemsrv' ? 'a.pemsrv.com' : 'a.magsrv.com';
  const elId = host === 'pemsrv' ? 'exoclick-adprovider-pemsrv-js' : 'exoclick-adprovider-js';
  if (!document.getElementById(elId)) {
    const sc = document.createElement('script');
    sc.id = elId;
    sc.async = true;
    sc.type = 'application/javascript';
    sc.src = `https://${safeHost}/ad-provider.js`;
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
 * Automatically picks a.magsrv.com vs a.pemsrv.com ad-provider.js based on zone spec.
 */
export function ExoClickZone({ zoneSpec, defaultSuffix = '2', classPrefix = 'eas6a97888e', label = '', style = {} }) {
  const hostRef = useRef(null);
  const parsed = splitZoneSpec(zoneSpec, `${classPrefix}${defaultSuffix}`);

  useEffect(() => {
    if (!parsed || parsed.mode === 'pop' || !hostRef.current) return;
    ensureExoScriptLoaded(parsed.host);
    hostRef.current.innerHTML = '';
    const ins = document.createElement('ins');
    ins.className = parsed.className;
    ins.setAttribute('data-zoneid', parsed.zoneId);
    hostRef.current.appendChild(ins);

    try {
      (window.AdProvider = window.AdProvider || []).push({ serve: {} });
    } catch {}
  }, [parsed?.host, parsed?.mode, parsed?.className, parsed?.zoneId]);

  if (!parsed || parsed.mode === 'pop') return null;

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
      <div ref={hostRef} style={{ width: '100%', maxWidth: '100%', minHeight: 50, overflow: 'hidden', display: 'flex', justifyContent: 'center', alignItems: 'center' }} />
    </div>
  );
}

/**
 * Manages global ExoClick overlays on Watch Page for non-VIP users:
 * - Instant Message (Desktop / Mobile)
 * - In-Page Push (Desktop + Mobile + iOS)
 * - Fullpage Interstitial (Desktop / Mobile separated so layouts never clash)
 * - Popunder (1x per cooldown window, supports both a.pemsrv.com popMagic/popunder1000.js and standard <ins>)
 * - Optional 2nd Ad Network script (e.g. Adsterra Social Bar)
 */
export function ExoClickGlobalOverlays({ adsConfig, isPremium, popunderArmed = false, onPopunderConsumed }) {
  const isMobile = useIsMobileViewport();
  const [popAllowed, setPopAllowed] = useState(false);

  const prefix = adsConfig?.exoClassPrefix || 'eas6a97888e';
  const instantSpec = isMobile
    ? (adsConfig?.mobileInstantMsgZoneId || '')
    : (adsConfig?.webInstantMsgZoneId || '');
  const interstitialSpec = isMobile
    ? (adsConfig?.mobileInterstitialZoneId || '')
    : (adsConfig?.webInterstitialZoneId || '');
  const inPagePushSpec = adsConfig?.inPagePushZoneId || '';
  const popSpec = isMobile
    ? (adsConfig?.mobilePopunderZoneId || adsConfig?.webPopunderZoneId)
    : (adsConfig?.webPopunderZoneId || adsConfig?.mobilePopunderZoneId);

  const parsedPop = splitZoneSpec(popSpec, `${prefix}31`);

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
      setPopAllowed(Date.now() - lastPop >= cooldownMs);
    } catch {
      setPopAllowed(true);
    }
  }, [adsConfig?.adsEnabled, adsConfig?.popunderCooldownHours, isPremium, popSpec, popunderArmed]);

  // Inject ExoClick popunder1000.js when pemsrv/magsrv pop mode is armed
  useEffect(() => {
    if (!popAllowed || !parsedPop || parsedPop.mode !== 'pop') return;
    const adsHost = parsedPop.host === 'pemsrv' ? 'a.pemsrv.com' : 'a.magsrv.com';
    const synHost = parsedPop.host === 'pemsrv' ? 's.pemsrv.com' : 's.magsrv.com';
    const freqMin = Math.max(30, Math.round((Number(adsConfig?.popunderCooldownHours) || 2) * 60));

    if (!document.getElementById('popmagicldr')) {
      const sc = document.createElement('script');
      sc.id = 'popmagicldr';
      sc.type = 'application/javascript';
      sc.async = true;
      sc.src = `https://${adsHost}/popunder1000.js`;
      sc.setAttribute('data-msg-idzone', parsedPop.zoneId);
      sc.setAttribute('data-msg-frequency_period', String(freqMin));
      sc.setAttribute('data-msg-frequency_count', '1');
      sc.setAttribute('data-msg-trigger_method', '1');
      sc.setAttribute('data-msg-new_tab', 'true');
      sc.setAttribute('data-msg-capping_enabled', 'true');
      sc.setAttribute('data-msg-chrome_enabled', 'true');
      sc.setAttribute('data-msg-syndication_host', synHost);
      document.body.appendChild(sc);
    }
  }, [popAllowed, parsedPop?.host, parsedPop?.mode, parsedPop?.zoneId, adsConfig?.popunderCooldownHours]);

  // Mark popunder consumed on first click after arming (and fallback open direct ExoClick pop URL if hosted popunder1000.js didn't fire)
  useEffect(() => {
    if (!popAllowed || !parsedPop) return;
    const handleFirstClick = () => {
      try {
        localStorage.setItem('fz_last_pop_ts', String(Date.now()));
      } catch {}
      if (parsedPop.mode === 'pop' && typeof window.msgJsPop101 === 'undefined') {
        const synHost = parsedPop.host === 'pemsrv' ? 's.pemsrv.com' : 's.magsrv.com';
        const popUrl = `https://${synHost}/v1/link.php?idzone=${encodeURIComponent(parsedPop.zoneId)}&type=8&p=${encodeURIComponent(window.location.href)}&cb=${Math.floor(1e9 * Math.random())}`;
        try { window.open(popUrl, '_blank', 'noopener'); } catch {}
      }
      setTimeout(() => {
        setPopAllowed(false);
        onPopunderConsumed?.();
      }, 400);
    };
    window.addEventListener('click', handleFirstClick, { once: true, capture: true });
    return () => window.removeEventListener('click', handleFirstClick, { capture: true });
  }, [popAllowed, parsedPop?.host, parsedPop?.mode, parsedPop?.zoneId, onPopunderConsumed]);

  if (!adsConfig?.adsEnabled || isPremium) return null;

  return (
    <>
      {instantSpec && (
        <ExoClickZone zoneSpec={instantSpec} defaultSuffix="6" classPrefix={prefix} />
      )}
      {inPagePushSpec && (
        <ExoClickZone zoneSpec={inPagePushSpec} defaultSuffix="42" classPrefix={prefix} />
      )}
      {interstitialSpec && (
        <ExoClickZone zoneSpec={interstitialSpec} defaultSuffix="35" classPrefix={prefix} />
      )}
      {popAllowed && popSpec && parsedPop?.mode !== 'pop' && (
        <ExoClickZone zoneSpec={popSpec} defaultSuffix="31" classPrefix={prefix} />
      )}
    </>
  );
}
