/**
 * A-2: el cobro de una reserva queda ligado a UNA sesión de Checkout, la reserva no se puede
 * tocar mientras se paga y cualquier cobro que no se pueda cumplir se reembolsa solo.
 * Stripe se sustituye por un cliente falso (sin red); el webhook sí verifica la firma real.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import Stripe from 'stripe';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
process.env.BOOKING_PAYMENTS_ENABLED = 'true';

const { createApp } = await import('../app.js');
const { setStripeClient } = await import('../stripeService.js');
const { db } = await import('../db.js');

// ---- Stripe falso ----------------------------------------------------------
interface FakeSession { id: string; url: string; status: 'open' | 'complete' | 'expired'; expires_at: number; metadata: Record<string, string>; amount_total: number }
const sessions = new Map<string, FakeSession>();
const refunds: Array<{ payment_intent: string; idempotencyKey?: string }> = [];
const expiredCalls: string[] = [];
let created = 0;
const realStripe = new Stripe('sk_test_dummy');
const fakeStripe = {
  webhooks: realStripe.webhooks,
  checkout: {
    sessions: {
      async create(params: Stripe.Checkout.SessionCreateParams) {
        await new Promise((resolve) => setTimeout(resolve, 5)); // que dos clics se encimen de verdad
        const id = `cs_test_${++created}`;
        const session: FakeSession = {
          id,
          url: `https://checkout.stripe.test/${id}`,
          status: 'open',
          expires_at: params.expires_at!,
          metadata: params.metadata as Record<string, string>,
          amount_total: params.line_items![0].price_data!.unit_amount!,
        };
        sessions.set(id, session);
        return session;
      },
      async retrieve(id: string) {
        return sessions.get(id)!;
      },
      async expire(id: string) {
        expiredCalls.push(id);
        sessions.get(id)!.status = 'expired';
        return sessions.get(id)!;
      },
    },
  },
  refunds: {
    async create(params: { payment_intent: string }, options?: { idempotencyKey?: string }) {
      refunds.push({ payment_intent: params.payment_intent, idempotencyKey: options?.idempotencyKey });
      return { id: `re_${refunds.length}` };
    },
  },
};

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(() => {
  setStripeClient(fakeStripe as unknown as Stripe);
  server = createApp().listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function call(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

let counter = 0;
async function register() {
  const reply = await call('POST', '/api/auth/register', undefined, { email: `bc${++counter}@example.com`, password: 'Sup3rSecret!', accept_terms: true });
  assert.equal(reply.status, 201);
  return { token: reply.body.token as string, id: reply.body.user.id as string };
}

const futureDate = () => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
async function newBooking(rate = 300) {
  const tutor = await register();
  const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Prueba', subjects_offered: ['calculo'], hourly_rate: rate });
  await db.query("UPDATE tutor_profiles SET stripe_account_id = 'acct_' || id, payouts_enabled = true WHERE id = $1", [profile.body.id]);
  const student = await register();
  const booking = await call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), time: '10:00', hours: 1 });
  assert.equal(booking.status, 201);
  return { student, booking: booking.body as { id: string; total_amount: number } };
}
const checkout = (token: string, bookingId: string) =>
  call('POST', '/api/functions/createCheckoutSession', token, { kind: 'booking', booking_id: bookingId });

async function sendEvent(type: string, session: Partial<FakeSession> & { id: string }, extra: Record<string, unknown> = {}) {
  const event = {
    id: `evt_${Math.random().toString(36).slice(2)}`,
    object: 'event',
    type,
    created: Math.floor(Date.now() / 1000),
    data: { object: { object: 'checkout.session', mode: 'payment', currency: 'mxn', payment_status: 'paid', payment_intent: `pi_${session.id}`, ...session, ...extra } },
  };
  const payload = JSON.stringify(event);
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  const response = await fetch(`${baseUrl}/api/stripe/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header }, body: payload,
  });
  assert.equal(response.status, 200);
}

// ---------------------------------------------------------------------------
describe('A-2: una reserva, una sesión de pago', () => {
  it('dos intentos seguidos devuelven la misma URL y la reserva queda bloqueada', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    const second = await checkout(student.token, booking.id);
    assert.equal(first.status, 200);
    assert.equal(second.body.url, first.body.url, 'no se crea un segundo cobro');
    const stored = await call('GET', `/api/entities/Booking/${booking.id}`, student.token);
    assert.equal(stored.body.status, 'awaiting_payment');
    assert.equal(stored.body.stripe_session_id, first.body.id);
    // La sesión vive ~31 min (Stripe exige ≥ 30).
    const ttl = sessions.get(first.body.id)!.expires_at - Date.now() / 1000;
    assert.ok(ttl > 30 * 60 && ttl <= 31 * 60 + 5, `expires_at fuera de rango: ${ttl}`);

    assert.equal((await call('PATCH', `/api/entities/Booking/${booking.id}`, student.token, { hours: 2 })).status, 409);
    assert.equal((await call('DELETE', `/api/entities/Booking/${booking.id}`, student.token)).status, 409);
  });

  it('dos clics simultáneos dejan una sola sesión viva y los dos reciben la misma', async () => {
    const { student, booking } = await newBooking();
    const before = created;
    const [a, b] = await Promise.all([checkout(student.token, booking.id), checkout(student.token, booking.id)]);
    assert.equal(a.status, 200);
    assert.equal(a.body.url, b.body.url);
    const stored = await call('GET', `/api/entities/Booking/${booking.id}`, student.token);
    assert.equal(stored.body.stripe_session_id, a.body.id);
    const mine = [...sessions.values()].filter((s) => Number(s.id.split('_').pop()) > before);
    assert.ok(mine.every((s) => s.id === a.body.id || s.status === 'expired'), 'la sesión sobrante se expira en Stripe');
  });

  it('una sesión por vencer se expira en Stripe antes de crear otra', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    sessions.get(first.body.id)!.expires_at = Math.floor(Date.now() / 1000) + 30; // le quedan 30 s
    const second = await checkout(student.token, booking.id);
    assert.notEqual(second.body.id, first.body.id);
    assert.ok(expiredCalls.includes(first.body.id), 'la sesión vieja se expira, no se deja viva');
    const stored = await call('GET', `/api/entities/Booking/${booking.id}`, student.token);
    assert.equal(stored.body.stripe_session_id, second.body.id);
  });

  it('si la sesión ya se pagó (falta el webhook) responde 409 en vez de cobrar otra vez', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    sessions.get(first.body.id)!.status = 'complete';
    assert.equal((await checkout(student.token, booking.id)).status, 409);
  });

  it('una sesión vencida (webhook checkout.session.expired) libera la reserva', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    await sendEvent('checkout.session.expired', { id: first.body.id }, { payment_status: 'unpaid' });
    const stored = await call('GET', `/api/entities/Booking/${booking.id}`, student.token);
    assert.equal(stored.body.status, 'pending');
    assert.equal(stored.body.stripe_session_id, undefined);
    assert.equal((await call('PATCH', `/api/entities/Booking/${booking.id}`, student.token, { hours: 2 })).status, 200);
  });
});

describe('A-2: cobros que no se pueden cumplir se reembolsan', () => {
  it('el pago de la sesión vigente confirma; un segundo pago se reembolsa una sola vez', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    const session = sessions.get(first.body.id)!;
    await sendEvent('checkout.session.completed', session);
    assert.equal((await call('GET', `/api/entities/Booking/${booking.id}`, student.token)).body.status, 'confirmed');
    assert.equal(refunds.filter((r) => r.payment_intent === `pi_${session.id}`).length, 0, 'el pago legítimo no se reembolsa');

    // Otra sesión (otra pestaña, otro día) cobra la misma reserva: ya estaba pagada.
    const stray = { ...session, id: 'cs_test_stray' };
    await sendEvent('checkout.session.completed', stray);
    await sendEvent('checkout.session.completed', stray); // reintento de Stripe con otro event.id
    const strayRefunds = refunds.filter((r) => r.payment_intent === 'pi_cs_test_stray');
    assert.ok(strayRefunds.length >= 1);
    assert.ok(strayRefunds.every((r) => r.idempotencyKey === 'refund:cs_test_stray'), 'la llave evita el doble reembolso en Stripe');
  });

  it('un monto distinto se reembolsa y no confirma', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    const session = sessions.get(first.body.id)!;
    await sendEvent('checkout.session.completed', { ...session, amount_total: session.amount_total - 100 });
    assert.notEqual((await call('GET', `/api/entities/Booking/${booking.id}`, student.token)).body.status, 'confirmed');
    assert.ok(refunds.some((r) => r.payment_intent === `pi_${session.id}`));
  });

  it('el pago de una reserva que ya no existe se reembolsa', async () => {
    const { student, booking } = await newBooking();
    assert.equal((await call('DELETE', `/api/entities/Booking/${booking.id}`, student.token)).status, 204);
    await sendEvent('checkout.session.completed', {
      id: 'cs_test_ghost',
      amount_total: Math.round(booking.total_amount * 100),
      metadata: { kind: 'booking', user_id: student.id, booking_id: booking.id },
    });
    assert.ok(refunds.some((r) => r.payment_intent === 'pi_cs_test_ghost'));
  });

  it('un pago asíncrono todavía sin acreditar no confirma ni reembolsa', async () => {
    const { student, booking } = await newBooking();
    const first = await checkout(student.token, booking.id);
    const session = sessions.get(first.body.id)!;
    await sendEvent('checkout.session.completed', session, { payment_status: 'unpaid' });
    assert.equal((await call('GET', `/api/entities/Booking/${booking.id}`, student.token)).body.status, 'awaiting_payment');
    assert.ok(!refunds.some((r) => r.payment_intent === `pi_${session.id}`));
    await sendEvent('checkout.session.async_payment_succeeded', session);
    assert.equal((await call('GET', `/api/entities/Booking/${booking.id}`, student.token)).body.status, 'confirmed');
  });
});
