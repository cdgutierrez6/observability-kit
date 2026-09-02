// posthog/server.mjs — singleton posthog-node con patron NULL-OBJECT.
//
// La decision no-op se SINGLE-SOURCEA aqui: si PostHog esta deshabilitado (sin
// key / host invalido) O el peer `posthog-node` no esta instalado, devolvemos un
// stub con los mismos metodos (todos no-op). Asi el resto del kit NO ramifica en
// "enabled" en cada call site.
//
// POR QUE import perezoso guardado (no static import): una app que no instala
// posthog-node NO debe crashear al cargar este modulo. `peerDependenciesMeta.
// optional=true` lo permite; un `import 'posthog-node'` estatico lo tumbaria.
// Este es el bug de produccion mas probable si se ignora (env ausente != peer
// ausente).

import { config } from '../config.mjs';
import { safe, warnOnce } from '../internal/safe.mjs';

/** Null-object: misma superficie que el cliente real, todo no-op. */
const NULL_POSTHOG = Object.freeze({
  capture() {},
  identify() {},
  flush() { return Promise.resolve(); },
  shutdown() { return Promise.resolve(); },
  __isNull: true,
});

let clientPromise = null;

async function createServerClient() {
  if (!config.isPostHogEnabled) return NULL_POSTHOG;

  const mod = await safe(() => import('posthog-node'), null);
  if (!mod) {
    warnOnce('posthog-node-missing', 'posthog-node no esta instalado; PostHog server queda no-op. `npm i posthog-node` para habilitarlo.');
    return NULL_POSTHOG;
  }

  return safe(() => {
    const PostHog = mod.PostHog || (mod.default && mod.default.PostHog);
    if (typeof PostHog !== 'function') {
      warnOnce('posthog-node-shape', 'posthog-node no exporta PostHog como se esperaba; queda no-op.');
      return NULL_POSTHOG;
    }
    // flushAt/flushInterval sanos. En serverless recuerda await flush() al final
    // del handler (ver README + examples/route-handler) o los eventos se pierden.
    return new PostHog(config.posthogKey, {
      host: config.posthogHost,
      flushAt: 20,
      flushInterval: 10000,
    });
  }, NULL_POSTHOG);
}

/**
 * Devuelve el singleton posthog-node (o el null-object). Cachea la PROMESA para
 * no reimportar/reinstanciar. El import perezoso hace esta funcion async.
 * @returns {Promise<{capture:Function, identify:Function, flush:Function, shutdown:Function}>}
 */
export function getPostHogServer() {
  if (!clientPromise) clientPromise = createServerClient();
  return clientPromise;
}

/**
 * Cierra el cliente (drena eventos). Llamar en graceful shutdown de un server
 * de larga vida; en serverless usa flush() por request. No-op si esta apagado.
 */
export async function shutdownPostHogServer() {
  const client = await getPostHogServer();
  return safe(() => client.shutdown(), undefined);
}

// --- Test seams (solo para tests; no usar en produccion) -----------------
/** Inyecta un cliente fake (o null-object si se omite) saltando el gate enabled. */
export function __setServerClientForTests(fake) {
  clientPromise = Promise.resolve(fake || NULL_POSTHOG);
}
/** Descarta el singleton para forzar recreacion en el proximo get. */
export function __resetServerForTests() {
  clientPromise = null;
}
export { NULL_POSTHOG as __NULL_POSTHOG };
