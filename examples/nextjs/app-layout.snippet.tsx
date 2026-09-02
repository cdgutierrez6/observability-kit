// EJEMPLO — donde montar el PostHogProvider en app/layout.tsx.
// Minimo: envuelve {children} con el provider consent-aware.

import { PostHogProvider } from './providers/PostHogProvider';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <PostHogProvider>
          {children}
        </PostHogProvider>
      </body>
    </html>
  );
}

// Sentry no se monta aqui: se inicializa via los archivos de instrumentacion en
// la RAIZ del app (instrumentation.ts, instrumentation-client.ts, sentry.*.config.ts).
// Ver src/sentry/templates/*.
