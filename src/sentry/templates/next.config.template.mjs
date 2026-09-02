// REFERENCIA (no es codigo runtime del kit). Muestra como envolver tu
// next.config con withSentryConfig para subir source maps en el build.
//
// SENTRY_AUTH_TOKEN es SECRETO: solo en CI/servidor, NUNCA como NEXT_PUBLIC_.
// Sin el token, el build funciona igual pero no sube source maps (los stack
// traces en produccion quedan minificados).

import { withSentryConfig } from '@sentry/nextjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // ...tu configuracion de Next.js
};

export default withSentryConfig(nextConfig, {
  // Consola Sentry -> Settings -> Projects (slug) y Settings -> General (org).
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN, // solo CI/server

  // Sube source maps solo si hay token (evita romper builds locales sin secreto).
  silent: !process.env.CI,
  // Oculta los source maps del bundle publico tras subirlos.
  sourcemaps: { deleteSourcemapsAfterUpload: true },
  // Menos ruido de logs del plugin.
  disableLogger: true,
});
