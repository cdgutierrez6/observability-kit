import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFlagRecord, writeFlagRecord } from './flagRecord.mjs';

test('buildFlagRecord da forma de candidato-a-caso valida', () => {
  const rec = buildFlagRecord({
    outcome: 'refusal',
    model: 'claude-opus-4-8',
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 },
    cost: { known: true, usd: 0.0025 },
    input: [{ role: 'user', content: 'contacta a leak@example.com' }],
    output: [{ type: 'text', text: 'no puedo' }],
    reason: 'refusal',
    qualitySignal: 3,
    meta: { traceId: 't1', generationId: 'g1', spanName: 'chat', distinctId: 'u1' },
  });
  assert.ok(typeof rec.ts === 'string' && rec.ts.includes('.'), 'timestamp con ms');
  assert.equal(rec.reason, 'refusal');
  assert.equal(rec.outcome, 'refusal');
  assert.equal(rec.model, 'claude-opus-4-8');
  assert.equal(rec.produced_by, 'claude-opus-4-8');
  assert.equal(rec.trace_id, 't1');
  assert.equal(rec.generation_id, 'g1');
  assert.equal(rec.quality_signal, 3);
  assert.equal(rec.tokens.input, 100);
  assert.equal(rec.tokens.output, 50);
  assert.equal(rec.cost_usd, 0.0025);
});

test('buildFlagRecord scrubbea input y output', () => {
  const rec = buildFlagRecord({
    outcome: 'error', model: 'claude-opus-4-8',
    input: [{ role: 'user', content: 'mi correo leak@example.com' }],
    output: 'token sk-ant-api03-secretsecret123456789',
  });
  const blob = JSON.stringify(rec);
  assert.ok(!blob.includes('leak@example.com'), 'input scrubbeado');
  assert.ok(!blob.includes('sk-ant-api03-secretsecret123456789'), 'output scrubbeado');
});

test('writeFlagRecord anexa JSONL en el dir', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'obs-flag-'));
  try {
    const rec1 = buildFlagRecord({ outcome: 'error', model: 'm', reason: 'error' });
    const rec2 = buildFlagRecord({ outcome: 'refusal', model: 'm', reason: 'refusal' });
    await writeFlagRecord(rec1, dir);
    await writeFlagRecord(rec2, dir);
    const content = await readFile(join(dir, 'flagged.jsonl'), 'utf8');
    const lines = content.trim().split('\n');
    assert.equal(lines.length, 2, 'dos lineas anexadas');
    assert.equal(JSON.parse(lines[0]).reason, 'error');
    assert.equal(JSON.parse(lines[1]).reason, 'refusal');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writeFlagRecord sin dir es no-op y no lanza', async () => {
  await assert.doesNotReject(async () => {
    await writeFlagRecord({ a: 1 }, '');
    await writeFlagRecord({ a: 1 }, undefined);
  });
});
