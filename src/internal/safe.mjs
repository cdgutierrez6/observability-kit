// safe.mjs — mecanismo de ENFORCEMENT del invariante no-op (#1).
//
// La telemetria es un efecto secundario: JAMAS debe propagar una excepcion
// hacia el codigo de negocio que la invoca. En vez de repetir try/catch en
// cada call site (que se olvida con el tiempo), TODO path de emision se envuelve
// aqui. Si el modelo de amenaza es "un dev agrega un capture y olvida el
// try/catch", este modulo es la defensa estructural.

import { config } from '../config.mjs';

const warnedKeys = new Set();

function report(err) {
  // Solo ruido si el operador lo pidio (OBS_DEBUG). En silencio por defecto:
  // un fallo de telemetria no debe ensuciar los logs de la app.
  if (!config.debug) return;
  // eslint-disable-next-line no-console
  console.warn('[observability-kit] error de telemetria (tragado):', err && err.message ? err.message : err);
}

/**
 * Ejecuta `fn` y traga cualquier excepcion, devolviendo `fallback`. Soporta fn
 * sincrona o que devuelva una promesa (una rejection tambien se traga). El
 * error solo se reporta si OBS_DEBUG esta activo.
 *
 * @template T
 * @param {() => T} fn
 * @param {T} [fallback]
 * @returns {T}
 */
export function safe(fn, fallback) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(
        (v) => v,
        (err) => { report(err); return fallback; },
      );
    }
    return result;
  } catch (err) {
    report(err);
    return fallback;
  }
}

/**
 * Emite un warn UNA sola vez por `key` (evita spamear en un loop). Solo cuando
 * OBS_DEBUG esta activo. Util para "peer dep ausente" / "host invalido".
 * @param {string} key
 * @param {string} msg
 */
export function warnOnce(key, msg) {
  if (warnedKeys.has(key)) return;
  warnedKeys.add(key);
  if (!config.debug) return;
  // eslint-disable-next-line no-console
  console.warn(`[observability-kit] ${msg}`);
}

/** Test seam: limpia el registro de warnOnce entre tests. */
export function __resetWarnOnceForTests() {
  warnedKeys.clear();
}
