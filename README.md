# observability-kit

Kit reutilizable para darle a cualquier app **Next.js/Node** en ~10 min:

- **Sentry** — errores + performance, con scrubbing de PII incrustado.
- **PostHog** — analitica de producto + **analitica de llamadas a Claude** (tokens, costo, latencia, outcome).
- **Loop hacia [claude-evals](../claude-evals)** — una generacion mala/flagged se vuelve senal (candidato a caso dorado).

## Principios no negociables (probados, no declarados)

1. **No-op seguro.** Sin `SENTRY_DSN` / `POSTHOG_KEY`, TODO es no-op silencioso. La app corre igual. *(Tambien si el peer no esta instalado: import perezoso guardado.)*
2. **PII/secretos NUNCA en telemetria.** Scrubbing por defecto. Prompts/outputs de IA se capturan **solo con opt-in** y **aun asi** pasan por el scrubber.
3. **Nucleo puro testeable offline.** `scrub`, `cost`, `event`, `flagRecord` no tocan red. CI corre sin secretos, sin red y sin instalar los peers.

Cero dependencias propias. `@sentry/nextjs`, `posthog-js`, `posthog-node`, `@anthropic-ai/sdk` son **peer deps opcionales**: instalas solo lo que uses.

---

## Receta de adopcion (Next.js App Router, ~10 min)

### 1. Instalar

```bash
# El kit es `private` (NO publicado en npm). Instalalo desde la carpeta local:
npm i "file:../observability-kit"   # o `npm link`, o copia src/ al app
# los peers que vayas a usar (todos opcionales):
npm i @sentry/nextjs posthog-js posthog-node @anthropic-ai/sdk
```

> Tras `file:`, el paquete se instala bajo su nombre (`@cristian/observability-kit`), así que los `import` de abajo funcionan sin cambios. Deuda anotada: aún no se shippean tipos `.d.ts` → los consumidores TypeScript verán `any` en la superficie pública.

### 2. Variables de entorno

Copia `.env.example` a `.env.local` y llena lo que uses. **Todo vacio = no-op total.** Cada clave documenta de donde sacarla y su implicacion de privacidad.

> Nota: `SENTRY_DSN` y la **project key** de PostHog (`phc_...`) son claves de **ingest publico-seguras** — exponerlas como `NEXT_PUBLIC_` es lo esperado. `SENTRY_AUTH_TOKEN` (source maps) es **secreto**: solo CI/servidor, nunca `NEXT_PUBLIC_`.

### 3. Sentry (4 archivos en la RAIZ del app)

Copia desde `src/sentry/templates/` (quita el sufijo `.template`) a la raiz de tu app:

| Template | Copiar como | Runtime |
|---|---|---|
| `instrumentation.ts.template` | `instrumentation.ts` | server + edge (register + `onRequestError`) |
| `instrumentation-client.ts.template` | `instrumentation-client.ts` | navegador (reemplaza `sentry.client.config`) |
| `sentry.server.config.ts.template` | `sentry.server.config.ts` | Node |
| `sentry.edge.config.ts.template` | `sentry.edge.config.ts` | edge (opcional) |

Cada uno delega el scrubbing en `scrubSentryEvent` del kit en **una linea** (`beforeSend: (e) => scrubSentryEvent(e)`). No reimplementes la redaccion en el template: si lo editas y la rompes, pierdes el scrubbing en silencio. Para source maps, envuelve tu `next.config` con `withSentryConfig` (ver `next.config.template.mjs`).

> Alternativa: `npx @sentry/wizard@latest -i nextjs` genera los archivos base; luego reemplaza cada `beforeSend` por `scrubSentryEvent`.

### 4. PostHog (provider consent-aware en el layout)

- Copia `examples/nextjs/posthog-provider.snippet.tsx` -> `app/providers/PostHogProvider.tsx`.
- Montalo en `app/layout.tsx` (ver `examples/nextjs/app-layout.snippet.tsx`).

Arranca en **opt-out**: solo captura tras consentimiento explicito (banner que declina lo no-esencial por defecto). Autocapture y session recording estan **apagados**.

### 5. Envolver la llamada a Claude

En tu route handler (ver `examples/nextjs/route-handler.snippet.ts`):

```ts
import { trackClaude, getPostHogServer } from '@cristian/observability-kit';

const response = await trackClaude(
  params,                              // el objeto EXACTO de messages.create (solo se lee)
  (p) => client.messages.create(p),    // THUNK: tu cliente/retries/betas intactos
  { spanName: 'chat', traceId, distinctId },
);
// response === lo que devolvio messages.create (passthrough, sin mutar)

// Serverless: drena los eventos batcheados antes de que muera la funcion.
await (await getPostHogServer()).flush();
```

