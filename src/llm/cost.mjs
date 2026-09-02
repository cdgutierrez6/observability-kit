// cost.mjs — calculo de costo USD de una llamada Claude. PURO, offline.
//
// FUENTE UNICA de precios (REGLA #9): la tabla PRICING y los MULTIPLIERS de
// cache viven aqui y solo aqui. Actualizar precios = editar un solo punto.
// Snapshot tomado de la skill claude-api (cache 2026-06-24). Los multiplicadores
// de cache/batch son ratios publicados de Anthropic, estables entre modelos.
//
// Modelo desconocido -> { known:false, usd:null }: NUNCA se inventa un costo ni
// se reporta un $0 falso. La telemetria sigue emitiendo con costo null en vez
// de mentir o crashear (mejor un hueco honesto que un dato erroneo en un panel).

/** Fecha del snapshot de precios. La staleness se vigila en cost.test.mjs. */
export const PRICES_UPDATED = '2026-06-24';

// USD por 1M de tokens. IDs EXACTOS de la skill claude-api (sin sufijo de fecha).
const PRICING = {
  'claude-fable-5': { input: 10.0, output: 50.0 },
  'claude-mythos-5': { input: 10.0, output: 50.0 },
  'claude-opus-5': { input: 5.0, output: 25.0 },
  'claude-opus-4-8': { input: 5.0, output: 25.0 },
  'claude-opus-4-7': { input: 5.0, output: 25.0 },
  'claude-opus-4-6': { input: 5.0, output: 25.0 },
  'claude-sonnet-5': { input: 2.0, output: 10.0 },
  'claude-sonnet-4-6': { input: 3.0, output: 15.0 },
  'claude-haiku-4-5': { input: 1.0, output: 5.0 },
};

// Multiplicadores sobre el precio de input base (nunca guardamos precios de
// cache por modelo: se derivan). Anthropic:
//   cache read      = 0.10x del input
//   cache write 5m  = 1.25x del input
//   cache write 1h  = 2.00x del input
//   batch           = 0.50x sobre input+output+cache
const MULTIPLIERS = {
  cacheRead: 0.1,
  cacheWrite5m: 1.25,
  cacheWrite1h: 2.0,
  batch: 0.5,
};

// Precios registrados en runtime (open/closed): extiende sin editar el kit.
const runtimePricing = new Map();

/**
 * Normaliza un id de modelo: quita sufijo de fecha (`-20260601`, `@20260601`)
 * y espacios. Devuelve el id canonico si lo reconoce, o el id crudo si no.
 * @param {string} model
 * @returns {string}
 */
export function normalizeModelId(model) {
  if (typeof model !== 'string') return '';
  let id = model.trim();
  id = id.replace(/@\d{8}$/, '');   // claude-opus-4-5@20251101 -> claude-opus-4-5
  id = id.replace(/-\d{8}$/, '');   // ...-20260601 -> ...
  return id;
}

function ratesFor(model) {
  const id = normalizeModelId(model);
  if (runtimePricing.has(id)) return runtimePricing.get(id);
  if (Object.prototype.hasOwnProperty.call(PRICING, id)) return PRICING[id];
  return null;
}

/**
 * Registra o sobrescribe precios de un modelo en runtime.
 * @param {string} id id canonico del modelo
 * @param {{input:number, output:number}} rates USD por 1M tokens
 */
export function registerPricing(id, rates) {
  if (typeof id !== 'string' || !rates || typeof rates.input !== 'number' || typeof rates.output !== 'number') {
    throw new TypeError('registerPricing(id, { input:number, output:number }) requerido');
  }
  runtimePricing.set(normalizeModelId(id), { input: rates.input, output: rates.output });
}

/** Test seam: limpia los precios registrados en runtime. */
export function __resetRuntimePricingForTests() {
  runtimePricing.clear();
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Calcula el costo de una generacion. Buckets DISJUNTOS (Anthropic:
 * input_tokens EXCLUYE cache read y cache creation), asi que no hay doble conteo.
 *
 * @param {object} args
 * @param {string} args.model
 * @param {number} [args.inputTokens=0]           input base (no cacheado)
 * @param {number} [args.outputTokens=0]          incluye tokens de thinking
 * @param {number} [args.cacheReadInputTokens=0]  hits de cache
 * @param {number} [args.cacheCreationInputTokens=0] writes de cache
 * @param {'5m'|'1h'} [args.cacheWriteTtl='5m']   TTL del write (aproximado si no hay breakdown)
 * @param {'standard'|'batch'} [args.tier='standard']
 * @returns {{ known:boolean, model:string, inputUsd:number|null, outputUsd:number|null, cacheUsd:number|null, usd:number|null }}
 */
export function computeCost(args = {}) {
  const model = normalizeModelId(args.model);
  const rates = ratesFor(args.model);
  if (!rates) {
    return { known: false, model, inputUsd: null, outputUsd: null, cacheUsd: null, usd: null };
  }

  const inputTokens = num(args.inputTokens);
  const outputTokens = num(args.outputTokens);
  const cacheRead = num(args.cacheReadInputTokens);
  const cacheCreate = num(args.cacheCreationInputTokens);
  const writeMult = args.cacheWriteTtl === '1h' ? MULTIPLIERS.cacheWrite1h : MULTIPLIERS.cacheWrite5m;
  const batchMult = args.tier === 'batch' ? MULTIPLIERS.batch : 1;

  const inputBaseUsd = (inputTokens * rates.input) / 1e6;
  const cacheUsd = ((cacheRead * rates.input * MULTIPLIERS.cacheRead)
    + (cacheCreate * rates.input * writeMult)) / 1e6;
  const outputUsd = (outputTokens * rates.output) / 1e6;

  const inputUsd = (inputBaseUsd + cacheUsd) * batchMult;
  const outUsd = outputUsd * batchMult;
  const usd = inputUsd + outUsd;

  return {
    known: true,
    model,
    inputUsd,
    outputUsd: outUsd,
    cacheUsd: cacheUsd * batchMult,
    usd,
  };
}

/** Lista de ids conocidos (tabla + runtime). Util para diagnostico/tests. */
export function knownModels() {
  return [...Object.keys(PRICING), ...runtimePricing.keys()];
}
