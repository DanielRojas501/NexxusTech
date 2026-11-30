import { createApp } from './app.js';
import { config } from './config.js';
import { runDuePayouts } from './connect.js';

const app = createApp();
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`API server listening on port ${config.port} (${config.isProduction ? 'production' : 'development'})`);
});

// Pago a asesores 24 h después de impartida la sesión, sin queja (Fase 4). Cada transferencia lleva
// llave de idempotencia y se reclama con un UPDATE condicional: varias réplicas no pagan dos veces.
setInterval(() => void runDuePayouts().catch((error: unknown) =>
  console.error('[connect] Falló la ronda de pagos:', error instanceof Error ? error.message : error)), 15 * 60_000).unref();

// Cierre ordenado cuando la plataforma reinicia el contenedor (deploys, escalado).
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} recibido, cerrando…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
