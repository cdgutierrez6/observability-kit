import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGenerationEvent } from './event.mjs';
import { computeCost } from './cost.mjs';

const baseUsage = {
  input_tokens: 1000,
  output_tokens: 500,
  cache_read_input_tokens: 200,
  cache_creation_input_tokens: 100,
};

function ok(extra = {}) {
  return buildGenerationEvent({
    model: 'claude-opus-4-8',
    usage: baseUsage,
    latencyMs: 1230,
    outcome: 'ok',
    stopReason: 'end_turn',
    traceId: 'trace-1',
    generationId: 'gen-1',
    spanName: 'chat',
    distinctId: 'user-1',
    maxTokens: 4096,
    temperature: 0.7,
    ...extra,
  });
}

test('nombre del evento y claves $ai_* con tipos correctos', () => {
  const { event, distinctId, properties: p } = ok();
  assert.equal(event, '$ai_generation');
  assert.equal(distinctId, 'user-1');
  assert.equal(p.$ai_provider, 'anthropic');
  assert.equal(p.$ai_model, 'claude-opus-4-8');
  assert.equal(p.$ai_trace_id, 'trace-1');
  assert.equal(p.$ai_span_id, 'gen-1');
  assert.equal(p.$ai_span_name, 'chat');
  assert.equal(typeof p.$ai_input_tokens, 'number');
  assert.equal(p.$ai_input_tokens, 1000);
  assert.equal(p.$ai_output_tokens, 500);
  assert.equal(p.$ai_cache_read_input_tokens, 200);
  assert.equal(p.$ai_cache_creation_input_tokens, 100);
  assert.equal(p.$ai_latency, 1.23, 'latencia en SEGUNDOS');
  assert.equal(p.$ai_http_status, 200);
  assert.equal(p.$ai_is_error, false);
  assert.equal(p.$ai_max_tokens, 4096);
  assert.equal(p.$ai_temperature, 0.7);
});

test('metadata numerica intacta (no la come el scrubber)', () => {
  const { properties: p } = ok();
  assert.equal(p.$ai_input_tokens, 1000);
  assert.equal(p.$ai_output_tokens, 500);
  assert.equal(typeof p.$ai_total_cost_usd, 'number');
});

test('costo casa con cost.mjs', () => {
  const { properties: p } = ok();
  const expected = computeCost({
    model: 'claude-opus-4-8',
    inputTokens: 1000, outputTokens: 500,
    cacheReadInputTokens: 200, cacheCreationInputTokens: 100,
  });
  assert.equal(p.$ai_total_cost_usd, expected.usd);
  assert.equal(p.$ai_input_cost_usd, expected.inputUsd);
  assert.equal(p.$ai_output_cost_usd, expected.outputUsd);
});

test('modelo desconocido: se OMITEN los campos de costo (no $0 falso)', () => {
  const { properties: p } = buildGenerationEvent({
    model: 'gpt-4o', usage: baseUsage, outcome: 'ok', latencyMs: 100,
  });
  assert.ok(!('$ai_total_cost_usd' in p), 'costo omitido');
  assert.ok(!('$ai_input_cost_usd' in p));
});

test('contenido AUSENTE por defecto (!captureContent)', () => {
  const { properties: p } = ok({ input: [{ role: 'user', content: 'hola' }], output: [{ type: 'text', text: 'hey' }] });
  assert.ok(!('$ai_input' in p), '$ai_input debe omitirse sin captureContent');
  assert.ok(!('$ai_output_choices' in p), '$ai_output_choices debe omitirse sin captureContent');
});

test('contenido presente y SCRUBBEADO solo con captureContent', () => {
  const { properties: p } = ok({
    captureContent: true,
    input: [{ role: 'user', content: 'mi correo es leak@example.com' }],
    output: [{ type: 'text', text: 'ok, sk-ant-api03-secretsecret123456789' }],
  });
  assert.ok('$ai_input' in p);
  assert.ok('$ai_output_choices' in p);
  const blob = JSON.stringify(p);
  assert.ok(!blob.includes('leak@example.com'), 'input scrubbeado');
  assert.ok(!blob.includes('sk-ant-api03-secretsecret123456789'), 'output scrubbeado');
});

test('outcome refusal -> obs_outcome refusal + categoria', () => {
  const { properties: p } = buildGenerationEvent({
    model: 'claude-opus-4-8', usage: baseUsage, latencyMs: 50,
    outcome: 'refusal', stopReason: 'refusal', refusalCategory: 'cyber',
  });
  assert.equal(p.obs_outcome, 'refusal');
  assert.equal(p.obs_refusal_category, 'cyber');
  assert.equal(p.$ai_is_error, false, 'refusal NO es error (HTTP 200)');
});

test('outcome error -> is_error true, $ai_error scrubbeado', () => {
  const { properties: p } = buildGenerationEvent({
    model: 'claude-opus-4-8', usage: {}, latencyMs: 50,
    outcome: 'error', error: 'fallo con token sk-ant-api03-secretsecret123456789', httpStatus: 500,
  });
  assert.equal(p.obs_outcome, 'error');
  assert.equal(p.$ai_is_error, true);
  assert.equal(p.$ai_http_status, 500);
  assert.ok(!p.$ai_error.includes('sk-ant-api03-secretsecret123456789'), 'error scrubbeado');
});

test('props de negocio extra se mezclan y scrubbean; numeros intactos', () => {
  const { properties: p } = ok({ properties: { plan: 'pro', userEmail: 'x@y.com', retries: 2 } });
  assert.equal(p.plan, 'pro');
  assert.equal(p.retries, 2);
  assert.ok(!JSON.stringify(p).includes('x@y.com'));
});

test('distinctId por defecto = anonymous', () => {
  const { distinctId } = buildGenerationEvent({ model: 'claude-opus-4-8', usage: {}, outcome: 'ok', latencyMs: 1 });
  assert.equal(distinctId, 'anonymous');
});
