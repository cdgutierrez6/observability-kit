// flagRecord.mjs — cierra el loop hacia claude-evals SIN juzgar.
//
// El kit EMITE la senal, NO la juzga (juzgar es de llm-judge / claude-evals; no
// duplicar). Una generacion con outcome error/refusal o marcada `flagged` por el
// app (desde su propia heuristica o su llm-judge) se transporta aqui como
// CANDIDATO-A-CASO de claude-evals: prompt/output scrubbeados + tokens/costo +
// razon + ids + timestamp con ms + que modelo la produjo.
//
// buildFlagRecord es PURO (scrub). writeFlagRecord es el UNICO efecto (append
// JSONL), offline y envuelto en safe -> nunca lanza.

import { scrub } from '../scrub.mjs';
import { safe } from '../internal/safe.mjs';

/**
 * Da forma de candidato-a-caso. PURO. Prompt/output SIEMPRE scrubbeados aqui
 * (el sink en disco es sensible aunque redactado).
 * @param {object} a
 * @param {'ok'|'error'|'refusal'} a.outcome
 * @param {string} a.model
 * @param {object} [a.usage]
 * @param {object} [a.cost]
 * @param {any} [a.input]
 * @param {any} [a.output]
 * @param {string} [a.reason] razon del flag (p.ej. 'error', 'refusal', 'low_quality')
 * @param {any} [a.qualitySignal]
 * @param {object} [a.meta] ids sueltos (traceId, generationId, spanName, distinctId)
 * @returns {object}
 */
export function buildFlagRecord(a = {}) {
  const meta = a.meta || {};
  const usage = a.usage || {};
  return {
    ts: new Date().toISOString(), // ISO con milisegundos (convencion claude-evals)
    reason: a.reason || a.outcome || 'flagged',
    outcome: a.outcome || 'flagged',
    model: a.model || null,
    // que produjo la generacion (para no correlacionar puntos ciegos si el mismo
    // modelo genera y luego juzga los flagged; el juez decide aparte).
    produced_by: a.model || null,
    trace_id: meta.traceId || null,
    generation_id: meta.generationId || null,
    span_name: meta.spanName || null,
    distinct_id: meta.distinctId || null,
    quality_signal: a.qualitySignal !== undefined ? a.qualitySignal : null,
    tokens: {
      input: usage.input_tokens ?? null,
      output: usage.output_tokens ?? null,
      cache_read: usage.cache_read_input_tokens ?? null,
      cache_creation: usage.cache_creation_input_tokens ?? null,
    },
    cost_usd: a.cost && a.cost.known ? a.cost.usd : null,
    // Contenido scrubbeado: es el material candidato a volverse caso dorado.
    input: a.input !== undefined ? scrub(a.input) : null,
    output: a.output !== undefined ? scrub(a.output) : null,
  };
}

/**
 * Anexa un record al sink JSONL en `dir`. UNICO efecto. Offline. No-op y sin
 * throw si `dir` es vacio o algo falla.
 * @param {object} record
 * @param {string} dir directorio sink (OBS_FLAGGED_DIR)
 * @returns {Promise<void>}
 */
export function writeFlagRecord(record, dir) {
  return safe(async () => {
    if (!dir || typeof dir !== 'string') return;
    if (!record || typeof record !== 'object') return;
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'flagged.jsonl');
    await fs.appendFile(file, JSON.stringify(record) + '\n', 'utf8');
  }, undefined);
}
