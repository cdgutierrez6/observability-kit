// emitGeneration.mjs — emisor compartido por trackClaude y trackClaudeStream.
//
// DRY (REGLA #9): la ruta "armar evento + costo + capturar a PostHog + escribir
// flagRecord" es identica para streaming y no-streaming; solo cambia como se
// obtiene el mensaje final. Este modulo interno concentra esa ruta. No es parte
// de la superficie publica (index.mjs no lo re-exporta).
//
// Todo aqui es efecto de telemetria: el LLAMADOR lo envuelve en safe() para que
// nunca lance hacia el codigo de negocio.

import { config } from '../config.mjs';
import { buildGenerationEvent } from './event.mjs';
import { capture } from '../posthog/capture.mjs';
import { buildFlagRecord, writeFlagRecord } from './flagRecord.mjs';

/**
 * Mapea stop_reason a outcome. `refusal` (HTTP 200) es una senal clave para
 * claude-evals; `error` lo setea el caller cuando la llamada rechazo.
 * @param {string|null|undefined} stopReason
 * @returns {'ok'|'refusal'}
 */
export function outcomeFromStopReason(stopReason) {
  return stopReason === 'refusal' ? 'refusal' : 'ok';
}

/**
 * Extrae usage/model/stop_reason de un mensaje Anthropic (o usa options.extractUsage).
 * @param {object} message
 * @param {object} options
 */
export function readMessage(message, options = {}) {
  if (typeof options.extractUsage === 'function') {
    const custom = options.extractUsage(message) || {};
    return {
      usage: custom.usage || {},
      model: custom.model || options.model,
      stopReason: custom.stopReason ?? (message && message.stop_reason) ?? null,
      refusalCategory: custom.refusalCategory
        ?? (message && message.stop_details && message.stop_details.category) ?? null,
      content: custom.content ?? (message && message.content),
    };
  }
  return {
    usage: (message && message.usage) || {},
    model: (message && message.model) || options.model,
    stopReason: (message && message.stop_reason) ?? null,
    refusalCategory: (message && message.stop_details && message.stop_details.category) ?? null,
    content: message && message.content,
  };
}

/**
 * Arma y emite un evento $ai_generation y, si corresponde, escribe un flagRecord.
 * @param {object} a
 * @param {object} a.params        request original (para model/max_tokens/temp/messages)
 * @param {object} a.options       meta del wrapper
 * @param {object} a.usage
 * @param {string} a.model
 * @param {number} a.latencyMs
 * @param {'ok'|'error'|'refusal'} a.outcome
 * @param {string|null} [a.stopReason]
 * @param {string|null} [a.refusalCategory]
 * @param {number} [a.httpStatus]
 * @param {string|null} [a.error]
 * @param {any} [a.content]         content de la respuesta (para captura opt-in)
 * @param {boolean} [a.stream]
 * @returns {Promise<void>}
 */
export async function emitGeneration(a) {
  const { params = {}, options = {} } = a;
  const captureContent = options.captureContent !== undefined
    ? !!options.captureContent
    : config.captureContentDefault;

  const built = buildGenerationEvent({
    model: a.model,
    usage: a.usage,
    latencyMs: a.latencyMs,
    outcome: a.outcome,
    stopReason: a.stopReason,
    refusalCategory: a.refusalCategory,
    httpStatus: a.httpStatus,
    error: a.error,
    traceId: options.traceId,
    generationId: options.generationId,
    parentId: options.parentId,
    spanName: options.spanName,
    distinctId: options.distinctId,
    stream: a.stream,
    maxTokens: params.max_tokens,
    temperature: params.temperature,
    baseUrl: options.baseUrl,
    input: params.messages,
    output: a.content,
    captureContent,
    flagged: !!options.flagged,
    qualitySignal: options.qualitySignal,
    properties: options.properties,
    tier: options.tier,
  });

  await capture({ event: built.event, distinctId: built.distinctId, properties: built.properties });

  // Loop hacia claude-evals: error/refusal o flagged explicito -> sink JSONL.
  const shouldFlag = a.outcome !== 'ok' || !!options.flagged;
  if (shouldFlag) {
    const record = buildFlagRecord({
      outcome: a.outcome,
      reason: a.outcome !== 'ok' ? a.outcome : 'flagged',
      model: a.model,
      usage: a.usage,
      cost: built.cost,
      input: params.messages,
      output: a.content,
      qualitySignal: options.qualitySignal,
      meta: {
        traceId: options.traceId,
        generationId: options.generationId,
        spanName: options.spanName,
        distinctId: options.distinctId,
      },
    });
    await writeFlagRecord(record, options.flaggedDir || config.flaggedDir);
  }
}
