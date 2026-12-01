/**
 * BOOKING_PAYMENTS_ENABLED: el cobro de asesorías se puede apagar sin tocar el resto de Stripe.
 * Va en su propio archivo porque la configuración se lee una sola vez al importar el servidor.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
process.env.BOOKING_PAYMENTS_ENABLED = 'false';

const { createApp } = await import('../app.js');
const { db } = await import('../db.js');

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(() => {
  server = createApp().listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function post(path: string, body: unknown, token?: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

let counter = 0;
async function register() {
  const email = `bp${++counter}@example.com`;
  const reply = await post('/api/auth/register', { email, password: 'Sup3rSecret!', accept_terms: true });
  assert.equal(reply.status, 201);
  // Con el cobro apagado, reservar es una solicitud y exige correo verificado (Fase 3).
  await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  return reply.body.token as string;
}

describe('Pago de asesorías desactivado (BOOKING_PAYMENTS_ENABLED=false)', () => {
  it('el checkout de una reserva válida responde 503 y no llega a Stripe', async () => {
    const tutor = await register();
    const profile = await post('/api/entities/TutorProfile', { full_name: 'Ing. Prueba', subjects_offered: ['calculo'], hourly_rate: 300 }, tutor);
    assert.equal(profile.status, 201);
    const student = await register();
    const date = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const booking = await post('/api/entities/Booking', { tutor_id: profile.body.id, date, hours: 1 }, student);
    assert.equal(booking.status, 201);

    const checkout = await post('/api/functions/createCheckoutSession', { kind: 'booking', booking_id: booking.body.id }, student);
    assert.equal(checkout.status, 503);
    assert.match(checkout.body.error, /asesorías/);
  });

  it('por defecto está apagado en producción y encendido en desarrollo; "true" lo enciende', () => {
    const read = (env: Record<string, string>) => {
      const run = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', "const { config } = await import('./server/config.ts'); console.log(config.bookingPaymentsEnabled)"],
        {
          cwd: join(import.meta.dirname, '..', '..'),
          env: { PATH: process.env.PATH ?? '', DOTENV_CONFIG_PATH: 'no-existe.env', JWT_SECRET: 'a'.repeat(48), ...env },
          encoding: 'utf8',
        },
      );
      assert.equal(run.status, 0, run.stderr);
      return run.stdout.trim().split('\n').pop();
    };
    const production = { APP_URL: 'https://app.example.com', DATABASE_URL: 'postgres://u:p@localhost:5432/x' };
    assert.equal(read(production), 'false');
    assert.equal(read({ ...production, BOOKING_PAYMENTS_ENABLED: 'true' }), 'true');
    assert.equal(read({ NODE_ENV: 'development' }), 'true');
    assert.equal(read({ NODE_ENV: 'development', BOOKING_PAYMENTS_ENABLED: 'false' }), 'false');
  });
});
