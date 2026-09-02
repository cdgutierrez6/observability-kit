// posthog/capture.mjs — unico punto por el que salen props de producto a PostHog.
//
// Belt & suspenders: SIEMPRE pasa las props por el scrubber antes de entregarlas
// al cliente (real o stub). Los numeros pasan intactos (scrub solo transforma
// strings); esto protege incluso a quien llame capture() directo con props
// arbitrarias. Envuelto en safe() -> nunca lanza hacia el llamador.
//
// Inyecta $process_person_profile:false: los eventos de BACKEND no deben crear
// ni actualizar perfiles de persona (evita explosion de perfiles y PII en ellos).

import { scrub, sanitizeDistinctId } from '../scrub.mjs';
import { safe } from '../internal/safe.mjs';
import { getPostHogServer } from './server.mjs';

/**
 * Emite un evento a PostHog (server). No-op y sin throw si esta deshabilitado.
 * @param {object} args
 * @param {string} args.event
 * @param {string} [args.distinctId] NUNCA un email; usa un id opaco/hasheado.
 * @param {object} [args.properties]
 * @returns {Promise<void>}
 */
export function capture({ event, distinctId, properties } = {}) {
  return safe(async () => {
    if (typeof event !== 'string' || event === '') return;
    const client = await getPostHogServer();
    const scrubbed = scrub(properties || {});
    client.capture({
      distinctId: sanitizeDistinctId(distinctId), // email/PII -> 'anonymous', nunca verbatim
      event,
      properties: { ...scrubbed, $process_person_profile: false },
    });
  }, undefined);
}
