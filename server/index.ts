import { createApp } from './app.js';
import { config } from './config.js';
import { runDuePayouts } from './connect.js';
import { db } from './db.js';
import { purgeOldEvents } from './store.js';

const app = createApp();
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`API server listening on port ${config.port} (${config.isProduction ? 'production' : 'development'})`);
});

const logError = (label: string) => (error: unknown) =>
  console.error(label, error instanceof Error ? error.message : error);

// Pago a asesores 24 h después de impartida la sesión, sin queja (Fase 4). Cada transferencia lleva
// llave de idempotencia y se reclama con un UPDATE condicional: varias réplicas no pagan dos veces.
const payouts = setInterval(() => void runDuePayouts().catch(logError('[connect] Falló la ronda de pagos:')), 15 * 60_000);
// Retención del embudo (Fase 6): eventos de más de 13 meses.
const retention = setInterval(() => void purgeOldEvents().catch(logError('[events] Falló la limpieza:')), 24 * 60 * 60_000);

// Cierre ordenado (B-10): deja de aceptar peticiones, espera las que están en curso y cierra la base.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} recibido, cerrando…`);
    clearInterval(payouts);
    clearInterval(retention);
    server.close(() => {
      db.close().catch(logError('[db] Error al cerrar:')).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
