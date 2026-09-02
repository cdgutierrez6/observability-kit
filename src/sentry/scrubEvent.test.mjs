import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubSentryEvent } from './scrubEvent.mjs';

function realisticSentryEvent() {
  return {
    event_id: 'abc123',
    level: 'error',
    message: 'fallo procesando pago de juan@example.com',
    request: {
      url: 'https://app.example.com/api/chat',
      method: 'POST',
      headers: {
        Authorization: 'Bearer sk-ant-api03-secretsecretsecret123456',
        Cookie: 'session=deadbeefdeadbeef; theme=dark',
        'content-type': 'application/json',
      },
      data: { email: 'juan@example.com', prompt: 'hola', api_key: 'sk-abcdefghijklmnop1234' },
    },
    breadcrumbs: [
      { category: 'auth', message: 'login token=eyJhbGciOiJI.eyJzdWIi.dozjgNryP4' },
    ],
    contexts: { runtime: { name: 'node', version: '24' } },
    tags: { route: 'POST /api/chat' },
  };
}

test('un evento Sentry realista sale completamente redactado', () => {
  const out = scrubSentryEvent(realisticSentryEvent());
  const blob = JSON.stringify(out);
  assert.ok(!blob.includes('juan@example.com'), 'email no debe filtrarse');
  assert.ok(!blob.includes('sk-ant-api03-secretsecretsecret123456'), 'api key no debe filtrarse');
  assert.ok(!blob.includes('sk-abcdefghijklmnop1234'), 'api_key en body no debe filtrarse');
  assert.equal(out.request.headers.Authorization, '[REDACTED]');
  assert.equal(out.request.headers.Cookie, '[REDACTED]');
});

test('la estructura queda intacta (no rompe el evento)', () => {
  const out = scrubSentryEvent(realisticSentryEvent());
  assert.equal(out.event_id, 'abc123');
  assert.equal(out.level, 'error');
  assert.equal(out.request.method, 'POST');
  assert.equal(out.request.headers['content-type'], 'application/json');
  assert.equal(out.contexts.runtime.name, 'node');
  assert.equal(out.tags.route, 'POST /api/chat');
  assert.ok(Array.isArray(out.breadcrumbs));
});

test('no muta el evento original', () => {
  const ev = realisticSentryEvent();
  const snap = JSON.parse(JSON.stringify(ev));
  scrubSentryEvent(ev);
  assert.deepEqual(ev, snap);
});

test('null / no-objeto pasan sin romper', () => {
  assert.equal(scrubSentryEvent(null), null);
  assert.equal(scrubSentryEvent(undefined), undefined);
});
