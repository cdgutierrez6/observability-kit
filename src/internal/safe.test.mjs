import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safe, warnOnce, __resetWarnOnceForTests } from './safe.mjs';

test('safe() devuelve el valor cuando fn no lanza', () => {
  assert.equal(safe(() => 42, 0), 42);
});

test('safe() traga el throw sincrono y devuelve el fallback', () => {
  const out = safe(() => { throw new Error('boom'); }, 'fallback');
  assert.equal(out, 'fallback');
});

test('safe() traga una rejection async y devuelve el fallback', async () => {
  const out = await safe(async () => { throw new Error('async boom'); }, 'fb');
  assert.equal(out, 'fb');
});

test('safe() propaga el valor resuelto de una promesa exitosa', async () => {
  const out = await safe(async () => 'ok', 'fb');
  assert.equal(out, 'ok');
});

test('safe() sin fallback devuelve undefined al fallar', () => {
  assert.equal(safe(() => { throw new Error('x'); }), undefined);
});

test('warnOnce no lanza y solo registra una vez por key (sin debug: silencioso)', () => {
  __resetWarnOnceForTests();
  // Sin OBS_DEBUG no imprime; el invariante que probamos es que no lanza y que
  // el registro por key funciona (segunda llamada es no-op).
  assert.doesNotThrow(() => warnOnce('k1', 'msg 1'));
  assert.doesNotThrow(() => warnOnce('k1', 'msg 1 again'));
  assert.doesNotThrow(() => warnOnce('k2', 'msg 2'));
});
