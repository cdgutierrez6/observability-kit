// Regresion de SEGURIDAD — los fixes del review del juez (invariante #3: NUNCA
// filtrar PII/secretos). Cada test corresponde a una fuga CONFIRMADA en runtime
// por el auditor. Si alguno se rompe, volvimos a filtrar.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub, sanitizeDistinctId } from './scrub.mjs';
import { scrubSentryEvent } from './sentry/scrubEvent.mjs';
import { buildGenerationEvent } from './llm/event.mjs';

// --- scrub: denylist de valor ampliada -----------------------------------
test('scrub redacta secretos de proveedores comunes (Stripe/AWS/Google/GitHub/Slack/OpenAI-proj)', () => {
  const s = scrub({
    stripe: 'sk_live_' + 'a'.repeat(20),
    aws: 'AKIA' + 'A'.repeat(16),
    google: 'AIza' + 'a'.repeat(35),
    github: 'ghp_' + 'a'.repeat(36),
    slack: 'xoxb-' + 'a'.repeat(20),
    openaiProj: 'sk-proj-' + 'a'.repeat(20),
  });
  for (const [k, v] of Object.entries(s)) {
    assert.equal(v, '[REDACTED]', `no redacto ${k}: ${v}`);
  }
});

test('scrub redacta credenciales en URL y el valor de query params sensibles', () => {
  const s = scrub('a https://user:superpass@db.host/x b https://api.co/v1?token=abc123secret&x=1');
  assert.ok(!s.includes('superpass'), 'user:pass@ debe redactarse');
  assert.ok(!s.includes('abc123secret'), '?token= debe redactarse');
  assert.ok(s.includes('x=1'), 'params no sensibles se preservan');
});

test('sanitizeDistinctId: email/@ -> anonymous; id opaco se preserva', () => {
  assert.equal(sanitizeDistinctId('cliente@gmail.com'), 'anonymous');
  assert.equal(sanitizeDistinctId(''), 'anonymous');
  assert.equal(sanitizeDistinctId(undefined), 'anonymous');
  assert.equal(sanitizeDistinctId('user_9f8a7b'), 'user_9f8a7b');
});

// --- Sentry: spans/logentry (fuga POR DEFECTO en tracing) ----------------
test('scrubSentryEvent redacta spans (db.statement + http.url con token) y logentry', () => {
  const event = {
    spans: [{
      op: 'db',
      description: "SELECT * FROM users WHERE email = 'juan@gmail.com'",
      data: {
        'db.statement': 'SELECT ... juan@gmail.com',
        'http.url': 'https://api.co/v1?token=sk_live_' + 'a'.repeat(20),
      },
    }],
    logentry: { message: 'fallo con key sk-ant-' + 'a'.repeat(20) + ' y correo a@b.com' },
  };
  const blob = JSON.stringify(scrubSentryEvent(event));
  assert.ok(!blob.includes('juan@gmail.com'), 'email en span no debe salir');
  assert.ok(!blob.includes('sk_live_' + 'a'.repeat(20)), 'token en http.url no debe salir');
  assert.ok(!blob.includes('sk-ant-' + 'a'.repeat(20)), 'key en logentry no debe salir');
  assert.ok(!blob.includes('a@b.com'), 'email en logentry no debe salir');
});

// --- event: properties no pueden pisar campos canonicos ------------------
test('buildGenerationEvent: properties de negocio NO pisan obs_outcome ni reinyectan $ai_*', () => {
  const built = buildGenerationEvent({
    model: 'claude-opus-4-8',
    outcome: 'ok',
    usage: { input_tokens: 10, output_tokens: 5 },
    properties: { obs_outcome: 'ok_faked', $ai_input: 'contrabando', feature: 'chat' },
  });
  assert.equal(built.properties.obs_outcome, 'ok', 'el canonico gana; no se corrompe el loop de evals');
  assert.ok(!('$ai_input' in built.properties), 'namespace $ai_ reservado: bloqueado con contenido OFF');
  assert.equal(built.properties.feature, 'chat', 'prop de negocio legitima si pasa');
});

test('buildGenerationEvent: distinctId con forma de email -> anonymous', () => {
  const built = buildGenerationEvent({ model: 'claude-opus-4-8', outcome: 'ok', distinctId: 'x@y.com' });
  assert.equal(built.distinctId, 'anonymous');
});
