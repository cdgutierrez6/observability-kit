import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { trackClaude } from './trackClaude.mjs';
import { __reloadConfigForTests } from '../config.mjs';
import { __setServerClientForTests, __resetServerForTests } from '../posthog/server.mjs';
import { __setSentryForTests, __resetSentryForTests } from '../sentry/capture.mjs';

// --- helpers -------------------------------------------------------------
function spyClient() {
  const calls = [];
  return {
    calls,
    capture(p) { calls.push(p); },
    identify() {},
    flush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  };
}

function enableObservability() {
  process.env.POSTHOG_KEY = 'phc_test_key';
  process.env.POSTHOG_HOST = 'https://us.i.posthog.com';
  process.env.SENTRY_DSN = 'https://abc@o1.ingest.sentry.io/1';
  __reloadConfigForTests();
}
function disableObservability() {
  delete process.env.POSTHOG_KEY;
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  delete process.env.SENTRY_DSN;
  delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  __reloadConfigForTests();
}
function teardown() {
  __resetServerForTests();
  __resetSentryForTests();
  disableObservability();
}

const okMessage = () => ({
  model: 'claude-opus-4-8',
  stop_reason: 'end_turn',
  usage: { input_tokens: 1000, output_tokens: 500 },
  content: [{ type: 'text', text: 'hola' }],
});

const params = () => ({ model: 'claude-opus-4-8', max_tokens: 4096, messages: [{ role: 'user', content: 'hey' }] });

// --- tests ---------------------------------------------------------------

test('PASSTHROUGH: devuelve el MISMO objeto que resolvio invoke', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  const msg = okMessage();
  const result = await trackClaude(params(), async () => msg);
  assert.equal(result, msg, 'debe ser identidad (===), sin clonar ni mutar');
  teardown();
});

test('event-shape y costo correctos', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaude(params(), async () => okMessage(), { traceId: 't1', spanName: 'chat', distinctId: 'u1' });
  assert.equal(spy.calls.length, 1);
  const p = spy.calls[0].properties;
  assert.equal(spy.calls[0].event, '$ai_generation');
  assert.equal(p.$ai_model, 'claude-opus-4-8');
  assert.equal(p.$ai_input_tokens, 1000);
  assert.equal(p.$ai_output_tokens, 500);
  assert.equal(p.obs_outcome, 'ok');
  assert.equal(p.$ai_max_tokens, 4096);
  // costo opus-4-8: (1000*5 + 500*25)/1e6 = 0.0175
  assert.ok(Math.abs(p.$ai_total_cost_usd - 0.0175) < 1e-9);
  teardown();
});

test('NO-OP sin keys: no emite y devuelve el retorno intacto', async () => {
  disableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy); // aunque haya spy, el fast-path no lo toca
  const msg = okMessage();
  const result = await trackClaude(params(), async () => msg);
  assert.equal(result, msg);
  assert.equal(spy.calls.length, 0, 'no debe emitir nada');
  teardown();
});

test('telemetria que LANZA no rompe el passthrough', async () => {
  enableObservability();
  __setServerClientForTests({
    capture() { throw new Error('posthog caido'); },
    flush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  });
  const msg = okMessage();
  let result;
  await assert.doesNotReject(async () => { result = await trackClaude(params(), async () => msg); });
  assert.equal(result, msg);
  teardown();
});

test('el error de NEGOCIO se RE-LANZA y ademas se emitio evento is_error', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  const sentryCalls = [];
  __setSentryForTests({ captureException(err) { sentryCalls.push(err); } });

  const apiError = Object.assign(new Error('api fail'), { status: 503 });
  await assert.rejects(
    () => trackClaude(params(), async () => { throw apiError; }),
    /api fail/,
  );
  // se emitio el evento de error
  assert.equal(spy.calls.length, 1);
  const p = spy.calls[0].properties;
  assert.equal(p.obs_outcome, 'error');
  assert.equal(p.$ai_is_error, true);
  assert.equal(p.$ai_http_status, 503);
  // se capturo a Sentry exactamente una vez
  assert.equal(sentryCalls.length, 1);
  assert.equal(sentryCalls[0], apiError);
  teardown();
});

test('refusal (HTTP 200) -> resuelve normal con obs_outcome refusal', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  const refusal = {
    model: 'claude-opus-4-8', stop_reason: 'refusal',
    stop_details: { category: 'cyber' },
    usage: { input_tokens: 10, output_tokens: 0 }, content: [],
  };
  const result = await trackClaude(params(), async () => refusal);
  assert.equal(result, refusal, 'refusal NO se lanza');
  assert.equal(spy.calls[0].properties.obs_outcome, 'refusal');
  assert.equal(spy.calls[0].properties.obs_refusal_category, 'cyber');
  teardown();
});

test('meta.flagged -> escribe un flagRecord en flaggedDir', async () => {
  enableObservability();
  __setServerClientForTests(spyClient());
  const dir = await mkdtemp(join(tmpdir(), 'obs-track-'));
  try {
    await trackClaude(params(), async () => okMessage(), { flagged: true, flaggedDir: dir, qualitySignal: 4 });
    const content = await readFile(join(dir, 'flagged.jsonl'), 'utf8');
    const lines = content.trim().split('\n');
    assert.equal(lines.length, 1);
    const rec = JSON.parse(lines[0]);
    assert.equal(rec.reason, 'flagged');
    assert.equal(rec.quality_signal, 4);
  } finally {
    await rm(dir, { recursive: true, force: true });
    teardown();
  }
});

test('captura de contenido: OFF por defecto (no sale $ai_input)', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaude(
    { model: 'claude-opus-4-8', messages: [{ role: 'user', content: 'correo leak@example.com' }] },
    async () => okMessage(),
  );
  const p = spy.calls[0].properties;
  assert.ok(!('$ai_input' in p), 'sin opt-in no debe capturarse contenido');
  assert.ok(!JSON.stringify(p).includes('leak@example.com'));
  teardown();
});

test('captura de contenido: con captureContent sale $ai_input YA scrubbeado', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaude(
    { model: 'claude-opus-4-8', messages: [{ role: 'user', content: 'correo leak@example.com' }] },
    async () => okMessage(),
    { captureContent: true },
  );
  const p = spy.calls[0].properties;
  assert.ok('$ai_input' in p, 'con opt-in debe capturarse');
  assert.ok(!JSON.stringify(p.$ai_input).includes('leak@example.com'), 'y scrubbeado');
  teardown();
});

test('params.stream===true -> lanza error de desarrollador claro', async () => {
  enableObservability();
  await assert.rejects(
    () => trackClaude({ model: 'claude-opus-4-8', stream: true, messages: [] }, async () => okMessage()),
    /streaming/i,
  );
  teardown();
});

test('invoke no-funcion -> TypeError de contrato', async () => {
  enableObservability();
  await assert.rejects(() => trackClaude(params(), null), /invoke/);
  teardown();
});
