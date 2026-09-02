// Tests de config.mjs — la raiz del invariante no-op. Verifica el gate de
// habilitacion (key + host valido), el fail-soft ante host malformado, y el
// parseo de flags. Usa el test seam __reloadConfigForTests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, __reloadConfigForTests } from './config.mjs';

const KEYS = [
  'POSTHOG_KEY', 'NEXT_PUBLIC_POSTHOG_KEY', 'POSTHOG_HOST', 'NEXT_PUBLIC_POSTHOG_HOST',
  'SENTRY_DSN', 'NEXT_PUBLIC_SENTRY_DSN', 'OBS_CAPTURE_CONTENT', 'OBS_FLAGGED_DIR', 'OBS_DEBUG',
];
function clearEnv() {
  for (const k of KEYS) delete process.env[k];
  __reloadConfigForTests();
}

test('sin env: todo deshabilitado (no-op total)', () => {
  clearEnv();
  assert.equal(config.isPostHogEnabled, false);
  assert.equal(config.isSentryEnabled, false);
  assert.equal(config.captureContentDefault, false);
  assert.equal(config.flaggedDir, '');
});

test('key + host valido -> PostHog habilitado', () => {
  clearEnv();
  process.env.POSTHOG_KEY = 'phc_x';
  process.env.POSTHOG_HOST = 'https://us.i.posthog.com';
  __reloadConfigForTests();
  assert.equal(config.isPostHogEnabled, true);
  clearEnv();
});

test('key + host MALFORMADO -> PostHog deshabilitado (no crashea)', () => {
  clearEnv();
  process.env.POSTHOG_KEY = 'phc_x';
  process.env.POSTHOG_HOST = 'not-a-url';
  __reloadConfigForTests();
  assert.equal(config.isPostHogEnabled, false);
  clearEnv();
});

test('SENTRY_DSN habilita Sentry', () => {
  clearEnv();
  process.env.SENTRY_DSN = 'https://abc@o1.ingest.sentry.io/1';
  __reloadConfigForTests();
  assert.equal(config.isSentryEnabled, true);
  clearEnv();
});

test('OBS_CAPTURE_CONTENT: truthy on / falsy off', () => {
  clearEnv();
  process.env.OBS_CAPTURE_CONTENT = 'true';
  __reloadConfigForTests();
  assert.equal(config.captureContentDefault, true);
  process.env.OBS_CAPTURE_CONTENT = '0';
  __reloadConfigForTests();
  assert.equal(config.captureContentDefault, false);
  clearEnv();
});

test('OBS_FLAGGED_DIR se recorta', () => {
  clearEnv();
  process.env.OBS_FLAGGED_DIR = '  /tmp/flags  ';
  __reloadConfigForTests();
  assert.equal(config.flaggedDir, '/tmp/flags');
  clearEnv();
});
