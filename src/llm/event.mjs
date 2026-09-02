// event.mjs — construye el evento $ai_generation de PostHog. PURO, offline.
//
// Extraido a proposito del wrapper: la FORMA del evento es un invariante fragil
// (nombres $ai_* exactos, tipos, unidades) y aqui se puede probar como unidad
// sin red. El wrapper (trackClaude) queda delgado.
//
// ORDEN CRITICO de seguridad: los numeros (tokens/costo/latencia/ids) se
// ensamblan desde inputs TIPADOS y NO se pasan por el scrubber de strings. SOLO
// el CONTENIDO ($ai_input / $ai_output_choices) se scrubbea, y solo si
// captureContent. Los campos de costo/contenido se OMITEN por completo (no null)
// cuando no aplican, para no ensuciar el esquema.

import { scrub, sanitizeDistinctId } from '../scrub.mjs';
import { computeCost } from './cost.mjs';

const PROVIDER = 'anthropic';

function toSeconds(latencyMs) {
  const ms = typeof latencyMs === 'number' && Number.isFinite(latencyMs) ? latencyMs : 0;
  return ms / 1000;
}

function intOr0(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0;
}

/**
 * Arma el evento $ai_generation.
 *
 * @param {object} a
 * @param {string} a.model                 id resuelto (resp.model o params.model)
 * @param {object} [a.usage]               { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens }
 * @param {number} [a.latencyMs]
 * @param {'ok'|'error'|'refusal'} a.outcome
 * @param {string|null} [a.stopReason]
 * @param {string|null} [a.refusalCategory]
 * @param {number} [a.httpStatus]
 * @param {string|null} [a.error]          mensaje de error (se scrubbea aqui)
 * @param {string} [a.traceId]
 * @param {string} [a.generationId]
 * @param {string} [a.parentId]
 * @param {string} [a.spanName]
 * @param {string} [a.distinctId]
 * @param {boolean} [a.stream=false]
 * @param {number} [a.maxTokens]
 * @param {number} [a.temperature]
 * @param {string} [a.baseUrl]
 * @param {any} [a.input]                  mensajes de entrada (solo si captureContent)
 * @param {any} [a.output]                 content de la respuesta (solo si captureContent)
 * @param {boolean} [a.captureContent=false]
 * @param {boolean} [a.flagged=false]
 * @param {any} [a.qualitySignal]
 * @param {object} [a.properties]          props extra de negocio (se scrubbean)
 * @param {'standard'|'batch'} [a.tier]
 * @returns {{ event:string, distinctId:string, properties:object, cost:object }}
 */
export function buildGenerationEvent(a = {}) {
  const usage = a.usage || {};
  const outcome = a.outcome === 'error' || a.outcome === 'refusal' ? a.outcome : 'ok';

  const cost = computeCost({
    model: a.model,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadInputTokens: usage.cache_read_input_tokens,
    cacheCreationInputTokens: usage.cache_creation_input_tokens,
    cacheWriteTtl: a.cacheWriteTtl,
    tier: a.tier,
  });

  const properties = {
    // --- identidad / agrupacion ---
    $ai_trace_id: a.traceId,
    $ai_span_id: a.generationId,
    $ai_span_name: a.spanName,
    $ai_provider: PROVIDER,
    $ai_model: a.model,
    // --- tokens (disjuntos; numeros tipados, NO scrubbeados) ---
    $ai_input_tokens: intOr0(usage.input_tokens),
    $ai_output_tokens: intOr0(usage.output_tokens),
    $ai_cache_read_input_tokens: intOr0(usage.cache_read_input_tokens),
    $ai_cache_creation_input_tokens: intOr0(usage.cache_creation_input_tokens),
    // --- latencia / estado ---
    $ai_latency: toSeconds(a.latencyMs),
    $ai_http_status: typeof a.httpStatus === 'number' ? a.httpStatus : (outcome === 'error' ? 500 : 200),
    $ai_is_error: outcome === 'error',
    $ai_stream: !!a.stream,
    // --- parametros de la request (utiles para segmentar) ---
    $ai_max_tokens: a.maxTokens,
    $ai_temperature: a.temperature,
    // --- props propias del kit (namespaced obs_ para no chocar con $ai_) ---
    obs_outcome: outcome,
    obs_stop_reason: a.stopReason == null ? null : a.stopReason,
    obs_flagged: !!a.flagged,
  };

  if (a.parentId) properties.$ai_parent_id = a.parentId;
  if (a.baseUrl) properties.$ai_base_url = a.baseUrl;
  if (outcome === 'refusal' && a.refusalCategory) properties.obs_refusal_category = a.refusalCategory;
  if (a.qualitySignal !== undefined) properties.obs_quality_signal = a.qualitySignal;

  // Costo: se OMITE por completo si el modelo es desconocido (no $0 falso).
  if (cost.known) {
    properties.$ai_total_cost_usd = cost.usd;
    properties.$ai_input_cost_usd = cost.inputUsd;
    properties.$ai_output_cost_usd = cost.outputUsd;
  }

  // Error: solo en fallo, y scrubbeado (los errores del SDK pueden traer el body).
  if (outcome === 'error' && a.error != null) {
    properties.$ai_error = scrub(String(a.error));
  }

  // Contenido: OFF por defecto. Solo con captureContent, y SIEMPRE scrubbeado.
  // Se omiten las claves por completo cuando no se capturan.
  if (a.captureContent) {
    if (a.input !== undefined) properties.$ai_input = scrub(a.input);
    if (a.output !== undefined) properties.$ai_output_choices = scrub(a.output);
  }

  // Props extra de negocio: scrubbeadas. Numeros pasan intactos. CRITICO: NO
  // pueden pisar los campos canonicos del kit — ni por colision (obs_outcome que
  // corrompe el loop de evals) ni reintroduciendo el namespace reservado
  // ($ai_input con contenido OFF). Los canonicos SIEMPRE ganan.
  if (a.properties && typeof a.properties === 'object') {
    const business = scrub(a.properties);
    for (const key of Object.keys(business)) {
      if (key.startsWith('$ai_') || key.startsWith('obs_')) continue; // namespace reservado del kit
      if (key in properties) continue; // no pisar un canonico ya puesto
      properties[key] = business[key];
    }
  }

  return {
    event: '$ai_generation',
    distinctId: sanitizeDistinctId(a.distinctId),
    properties,
    cost,
  };
}