Listo. Sin keys configuradas, `trackClaude` devuelve el retorno sin tocar nada.

---

## Contrato de `trackClaude`

`trackClaude(params, invoke, options?) => Promise<T>` (T = lo que `invoke` devuelve).

| Regla | Comportamiento |
|---|---|
| **Passthrough** | Devuelve el MISMO objeto que resolvio `invoke`, por referencia, sin clonar ni mutar. |
| **Re-throw** | Si `invoke` rechaza: captura a Sentry (scrubbeado) + emite evento `is_error`, y **relanza el error original**. Solo los errores de la propia telemetria se tragan. |
| **No-op** | Sin observabilidad: devuelve `invoke(params)` sin trabajo extra. |
| **Streaming** | **No** aqui. Si `params.stream===true`, lanza un error de dev apuntando a `trackClaudeStream` (fallar fuerte > emitir basura). |

`options`: `{ traceId, parentId, spanName, distinctId, properties, flagged, qualitySignal, captureContent, extractUsage, flaggedDir, tier, baseUrl }`.

---

## Privacidad — que se captura y que NO

| Dato | Por defecto | Notas |
|---|---|---|
| Tokens (input/output/cache) | **Si** | Numeros; nunca contenido. |
| Costo USD | **Si** | Calculado por el kit (`cost.mjs`), fuente = skill claude-api. |
| Latencia, modelo, outcome, stop_reason | **Si** | Metadata. |
| Parametros (max_tokens, temperature, stream) | **Si** | Utiles para segmentar. |
| **Prompt / output del usuario** (`$ai_input`, `$ai_output_choices`) | **NO** | Solo con `OBS_CAPTURE_CONTENT=1` o `options.captureContent:true`. **Aun asi pasa por el scrubber.** |
| PII/secretos (email, api keys, Bearer, JWT, tarjetas, cookies, Authorization) | **Redactado** | Doble mecanismo: por valor (regex + Luhn) y por nombre de clave (denylist). |
| Perfiles de persona en PostHog | **No se crean** | Eventos de backend con `$process_person_profile:false`; `distinctId` **nunca** es un email. |
| Session replay / autocapture | **Off** | Se encienden conscientemente. |

**Consentimiento:** prender `OBS_CAPTURE_CONTENT` en una app con datos de clientes exige consentimiento — **Ley 1581 de 2012 (habeas data, CO)** y **GDPR**. El default OFF es el correcto; el kit incluye un test que verifica que jamas se emite contenido sin el flag.

**LATAM:** cedula/telefono CO se agregan sin forkear:

```js
import { createScrubber } from '@cristian/observability-kit';
const scrub = createScrubber({ extraPatterns: [[/\bCC\s?\d{6,10}\b/g, '[CC]']] });
```

Documenta cada patron que agregues: hay riesgo de falso positivo (por eso no van por defecto).

---

## Loop hacia claude-evals (el objetivo de Fase 2)

El kit **emite la senal, no la juzga** (juzgar es de `llm-judge` / claude-evals; no se duplica).

```
generacion con outcome error/refusal   ─┐
  o marcada options.flagged (tu heuristica/llm-judge)  ─┤
                                          ├─> buildFlagRecord (prompt/output scrubbeados
                                          │     + tokens/costo + razon + ids + ts con ms)
                                          └─> writeFlagRecord -> JSONL en OBS_FLAGGED_DIR (offline)
```

De JSONL a caso dorado de claude-evals:

1. Setea `OBS_FLAGGED_DIR=./.observability-flagged` (gitignored: contiene payloads redactados pero sensibles).
2. Revisa `flagged.jsonl`. Cada linea es un candidato: `input`/`output` scrubbeados, `tokens`, `cost_usd`, `reason`, `produced_by`.
3. Toma un caso valioso y crea `cases/case-XXX/` en claude-evals con el prompt como task y el output como referencia de lo que NO debe pasar (o la version corregida como caso dorado).

**Query equivalente en PostHog** (el loop tambien vive alla, sin salir a disco): un insight sobre `$ai_generation` filtrado por `obs_outcome IN (refusal, error)` **o** p95 de `$ai_latency` **o** top `$ai_total_cost_usd`. Esas generaciones son las candidatas a fixture de eval.

---

## Como portar a Python / FastAPI (documentado, NO construido)

Los tres nucleos puros portan 1:1:

| Pieza | Node (este kit) | Python |
|---|---|---|
| Scrubbing | `scrub.mjs` | re-implementar (mismas reglas: regex + Luhn + denylist) |
| Costo | `cost.mjs` | re-implementar (misma tabla PRICING + multiplicadores) |
| Evento | `event.mjs` | mismas claves `$ai_*` (PostHog es agnostico) |
| Sentry | `@sentry/nextjs` | `sentry-sdk` (FastAPI integration) + `before_send` -> scrub |
| PostHog | `posthog-node` | `posthog` (python) |
| Wrapper | `trackClaude` | decorator / context manager sobre el SDK `anthropic` de Python |

