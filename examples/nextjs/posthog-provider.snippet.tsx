// EJEMPLO — Provider client-side de PostHog, consent-aware.
// Copia a p.ej. app/providers/PostHogProvider.tsx y ajusta el banner a tu app.
//
// Arranca en OPT-OUT (el kit inicializa posthog-js con opt_out_capturing_by_default:
// true). Solo llamamos opt_in_capturing() DESPUES de que el usuario acepte. Un
// banner que declina lo no-esencial por defecto respeta Ley 1581 (CO) / GDPR.

'use client';

import { useEffect, useState } from 'react';
import { getPostHogBrowser } from '@cristian/observability-kit';

const CONSENT_KEY = 'analytics_consent'; // 'granted' | 'denied'

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  const [consent, setConsent] = useState<string | null>(null);

  useEffect(() => {
    // Lee el consentimiento previo (si lo hubo).
    try {
      setConsent(localStorage.getItem(CONSENT_KEY));
    } catch {
      setConsent(null);
    }
  }, []);

  useEffect(() => {
    if (consent !== 'granted') return;
    let cancelled = false;
    // Inicializa (perezoso) y activa la captura SOLO tras consentir.
    getPostHogBrowser().then((ph) => {
      if (!cancelled) ph.opt_in_capturing();
    });
    return () => { cancelled = true; };
  }, [consent]);

  function accept() {
    try { localStorage.setItem(CONSENT_KEY, 'granted'); } catch { /* no-op */ }
    setConsent('granted');
  }
  function decline() {
    try { localStorage.setItem(CONSENT_KEY, 'denied'); } catch { /* no-op */ }
    setConsent('denied');
  }

  return (
    <>
      {children}
      {consent === null && (
        <div role="dialog" aria-label="Consentimiento de analitica">
          <p>Usamos analitica para mejorar el producto. ¿Nos permites medir tu uso?</p>
          <button onClick={decline}>Solo lo esencial</button>
          <button onClick={accept}>Aceptar</button>
        </div>
      )}
    </>
  );
}
