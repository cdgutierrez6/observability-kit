// scrub.mjs — redactor PURO de PII/secretos. Sin red, sin env, sin efectos.
//
// Defensa en profundidad, dos mecanismos:
//   (1) por VALOR: patrones sobre strings (email, sk-ant-*/sk-*, Bearer, JWT,
//       tarjeta con validacion de Luhn para cortar falsos positivos).
//   (2) por NOMBRE de clave: si la clave del objeto es un secreto conocido
//       (password/authorization/cookie/api_key/token exacto...) se redacta el
//       VALOR entero, sea cual sea su forma (captura secretos en formatos raros).
//
// INVARIANTES criticos (probados en scrub.test.mjs, no solo comentados):
//   - INMUTABLE: clona; nunca muta la entrada.
//   - Sobrevive objetos ciclicos (WeakSet) y profundos (limite) sin desbordar.
//   - PRESERVA numeros/booleans y strings tipo id (token counts, costos,
//     latencias, trace ids UUID). El scrubber SOLO transforma strings, y la
//     denylist por nombre usa match EXACTO de palabra: "input_tokens" (plural)
//     nunca colisiona con la denyword "token" (singular). Si el regex de tarjeta
//     se comiera un trace id o un token count, la telemetria se rompe -> por eso
//     va con Luhn + limites de longitud.

const DEFAULT_REDACTION = '[REDACTED]';
const MAX_DEPTH = 12;

// --- Denylist por NOMBRE de clave ---------------------------------------
// Palabras exactas (tras split por delimitadores y camelCase). Plural/otros
// derivados NO colisionan: "tokens" != "token", "authors" != "author".
const DENY_WORDS = new Set([
  'password', 'passwd', 'pwd', 'secret', 'authorization',
  'cookie', 'token', 'credential', 'credentials', 'bearer',
]);
// Formas compuestas (tras quitar TODOS los delimitadores). Cubre api_key /
// apiKey / APIKEY, private_key, client_secret, etc.
const DENY_COMPACT = new Set([
  'apikey', 'privatekey', 'secretkey', 'accesskey',
  'clientsecret', 'accesstoken', 'refreshtoken', 'sessiontoken',
  'setcookie',
]);

function keyIsSensitive(key) {
  if (typeof key !== 'string' || key === '') return false;
  const lower = key.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  if (DENY_COMPACT.has(compact)) return true;
  // split por no-alfanumerico y por frontera camelCase
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
  return words.some((w) => DENY_WORDS.has(w));
}