El evento `$ai_generation` es **identico** porque PostHog es agnostico del lenguaje. Misma regla de no-op si faltan keys. **No se construye en v1** (por alcance).

---

## Limitaciones honestas

- **Streaming:** `trackClaude` es solo no-streaming. Para stream: consume con `client.messages.stream(...)`, y al terminar `await trackClaudeStream(await stream.finalMessage(), meta)` (el mensaje final trae el `usage` acumulado -> tokens/costo exactos, cero re-consumo). v1 registra latencia total, no time-to-first-token.
- **TTL de cache aproximado:** sin el breakdown detallado (`cache_creation.ephemeral_5m/1h`), el kit asume write de 5m (1.25x). Verifica contra facturas reales antes de confiar en paneles de costo al centavo.
- **Doble conteo de costo:** el kit envia `$ai_*_cost_usd` explicito. PostHog tambien puede calcular costo desde tokens+modelo, pero su tabla de precios suele NO tener los modelos nuevos (opus-4-8, opus-5) -> por eso lo proveemos. **No** habilites tambien el override de precio de PostHog para estos eventos, y **no** montes el wrapper `posthog-ai` encima de `trackClaude` (emitiria dos `$ai_generation` por llamada). Envuelve la llamada mas externa, no dentro de un loop de retries manual.
- **Precios = snapshot** (`PRICES_UPDATED` en `cost.mjs`, hoy `2026-06-24`). Un test dispara alarma si pasan >12 meses. Refresca desde la skill claude-api. La fuente de verdad de gasto real es la Admin Usage/Cost API de Anthropic (reconciliacion).
- **Tokens de reasoning:** Anthropic no expone un conteo separado de thinking (se factura dentro de `output_tokens`). No se fabrica `$ai_reasoning_tokens`.
- **NIH check:** PostHog tiene un paquete oficial `posthog-ai`. Construimos este wrapper delgado a proposito por tres razones concretas: (a) necesitamos la senal `obs_outcome` moldeada para claude-evals, (b) no confiamos en la tabla de precios de PostHog para modelos nuevos, (c) queremos los invariantes no-op/scrub bajo nuestros propios tests. Si adoptas `posthog-ai`, sigues necesitando `cost.mjs` y `scrub.mjs`.

---

## Estructura

```
src/
  index.mjs            barrel (unica superficie publica)
  config.mjs           composition root; lee env; flags isSentryEnabled/isPostHogEnabled
  internal/safe.mjs    safe(fn,fallback) + warnOnce: la telemetria NUNCA lanza
  scrub.mjs            PURO: redaccion PII/secretos (valor + nombre de clave)
  sentry/
    scrubEvent.mjs     redacta un evento Sentry (el invariante sobrevive al copy-paste)
    capture.mjs        captureError (lazy import de @sentry/nextjs)
    templates/*        archivos a copiar a la RAIZ del app
  posthog/
    server.mjs         singleton posthog-node (null-object + lazy import)
    client.mjs         posthog-js consent-aware (browser)
    capture.mjs        capture(): unico punto de salida, scrubbea todo
  llm/
    cost.mjs           PURO: precios (fuente unica) + computeCost + registerPricing
    event.mjs          PURO: forma del evento $ai_generation
    trackClaude.mjs    wrapper no-streaming (passthrough + re-throw + no-op)
    trackClaudeStream.mjs  emisor solo-emision para streaming
    flagRecord.mjs     PURO buildFlagRecord + writeFlagRecord (loop a claude-evals)
    emitGeneration.mjs (interno) emisor compartido por ambos wrappers
examples/nextjs/*      snippets: provider, layout, route handler
```

## Tests (offline)

```bash
npm test
```

Corre `node --test` sobre los `*.test.mjs` (nucleo puro + adaptadores con clientes MOCK). Sin red, sin secretos, sin instalar los peers. Es el mismo gate que corre CI.

---

## English Summary

Zero-dependency, offline-tested observability kit for **Next.js / Node.js** apps using **Sentry** (PII-scrubbed errors), **PostHog** (consent-aware analytics + Claude API token/cost/latency tracking), and a feedback loop into `claude-evals`. Safe no-op when keys are unset.

---

## Support & License

- **GitHub Sponsors:** [Sponsor `@cdgutierrez6`](https://github.com/sponsors/cdgutierrez6)
- **License:** MIT — see [LICENSE](LICENSE).
