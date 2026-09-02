// config.mjs — COMPOSITION ROOT y fuente unica de verdad del entorno.
//
// POR QUE fail-soft (no fail-fast): el backend-senior manda fail-fast en
// secrets/config, pero una capa de OBSERVABILIDAD tiene el requisito opuesto
// e innegociable (principio #1): jamas debe tumbar la app que instrumenta. Una
// config invalida apaga ESE backend y sigue; nunca lanza. Es una desviacion
// consciente y acotada del default, justificada por el rol del modulo.
//
// POR QUE un objeto vivo y no `export const X = ...`: las factories y wrappers
// leen `config.isPostHogEnabled` en tiempo de LLAMADA, y los tests necesitan
// recargar el entorno sin recargar el grafo de modulos. Mutar los campos del
// mismo objeto (en vez de reasignar el binding exportado) mantiene una sola
// fuente de verdad viva para todos los consumidores.

const TRUTHY = new Set(['1', 'true', 'on', 'yes', 'redacted']);

function isTruthy(raw) {
  return typeof raw === 'string' && TRUTHY.has(raw.trim().toLowerCase());
}

// Un host solo habilita PostHog si es una URL http(s) valida. Malformado ->
// apaga PostHog (no crashea). Se valida aqui, la unica fuente de verdad.
function validHttpUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.toString().replace(/\/$/, '') : null;
  } catch {
    return null;
  }
}

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

/**
 * Recarga los campos de `config` desde process.env. Idempotente y sin efectos
 * salvo un warn puntual (guardado por debug) cuando el host de PostHog es
 * invalido pese a haber una key.
 */
function loadInto(target) {
  const env = (typeof process !== 'undefined' && process.env) ? process.env : {};
  // trackClaude corre en server, pero el kit tambien se importa en el browser
  // (posthog-js). En el navegador Next.js solo inyecta las NEXT_PUBLIC_*.
  const isBrowser = typeof window !== 'undefined';
  const debug = isTruthy(env.OBS_DEBUG);

  const sentryDsn = isBrowser
    ? (env.NEXT_PUBLIC_SENTRY_DSN || '')
    : (env.SENTRY_DSN || env.NEXT_PUBLIC_SENTRY_DSN || '');

  const posthogKey = isBrowser
    ? (env.NEXT_PUBLIC_POSTHOG_KEY || '')
    : (env.POSTHOG_KEY || env.NEXT_PUBLIC_POSTHOG_KEY || '');

  const rawHost = (isBrowser ? env.NEXT_PUBLIC_POSTHOG_HOST : env.POSTHOG_HOST)
    || env.NEXT_PUBLIC_POSTHOG_HOST || env.POSTHOG_HOST || DEFAULT_POSTHOG_HOST;
  const posthogHost = validHttpUrl(rawHost) || (rawHost === DEFAULT_POSTHOG_HOST ? DEFAULT_POSTHOG_HOST : null);

  const hostInvalid = posthogKey !== '' && posthogHost === null;
  if (hostInvalid && debug) {
    // Un solo warn de carga; no usamos warnOnce para no crear ciclo safe<->config.
    // eslint-disable-next-line no-console
    console.warn(`[observability-kit] POSTHOG_HOST invalido (${rawHost}); PostHog queda deshabilitado.`);
  }

  target.isBrowser = isBrowser;
  target.debug = debug;
  target.sentryDsn = sentryDsn;
  target.isSentryEnabled = sentryDsn !== '';
  target.posthogKey = posthogKey;
  target.posthogHost = posthogHost;
  // Habilitado solo si hay key Y el host resolvio a algo valido.
  target.isPostHogEnabled = posthogKey !== '' && posthogHost !== null;
  target.captureContentDefault = isTruthy(env.OBS_CAPTURE_CONTENT);
  target.flaggedDir = (env.OBS_FLAGGED_DIR && env.OBS_FLAGGED_DIR.trim()) || '';
}

/**
 * Snapshot vivo de la configuracion. Leer siempre en tiempo de llamada
 * (`config.isPostHogEnabled`), nunca desestructurar al importar.
 * @type {{
 *   isBrowser: boolean, debug: boolean,
 *   sentryDsn: string, isSentryEnabled: boolean,
 *   posthogKey: string, posthogHost: string|null, isPostHogEnabled: boolean,
 *   captureContentDefault: boolean, flaggedDir: string
 * }}
 */
export const config = {};
loadInto(config);

/**
 * Test seam: recarga la config desde el process.env ACTUAL. Solo para tests
 * (permite alternar entornos sin recargar el grafo de modulos). No usar en
 * codigo de produccion.
 */
export function __reloadConfigForTests() {
  loadInto(config);
  return config;
}