// --- Patrones por VALOR --------------------------------------------------
// Cada uno con `global` para reemplazo multiple dentro de un mismo string.
function valuePatterns(token) {
  return [
    // URL con credenciales embebidas: scheme://user:pass@host -> scheme://[REDACTED]@host.
    // Va PRIMERO para que el patron de email no muerda "pass@host" antes.
    [/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, `$1${token}@`],
    // Secretos en query string de una URL: ?token=... &api_key=... &secret=...
    // (span.data.http.url de Sentry es el vector tipico; la clave no esta en la denylist
    // por nombre, asi que se redacta el VALOR del parametro sensible aqui).
    [/([?&](?:api[_-]?key|access[_-]?token|auth(?:[_-]?token)?|token|secret|password|passwd|pwd|signature|sig|key)=)[^&#\s"'<>]+/gi, `$1${token}`],
    // email (PII)
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, token],
    // API keys: Anthropic (sk-ant-), OpenAI proyecto (sk-proj-) y generico sk-.
    [/sk-ant-[A-Za-z0-9_-]{16,}/g, token],
    [/\bsk-proj-[A-Za-z0-9_-]{16,}/g, token],
    [/\bsk-[A-Za-z0-9]{16,}\b/g, token],
    // Stripe (sk_live_ / rk_test_ ... el guion bajo no lo agarra la regla sk-).
    [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, token],
    // AWS access key id.
    [/\bAKIA[0-9A-Z]{16}\b/g, token],
    // Google API key.
    [/\bAIza[0-9A-Za-z_-]{35}\b/g, token],
    // GitHub tokens (ghp_/gho_/ghu_/ghs_/ghr_).
    [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, token],
    // Slack tokens (xoxb-/xoxp-/xoxa-/xoxr-/xoxs-).
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, token],
    // PostHog personal API key (phx_) — la ingest phc_ es publica, no se toca.
    [/\bphx_[A-Za-z0-9]{16,}\b/g, token],
    // JWT (tres segmentos base64url separados por punto, arranca con eyJ)
    [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, token],
    // Authorization: Bearer <algo>
    [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${token}`],
  ];
}

// Validacion de Luhn: reduce falsos positivos de "numero largo == tarjeta".
function luhnValid(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48; // '0' = 48
    if (d < 0 || d > 9) return false;
    if (alt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}

// Reemplaza secuencias de 13-19 digitos (con espacios/guiones opcionales) que
// pasen Luhn. Un token count o trace id de 16 digitos aleatorios casi nunca
// pasa Luhn, asi que se preserva.
function scrubCardNumbers(str, token) {
  return str.replace(/\d[\d -]{11,21}\d/g, (match) => {
    const digits = match.replace(/[^\d]/g, '');
    if (digits.length < 13 || digits.length > 19) return match;
    return luhnValid(digits) ? token : match;
  });
}

function scrubString(str, token) {
  let out = str;
  for (const [re, repl] of valuePatterns(token)) {
    out = out.replace(re, repl);
  }
  out = scrubCardNumbers(out, token);
  return out;
}

function walk(value, token, seen, depth) {
  // Primitivos no-string se preservan tal cual (numeros, booleans, null,
  // bigint, undefined, symbol, function).
  if (typeof value === 'string') return scrubString(value, token);
  if (value === null || typeof value !== 'object') return value;

  if (depth > MAX_DEPTH) return token;
  if (seen.has(value)) return token; // corte de ciclo

  // Fechas y otros objetos "atomicos" comunes: preservar sin recorrer.
  if (value instanceof Date) return new Date(value.getTime());

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, token, seen, depth + 1));
    }
    const out = {};
    for (const key of Object.keys(value)) {
      out[key] = keyIsSensitive(key)
        ? token
        : walk(value[key], token, seen, depth + 1);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Crea un scrubber configurable sin necesidad de forkear el kit.
 * @param {object} [opts]
 * @param {Array<[RegExp,string]>} [opts.extraPatterns] patrones extra por valor
 *   (p.ej. cedula/telefono CO). OJO: riesgo de falso positivo -> por eso no van
 *   por defecto; documenta cada patron que agregues.
 * @param {string[]} [opts.extraDenyKeys] nombres de clave extra a redactar.
 * @param {string} [opts.redactionToken] token de reemplazo (default [REDACTED]).
 * @returns {(value: any) => any} funcion scrub inmutable.
 */
export function createScrubber(opts = {}) {
  const token = typeof opts.redactionToken === 'string' ? opts.redactionToken : DEFAULT_REDACTION;
  const extraPatterns = Array.isArray(opts.extraPatterns) ? opts.extraPatterns : [];
  const extraDeny = new Set((opts.extraDenyKeys || []).map((k) => String(k).toLowerCase()));

  function scrubStringExt(str) {
    let out = scrubString(str, token);
    for (const [re, repl] of extraPatterns) {
      out = out.replace(re, repl == null ? token : repl);
    }
    return out;
  }

  function keySensitiveExt(key) {
    if (keyIsSensitive(key)) return true;
    return typeof key === 'string' && extraDeny.has(key.toLowerCase());
  }

  function walkExt(value, seen, depth) {
    if (typeof value === 'string') return scrubStringExt(value);
    if (value === null || typeof value !== 'object') return value;
    if (depth > MAX_DEPTH) return token;
    if (seen.has(value)) return token;
    if (value instanceof Date) return new Date(value.getTime());
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map((i) => walkExt(i, seen, depth + 1));
      const out = {};
      for (const key of Object.keys(value)) {
        out[key] = keySensitiveExt(key) ? token : walkExt(value[key], seen, depth + 1);
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }

  return function scrub(value) {
    return walkExt(value, new WeakSet(), 0);
  };
}

/**
 * Scrubber por defecto (sin extensiones). Inmutable, sin efectos.
 * @param {any} value
 * @returns {any} copia scrubbeada
 */
export function scrub(value) {
  return walk(value, DEFAULT_REDACTION, new WeakSet(), 0);
}

/**
 * Sanea un distinctId antes de usarlo como clave de persona en PostHog o en el
 * sink de disco. Un email (o cualquier id con '@') es el error de analitica mas
 * comun y filtra PII: se degrada a 'anonymous'. Perder la agrupacion es preferible
 * a filtrar PII; para agrupar de verdad, pasa un id opaco/estable NO-PII.
 * @param {any} id
 * @returns {string}
 */
export function sanitizeDistinctId(id) {
  if (typeof id !== 'string' || id.trim() === '') return 'anonymous';
  if (id.includes('@')) return 'anonymous';
  return id;
}

export default scrub;
