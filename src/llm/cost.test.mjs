import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCost, registerPricing, normalizeModelId, PRICES_UPDATED, __resetRuntimePricingForTests,
} from './cost.mjs';

const EPS = 1e-9;
function close(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg || ''} esperado ~${expected}, obtenido ${actual}`);
}

test('costo exacto para modelos conocidos', () => {
  // opus-4-8: in $5/1M, out $25/1M
  let c = computeCost({ model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 500 });
  assert.equal(c.known, true);
  close(c.usd, (1000 * 5 + 500 * 25) / 1e6, 'opus-4-8'); // 0.0175

  // sonnet-5: in $2, out $10
  c = computeCost({ model: 'claude-sonnet-5', inputTokens: 1_000_000, outputTokens: 1_000_000 });
  close(c.usd, 2 + 10, 'sonnet-5'); // 12

  // haiku-4-5: in $1, out $5
  c = computeCost({ model: 'claude-haiku-4-5', inputTokens: 200_000, outputTokens: 100_000 });
  close(c.usd, 0.2 + 0.5, 'haiku-4-5'); // 0.7

  // fable-5: in $10, out $50
  c = computeCost({ model: 'claude-fable-5', inputTokens: 100, outputTokens: 100 });
  close(c.usd, (100 * 10 + 100 * 50) / 1e6, 'fable-5'); // 0.006
});

test('desglose input/output correcto', () => {
  const c = computeCost({ model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 500 });
  close(c.inputUsd, 1000 * 5 / 1e6, 'inputUsd');
  close(c.outputUsd, 500 * 25 / 1e6, 'outputUsd');
});

test('suma cache read + write (5m por defecto)', () => {
  const c = computeCost({
    model: 'claude-opus-4-8',
    inputTokens: 0, outputTokens: 0,
    cacheReadInputTokens: 1000,
    cacheCreationInputTokens: 1000,
  });
  const expected = (1000 * 5 * 0.1 + 1000 * 5 * 1.25) / 1e6; // 0.00675
  close(c.usd, expected, 'cache 5m');
  close(c.cacheUsd, expected, 'cacheUsd');
});

test('cache write 1h aplica multiplicador 2x', () => {
  const c = computeCost({
    model: 'claude-opus-4-8', cacheCreationInputTokens: 1000, cacheWriteTtl: '1h',
  });
  close(c.usd, 1000 * 5 * 2.0 / 1e6, 'cache 1h'); // 0.01
});

test('tier batch aplica 0.5x sobre todo', () => {
  const std = computeCost({ model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 500 });
  const batch = computeCost({ model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 500, tier: 'batch' });
  close(batch.usd, std.usd * 0.5, 'batch');
});

test('modelo desconocido -> known:false, usd:null (no throw, no adivina)', () => {
  const c = computeCost({ model: 'gpt-4o', inputTokens: 1000, outputTokens: 500 });
  assert.equal(c.known, false);
  assert.equal(c.usd, null);
  assert.equal(c.inputUsd, null);
  assert.equal(c.outputUsd, null);
});

test('0 tokens -> costo 0 (modelo conocido)', () => {
  const c = computeCost({ model: 'claude-opus-4-8' });
  assert.equal(c.known, true);
  close(c.usd, 0, 'cero tokens');
});

test('normalizeModelId quita sufijo de fecha (-YYYYMMDD y @YYYYMMDD)', () => {
  assert.equal(normalizeModelId('claude-opus-4-8-20260601'), 'claude-opus-4-8');
  assert.equal(normalizeModelId('claude-opus-4-5@20251101'), 'claude-opus-4-5');
  assert.equal(normalizeModelId('claude-sonnet-5'), 'claude-sonnet-5');
});

test('un id con sufijo de fecha igual cotiza (via normalizacion)', () => {
  const c = computeCost({ model: 'claude-opus-4-8-20260601', inputTokens: 1000, outputTokens: 0 });
  assert.equal(c.known, true);
  close(c.usd, 1000 * 5 / 1e6, 'sufijo fecha');
});

test('registerPricing agrega un modelo y lo calcula', () => {
  __resetRuntimePricingForTests();
  assert.equal(computeCost({ model: 'claude-nova-9', inputTokens: 1000 }).known, false);
  registerPricing('claude-nova-9', { input: 7, output: 21 });
  const c = computeCost({ model: 'claude-nova-9', inputTokens: 1000, outputTokens: 1000 });
  assert.equal(c.known, true);
  close(c.usd, (1000 * 7 + 1000 * 21) / 1e6, 'registerPricing');
  __resetRuntimePricingForTests();
});

test('STALENESS: el snapshot de precios no debe tener mas de 12 meses', () => {
  // Invariante fragil (REGLA #9): los precios son un activo que se degrada.
  // Este test dispara una alarma ACCIONABLE cuando toca refrescar desde la skill
  // claude-api. Ventana holgada (12 meses) para que no sea una molestia.
  const updated = new Date(PRICES_UPDATED + 'T00:00:00Z');
  assert.ok(!Number.isNaN(updated.getTime()), 'PRICES_UPDATED debe ser una fecha ISO valida');
  const ageMonths = (Date.now() - updated.getTime()) / (1000 * 60 * 60 * 24 * 30.44);
  assert.ok(
    ageMonths < 12,
    `PRICING tiene ~${ageMonths.toFixed(1)} meses. Refresca desde la skill claude-api y actualiza PRICES_UPDATED en cost.mjs.`,
  );
});
