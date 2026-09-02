import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub, createScrubber } from './scrub.mjs';

const REDACTED = '[REDACTED]';

test('redacta email dentro de un string', () => {
  const out = scrub('escribe a juan.perez@example.com por favor');
  assert.ok(!out.includes('juan.perez@example.com'));
  assert.ok(out.includes(REDACTED));
});

test('redacta api key estilo sk-ant y sk-', () => {
  const out = scrub('key: sk-ant-api03-abcdefghijklmnop1234567890 y sk-abcdefghijklmnop1234');
  assert.ok(!out.includes('sk-ant-api03'));
  assert.ok(!out.includes('sk-abcdefghijklmnop1234'));
});

test('redacta Authorization: Bearer <token>', () => {
  const out = scrub('Authorization: Bearer abcDEF123.token_value-xyz');
  assert.ok(out.includes('Bearer [REDACTED]'));
  assert.ok(!out.includes('abcDEF123.token_value-xyz'));
});

test('redacta un JWT', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
  const out = scrub(`token=${jwt}`);
  assert.ok(!out.includes(jwt));
  assert.ok(out.includes(REDACTED));
});

test('redacta un numero de tarjeta valido por Luhn', () => {
  // 4111 1111 1111 1111 es un numero de prueba Visa valido por Luhn.
  const out = scrub('pago con 4111 1111 1111 1111 hoy');
  assert.ok(!out.includes('4111 1111 1111 1111'));
  assert.ok(out.includes(REDACTED));
});

test('denylist por NOMBRE de clave redacta el valor sea cual sea su forma', () => {
  const input = {
    password: 'hunter2',
    Authorization: 'Bearer whatever',
    api_key: 'plainstring',
    'set-cookie': ['a=1', 'b=2'],
    nested: { clientSecret: { deep: 'x' } },
  };
  const out = scrub(input);
  assert.equal(out.password, REDACTED);
  assert.equal(out.Authorization, REDACTED);
  assert.equal(out.api_key, REDACTED);
  assert.equal(out['set-cookie'], REDACTED);
  assert.equal(out.nested.clientSecret, REDACTED);
});

test('PRESERVA numeros que NO son secretos (token counts, costos, latencias, ids)', () => {
  const input = {
    $ai_input_tokens: 1234,
    $ai_output_tokens: 5678,
    cache_read_input_tokens: 900000,
    $ai_total_cost_usd: 0.0175,
    $ai_latency: 1.23,
    $ai_trace_id: '3f1a2b4c-5d6e-7f80-9a1b-2c3d4e5f6071',
    $ai_max_tokens: 4096,
  };
  const out = scrub(input);
  assert.equal(out.$ai_input_tokens, 1234);
  assert.equal(out.$ai_output_tokens, 5678);
  assert.equal(out.cache_read_input_tokens, 900000);
  assert.equal(out.$ai_total_cost_usd, 0.0175);
  assert.equal(out.$ai_latency, 1.23);
  assert.equal(out.$ai_trace_id, '3f1a2b4c-5d6e-7f80-9a1b-2c3d4e5f6071');
  assert.equal(out.$ai_max_tokens, 4096);
});

test('un numero largo que NO pasa Luhn se preserva (no se confunde con tarjeta)', () => {
  // trace id numerico de 16 digitos que no es tarjeta valida.
  const out = scrub('id 1234567890123456 fin');
  assert.ok(out.includes('1234567890123456'), 'no debe redactar un id no-Luhn');
});

test('es INMUTABLE: no muta la entrada', () => {
  const input = { email: 'a@b.com', keep: 1, arr: [{ email: 'c@d.com' }] };
  const snapshot = JSON.parse(JSON.stringify(input));
  const out = scrub(input);
  assert.deepEqual(input, snapshot, 'la entrada no debe cambiar');
  assert.notEqual(out, input);
  assert.notEqual(out.arr, input.arr);
});

test('sobrevive un objeto CICLICO sin desbordar la pila', () => {
  const a = { name: 'root', email: 'x@y.com' };
  a.self = a; // ciclo
  let out;
  assert.doesNotThrow(() => { out = scrub(a); });
  assert.equal(out.self, REDACTED, 'el ciclo se corta con el token');
  assert.ok(!out.email.includes('x@y.com'));
});

test('sobrevive objetos MUY profundos sin desbordar', () => {
  let deep = { v: 'sk-ant-abcdefghijklmnop1234567890' };
  for (let i = 0; i < 100; i++) deep = { child: deep };
  assert.doesNotThrow(() => scrub(deep));
});

test('recorre arrays y objetos anidados', () => {
  const out = scrub({ users: [{ email: 'a@b.com' }, { email: 'c@d.com' }] });
  assert.ok(!JSON.stringify(out).includes('a@b.com'));
  assert.ok(!JSON.stringify(out).includes('c@d.com'));
});

test('preserva booleans, null y numeros primitivos', () => {
  assert.equal(scrub(true), true);
  assert.equal(scrub(false), false);
  assert.equal(scrub(null), null);
  assert.equal(scrub(42), 42);
});

test('createScrubber acepta extraPatterns (p.ej. cedula CO) sin forkear', () => {
  const scrubCedula = createScrubber({ extraPatterns: [[/\bCC\s?\d{6,10}\b/g, '[CC]']] });
  const out = scrubCedula('cliente CC 1094567890 registrado');
  assert.ok(out.includes('[CC]'));
  assert.ok(!out.includes('1094567890'));
});

test('createScrubber acepta extraDenyKeys y redactionToken custom', () => {
  const s = createScrubber({ extraDenyKeys: ['ssn'], redactionToken: '***' });
  const out = s({ ssn: '123-45-6789', ok: 5 });
  assert.equal(out.ssn, '***');
  assert.equal(out.ok, 5);
});
