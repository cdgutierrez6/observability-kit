// posthog/client.mjs — init del browser (posthog-js), CONSENT-AWARE.
//
// Defaults conservadores de privacidad (capa A: no recolectar):
//   - autocapture OFF        (no captura clicks/inputs automaticamente)
//   - session recording OFF  (sin grabacion de sesion)
//   - person_profiles: 'identified_only' (no crea perfiles anonimos)
//   - opt_out por defecto: NO envia nada hasta que el usuario consienta.
//
// Devuelve un NULL-OBJECT (stub) si PostHog esta apagado o falta posthog-js, para
// que el codigo de UI no tenga que ramificar. Import perezoso y guardado.

import { config } from '../config.mjs';
import { safe, warnOnce } from '../internal/safe.mjs';

const NULL_BROWSER = Object.freeze({
  capture() {},
  identify() {},
  opt_in_capturing() {},
  opt_out_capturing() {},
  reset() {},
  __isNull: true,
});

let instance = null;

/**
 * Inicializa (una vez) y devuelve el cliente posthog-js del navegador, o un
 * stub no-op. Arranca en opt-out: llama a client.opt_in_capturing() SOLO tras
 * obtener consentimiento explicito del usuario (ver examples/posthog-provider).
 * @returns {Promise<object>}
 */
export async function getPostHogBrowser() {
  if (instance) return instance;
  if (!config.isPostHogEnabled) { instance = NULL_BROWSER; return instance; }
  if (typeof window === 'undefined') { instance = NULL_BROWSER; return instance; }

  const mod = await safe(() => import('posthog-js'), null);
  const posthog = mod && (mod.default || mod);
  if (!posthog || typeof posthog.init !== 'function') {
    warnOnce('posthog-js-missing', 'posthog-js no esta instalado; PostHog browser queda no-op.');
    instance = NULL_BROWSER;
    return instance;
  }

  instance = safe(() => {
    posthog.init(config.posthogKey, {
      api_host: config.posthogHost,
      autocapture: false,
      capture_pageview: false,
      disable_session_recording: true,
      person_profiles: 'identified_only',
      opt_out_capturing_by_default: true,
      // No persistir cookies de tracking hasta consentir.
      persistence: 'memory',
    });
    return posthog;
  }, NULL_BROWSER);

  return instance;
}

/** Test seam. */
export function __resetBrowserForTests() { instance = null; }
export { NULL_BROWSER as __NULL_BROWSER };
