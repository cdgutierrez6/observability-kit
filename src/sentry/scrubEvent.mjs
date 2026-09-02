// sentry/scrubEvent.mjs — redacta un evento Sentry antes de enviarlo.
//
// POR QUE vive en el kit (codigo testeado) y no en el template: Sentry exige
// archivos de config en la RAIZ del app (copy-paste). Si el beforeSend copiado
// reimplementara el scrubbing, un dev podria editarlo/romperlo y perder la
// redaccion EN SILENCIO. Aqui el invariante sobrevive al copy-paste: el template
// solo hace `beforeSend: (e) => scrubSentryEvent(e)`.
//
// Fail-closed por campo: si scrub fallara en un campo (no deberia: scrub es
// robusto a ciclos/profundidad), ese campo se redacta en vez de filtrarse.

import { scrub } from '../scrub.mjs';
import { safe } from '../internal/safe.mjs';

// Ubicaciones de un evento Sentry que suelen cargar PII/secretos. Incluye
// `spans`/`transaction` (eventos de transaction via beforeSendTransaction: los
// spans llevan db.statement con SQL+PII y http.url con ?token=) y `logentry`
// (mensajes de captureMessage). Sin estos, el tracing filtraba POR DEFECTO.
const FIELDS = [
  'request', 'extra', 'contexts', 'breadcrumbs', 'user', 'message', 'exception',
  'tags', 'spans', 'transaction', 'logentry',
];

/**
 * Devuelve una copia del evento con las zonas sensibles scrubbeadas y la
 * estructura intacta. Seguro de usar como `beforeSend`/`beforeSendTransaction`.
 * @param {object|null} event
 * @returns {object|null}
 */
export function scrubSentryEvent(event) {
  if (!event || typeof event !== 'object') return event;
  const out = { ...event };
  for (const field of FIELDS) {
    if (out[field] === undefined) continue;
    // fallback [REDACTED]: ante un fallo de scrub, redactar (nunca filtrar).
    out[field] = safe(() => scrub(out[field]), '[REDACTED]');
  }
  return out;
}

export default scrubSentryEvent;
