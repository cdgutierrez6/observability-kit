// sentry/capture.mjs — helper para reportar errores a Sentry desde el kit.
//
// Import perezoso de @sentry/nextjs (peer opcional): el kit no debe crashear si
// Sentry no esta instalado. Sentry en Next.js es un singleton inicializado por
// los archivos de instrumentacion del app; importarlo aqui obtiene esa misma
// instancia ya configurada (con su beforeSend -> scrubSentryEvent). El contexto
// extra que adjuntamos se scrubbea igual, por si acaso.

import { config } from '../config.mjs';
import { scrub } from '../scrub.mjs';
import { safe, warnOnce } from '../internal/safe.mjs';

/**
 * Reporta un error a Sentry con contexto scrubbeado. No-op y sin throw si Sentry
 * esta apagado o el peer no esta instalado.
 * @param {unknown} err
 * @param {object} [ctx] contexto extra (se scrubbea)
 * @returns {Promise<void>}
 */
export function captureError(err, ctx = {}) {
  return safe(async () => {
    if (!config.isSentryEnabled) return;
    if (injectedForTests) { injectedForTests.captureException(err, { extra: scrub(ctx) }); return; }
    const mod = await safe(() => import('@sentry/nextjs'), null);
    const Sentry = mod && (mod.default || mod);
    if (!Sentry || typeof Sentry.captureException !== 'function') {
      warnOnce('sentry-missing', '@sentry/nextjs no esta instalado; captura de errores queda no-op.');
      return;
    }
    Sentry.captureException(err, { extra: scrub(ctx) });
  }, undefined);
}

// --- Test seam ------------------------------------------------------------
let injectedForTests = null;
/** Inyecta un fake de Sentry ({ captureException }) para tests. */
export function __setSentryForTests(fake) { injectedForTests = fake; }
export function __resetSentryForTests() { injectedForTests = null; }
