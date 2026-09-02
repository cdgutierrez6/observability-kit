// index.mjs — UNICA superficie publica del kit.
//
// Los consumidores importan SOLO de aqui (o de los subpaths declarados en
// package.json#exports). Mover archivos internos no rompe apps: este barrel
// controla el contrato.

// --- Configuracion (composition root) ---
export { config } from './config.mjs';

// --- Scrubbing (PII/secretos) ---
export { scrub, createScrubber } from './scrub.mjs';
export { scrubSentryEvent } from './sentry/scrubEvent.mjs';

// --- Sentry ---
export { captureError } from './sentry/capture.mjs';

// --- PostHog ---
export { getPostHogServer, shutdownPostHogServer } from './posthog/server.mjs';
export { getPostHogBrowser } from './posthog/client.mjs';
export { capture } from './posthog/capture.mjs';

// --- LLM analytics ---
export { computeCost, registerPricing, normalizeModelId, knownModels, PRICES_UPDATED } from './llm/cost.mjs';
export { buildGenerationEvent } from './llm/event.mjs';
export { trackClaude } from './llm/trackClaude.mjs';
export { trackClaudeStream } from './llm/trackClaudeStream.mjs';
export { buildFlagRecord, writeFlagRecord } from './llm/flagRecord.mjs';
