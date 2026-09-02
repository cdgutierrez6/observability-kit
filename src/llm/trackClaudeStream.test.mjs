// Tests de trackClaudeStream — era un wrapper PUBLICO sin cobertura. Cubre:
// no-op sin keys, emision con $ai_stream:true, ruta flagged, swallow por safe(),
// y saneo del distinctId (no filtra PII).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { trackClaudeStream } from './trackClaudeStream.mjs';
import { __reloadConfigForTests } from '../config.mjs';
import { __setServerClientForTests, __resetServerForTests } from '../posthog/server.mjs';
import { __resetSentryForTests } from '../sentry/capture.mjs';

function spyClient() {
  const calls = [];
  return { calls, capture(p) { calls.push(p); }, identify() {}, flush() { return Promise.resolve(); }, shutdown() { return Promise.resolve(); } };
}
function enableObservability() {
  process.env.POSTHOG_KEY = 'phc_test_key';
  process.env.POSTHOG_HOST = 'https://us.i.posthog.com';
  process.env.SENTRY_DSN = 'https://abc@o1.ingest.sentry.io/1';
  __reloadConfigForTests();
}
function disableObservability() {
  delete process.env.POSTHOG_KEY; delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  delete process.env.SENTRY_DSN; delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  __reloadConfigForTests();
}
function teardown() { __resetServerForTests(); __resetSentryForTests(); disableObservability(); }

const finalMsg = () => ({ model: 'claude-opus-4-8', stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 800 }, content: [{ type: 'text', text: 'stream ok' }] });
const params = () => ({ model: 'claude-opus-4-8', max_tokens: 4096, messages: [{ role: 'user', content: 'hey' }] });

test('NO-OP sin keys: no emite', async () => {
  disableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaudeStream(finalMsg(), { params: params() });
  assert.equal(spy.calls.length, 0);
  teardown();
});

test('emite $ai_generation con $ai_stream:true y usage del finalMessage', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaudeStream(finalMsg(), { params: params(), traceId: 't1' });
  assert.equal(spy.calls.length, 1);
  const p = spy.calls[0].properties;
  assert.equal(p.$ai_stream, true);
  assert.equal(p.$ai_input_tokens, 2000);
  assert.equal(p.$ai_output_tokens, 800);
  assert.equal(p.obs_outcome, 'ok');
  teardown();
});

test('telemetria que LANZA no propaga (safe swallow)', async () => {
  enableObservability();
  __setServerClientForTests({ capture() { throw new Error('posthog caido'); }, flush() { return Promise.resolve(); }, shutdown() { return Promise.resolve(); } });
  await assert.doesNotReject(() => trackClaudeStream(finalMsg(), { params: params() }));
  teardown();
});

test('refusal -> escribe flagRecord en flaggedDir', async () => {
  enableObservability();
  __setServerClientForTests(spyClient());
  const dir = await mkdtemp(join(tmpdir(), 'obs-stream-'));
  try {
    const refusal = { model: 'claude-opus-4-8', stop_reason: 'refusal', stop_details: { category: 'cyber' }, usage: { input_tokens: 5, output_tokens: 0 }, content: [] };
    await trackClaudeStream(refusal, { params: params(), flaggedDir: dir });
    const rec = JSON.parse((await readFile(join(dir, 'flagged.jsonl'), 'utf8')).trim());
    assert.equal(rec.outcome, 'refusal');
  } finally {
    await rm(dir, { recursive: true, force: true });
    teardown();
  }
});

test('distinctId con forma de email -> anonymous (no filtra PII)', async () => {
  enableObservability();
  const spy = spyClient();
  __setServerClientForTests(spy);
  await trackClaudeStream(finalMsg(), { params: params(), distinctId: 'cliente@gmail.com' });
  assert.equal(spy.calls[0].distinctId, 'anonymous');
  teardown();
});
