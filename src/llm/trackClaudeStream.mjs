// trackClaudeStream.mjs — emisor SOLO-emision para respuestas en streaming.
//
// POR QUE separado de trackClaude: un unico wrapper que intentara manejar tanto
// create() como stream() termina teniendo que "tee"/proxy del stream, lo que
// rompe backpressure, propagacion de errores y el estado de finalMessage(). El
// patron honesto: el app consume el stream con el SDK y, al terminar, nos pasa el
// mensaje final (`await stream.finalMessage()`), que ya trae el usage acumulado
// -> tokens/costo exactos, cero re-consumo del stream.
//
//   const stream = client.messages.stream(params);
//   for await (const evt of stream) { ... }           // el app consume
//   const final = await stream.finalMessage();
//   await trackClaudeStream(final, { model: params.model, params, traceId, ... });
//
// Emite el mismo $ai_generation con $ai_stream:true. NO consume ni toca el stream
// del caller. No-op y sin throw si observabilidad off.

import { config } from '../config.mjs';
import { safe } from '../internal/safe.mjs';
import { emitGeneration, readMessage, outcomeFromStopReason } from './emitGeneration.mjs';

/**
 * @param {object} finalMessage  el resultado de await stream.finalMessage()
 * @param {object} [options] { model, params, traceId, generationId, parentId,
 *   spanName, distinctId, properties, flagged, qualitySignal, captureContent,
 *   latencyMs, extractUsage, flaggedDir, tier, baseUrl }
 * @returns {Promise<void>}
 */
export function trackClaudeStream(finalMessage, options = {}) {
  if (!config.isPostHogEnabled && !config.isSentryEnabled) return Promise.resolve();
  return safe(() => {
    const params = options.params || {};
    const { usage, model, stopReason, refusalCategory, content } = readMessage(finalMessage, options);
    return emitGeneration({
      params,
      options,
      usage,
      model,
      latencyMs: typeof options.latencyMs === 'number' ? options.latencyMs : 0,
      outcome: outcomeFromStopReason(stopReason),
      stopReason,
      refusalCategory,
      httpStatus: 200,
      error: null,
      content,
      stream: true,
    });
  }, undefined);
}

export default trackClaudeStream;
