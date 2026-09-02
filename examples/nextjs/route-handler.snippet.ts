// EJEMPLO — route handler POST /api/chat que envuelve la llamada a Claude con
// trackClaude. Copia a app/api/chat/route.ts y adapta.
//
// Puntos clave:
//   1) trackClaude(params, invoke, options): invoke es un THUNK que ejecuta la
//      llamada; el retorno pasa intacto (passthrough). Un error del negocio se
//      RE-LANZA (aqui lo traducimos a 500).
//   2) FLUSH en serverless (gotcha): posthog-node batchea. En un handler de vida
//      corta DEBES await getPostHogServer().flush() en finally, o los eventos no
//      se envian.
//   3) captureContent es opt-in por request (o global via OBS_CAPTURE_CONTENT).
//   4) distinctId NUNCA es un email; usa un id opaco/hasheado.

import Anthropic from '@anthropic-ai/sdk';
import { trackClaude, getPostHogServer } from '@cristian/observability-kit';

const client = new Anthropic(); // toma ANTHROPIC_API_KEY del entorno

export async function POST(req: Request) {
  const { message, userId } = await req.json();

  const params = {
    model: 'claude-opus-4-8',
    max_tokens: 1024,
    messages: [{ role: 'user' as const, content: String(message ?? '') }],
  };

  try {
    const response = await trackClaude(
      params,
      (p) => client.messages.create(p), // THUNK: el kit no toca tu cliente/retries/betas
      {
        spanName: 'chat',
        traceId: req.headers.get('x-request-id') ?? undefined,
        distinctId: userId ?? 'anonymous', // id opaco, jamas un email
        // captureContent: true, // opt-in explicito; aun asi va scrubbeado
      },
    );

    // response es EXACTAMENTE lo que devolvio client.messages.create.
    const text = response.content
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('');

    return Response.json({ text });
  } catch (err) {
    // trackClaude ya lo capturo a Sentry y emitio el evento is_error; aqui solo
    // traducimos a HTTP. Mensaje generico al cliente (backend-senior).
    return Response.json({ error: 'Error interno' }, { status: 500 });
  } finally {
    // Serverless: drena los eventos batcheados antes de que muera la funcion.
    await getPostHogServer().then((ph) => ph.flush());
  }
}

// --- Streaming (patron correcto) -----------------------------------------
// trackClaude NO maneja streaming (lanza si params.stream===true). Para stream:
//
//   import { trackClaudeStream } from '@cristian/observability-kit';
//   const stream = client.messages.stream(params);
//   for await (const evt of stream) { /* enviar chunks al cliente */ }
//   const final = await stream.finalMessage(); // trae usage acumulado
//   await trackClaudeStream(final, { model: params.model, params, spanName: 'chat', distinctId: userId });
//   await (await getPostHogServer()).flush();
