import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capture } from './capture.mjs';
import { __setServerClientForTests, __resetServerForTests } from './server.mjs';

function spyClient() {
  const calls = [];
  return {
    calls,
    capture(payload) { calls.push(payload); },
    identify() {},
    flush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  };
}

test('capture() pasa las props por el scrubber antes de entregarlas', async () => {
  const spy = spyClient();
  __setServerClientForTests(spy);
  await capture({
    event: '$ai_generation',
    distinctId: 'user-123',
    properties: { email: 'leak@example.com', $ai_input_tokens: 100 },
  });
  assert.equal(spy.calls.length, 1);
  const p = spy.calls[0];
  assert.equal(p.event, '$ai_generation');
  assert.equal(p.distinctId, 'user-123');
  assert.ok(!JSON.stringify(p.properties).includes('leak@example.com'), 'email scrubbeado');
  assert.equal(p.properties.$ai_input_tokens, 100, 'numero preservado');
  __resetServerForTests();
});

test('capture() inyecta $process_person_profile:false (evento de backend)', async () => {
  const spy = spyClient();
  __setServerClientForTests(spy);
  await capture({ event: 'e', distinctId: 'x', properties: {} });
  assert.equal(spy.calls[0].properties.$process_person_profile, false);
  __resetServerForTests();
});

test('con cliente stub (deshabilitado) es no-op y no lanza', async () => {
  __resetServerForTests(); // sin inyeccion + sin env => NULL_POSTHOG
  await assert.doesNotReject(async () => {
    await capture({ event: 'e', distinctId: 'x', properties: { a: 1 } });
  });
});

test('un throw del cliente queda tragado por safe() (no rompe al caller)', async () => {
  __setServerClientForTests({
    capture() { throw new Error('posthog down'); },
    flush() { return Promise.resolve(); },
    shutdown() { return Promise.resolve(); },
  });
  await assert.doesNotReject(async () => {
    await capture({ event: 'e', distinctId: 'x', properties: {} });
  });
  __resetServerForTests();
});

test('event vacio o no-string es no-op', async () => {
  const spy = spyClient();
  __setServerClientForTests(spy);
  await capture({ event: '', properties: {} });
  await capture({ properties: {} });
  assert.equal(spy.calls.length, 0);
  __resetServerForTests();
});
