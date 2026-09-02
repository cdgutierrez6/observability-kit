// trackClaude.mjs — WRAPPER delgado sobre una llamada NO-streaming a Claude.
//
// CONTRATO (probado en trackClaude.test.mjs):
//   trackClaude(params, invoke, options?) => Promise<T>  (T = lo que invoke devuelve)
//   - params: el objeto EXACTO que pasas a client.messages.create. Solo se LEE
//     (model, max_tokens, temperature, stream, messages). NUNCA se muta.
//   - invoke: (params) => client.messages.create(params). Inyectar la llamada
//     asi mantiene el cliente/retries/betas/auth del SDK en manos del app, y
//     permite medir latencia y capturar el error real.
//   - options: { traceId, parentId, spanName, distinctId, properties, flagged,
//     qualitySignal, captureContent, extractUsage, flaggedDir, tier, baseUrl }.
//
// INVARIANTES:
//   1. PASSTHROUGH: devuelve el MISMO objeto que resolvio invoke, por referencia,
//      sin clonar ni mutar. La telemetria es un efecto secundario.
//   2. RE-THROW del error de NEGOCIO: si invoke rechaza, se captura a Sentry +
//      se emite un evento is_error (via safe), y se RELANZA el error original
//      (ocultarlo seria mentir sobre fallos). SOLO los errores de la propia
//      telemetria se tragan.
//   3. NO-OP si observabilidad off: si no hay keys, devuelve invoke(params) sin
//      trabajo de timing/scrub/emision.
//   4. Streaming: NO soportado aqui. Si params.stream===true, lanza un error de
//      desarrollador claro apuntando a trackClaudeStream (fallar fuerte en dev es
//      mejor que emitir basura). Esto es una violacion de CONTRATO, no un fallo
//      de telemetria: aplica siempre, tambien con observabilidad off.

// `performance` es global en Node >=16 y en el navegador; NO se importa de
// 'node:perf_hooks' para no arrastrar un builtin node: al bundle del browser via
// el barrel (rompia el build de Next.js en el cliente).
import { config } from '../config.mjs';
import { safe } from '../internal/safe.mjs';
import { captureError } from '../sentry/capture.mjs';
import { emitGeneration, readMessage, outcomeFromStopReason } from './emitGeneration.mjs';

/**
 * @template T
 * @param {object} params  request para client.messages.create (solo lectura)
 * @param {(params: object) => Promise<T>} invoke  ejecuta la llamada
 * @param {object} [options]
 * @returns {Promise<T>}
 */
export async function trackClaude(params, invoke, options = {}) {
  if (typeof invoke !== 'function') {
    throw new TypeError('[observability-kit] trackClaude(params, invoke, options): `invoke` debe ser una funcion () => client.messages.create(params).');
  }
  // Contrato: streaming no va por aqui (falla fuerte, independiente del env).
  if (params && params.stream === true) {
    throw new Error('[observability-kit] trackClaude no soporta requests en streaming. Usa client.messages.stream(...), consume el stream, y llama trackClaudeStream(await stream.finalMessage(), meta). Ver README.');
  }

  // No-op puro: sin observabilidad, cero trabajo, retorno intacto.
  if (!config.isPostHogEnabled && !config.isSentryEnabled) {
    return invoke(params);
  }

  const start = performance.now();
  let result;
  try {
    result = await invoke(params);
  } catch (err) {
    const latencyMs = performance.now() - start;
    // Efectos de telemetria del fallo — todos tragados por safe().
    await safe(() => captureError(err, {
      where: 'trackClaude',
      model: params && params.model,
      spanName: options.spanName,
      traceId: options.traceId,
    }), undefined);
    await safe(() => emitGeneration({
      params: params || {},
      options,
      usage: {},
      model: (params && params.model) || options.model,
      latencyMs,
      outcome: 'error',
      stopReason: null,
      httpStatus: (err && (err.status || err.statusCode)) || 500,
      error: err && (err.message || String(err)),
      content: undefined,
      stream: false,
    }), undefined);
    throw err; // RE-THROW: el error de negocio debe verse.
  }

  const latencyMs = performance.now() - start;
  // Telemetria de exito — nunca lanza hacia el caller.
  await safe(() => {
    const { usage, model, stopReason, refusalCategory, content } = readMessage(result, options);
    return emitGeneration({
      params: params || {},
      options,
      usage,
      model,
      latencyMs,
      outcome: outcomeFromStopReason(stopReason),
      stopReason,
      refusalCategory,
      httpStatus: 200,
      error: null,
      content,
      stream: false,
    });
  }, undefined);

  return result; // PASSTHROUGH: mismo objeto, sin mutar.
}

export default trackClaude;
