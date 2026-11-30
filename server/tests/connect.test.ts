/**
 * Fase 4: asesorías con Stripe Connect. No se reserva con pago a un asesor sin cuenta lista; el
 * alumno paga la tarifa + 15 %; la transferencia al asesor sale solo tras "impartida"; cancelar
 * reembolsa según la política. Stripe es un cliente falso; el webhook verifica la firma real.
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
const { runDuePayouts } = await import('../connect.js');
const store = await import('../store.js');
const { db } = await import('../db.js');

// ---- Stripe falso ----------------------------------------------------------
const accounts: string[] = [];
const transfers: Array<{ amount: number; destination: string; source_transaction?: string; transfer_group?: string; key?: string }> = [];
const refunds: Array<{ payment_intent: string; amount?: number; key?: string }> = [];
const checkoutParams: Stripe.Checkout.SessionCreateParams[] = [];
let failTransfers = false;
let refundListFails = false;
/** Reembolsos que Stripe emitió aunque la respuesta se perdió (timeout). */
const ghostRefunds: Array<{ payment_intent: string }> = [];
const realStripe = new Stripe('sk_test_dummy');
setStripeClient({
  webhooks: realStripe.webhooks,
  accounts: {
    async create(_params: unknown, options: { idempotencyKey: string }) {
      // Misma llave, misma cuenta (como Stripe).
      const id = `acct_${options.idempotencyKey.replace(/\W/g, '').slice(-12)}`;
      if (!accounts.includes(id)) accounts.push(id);
      return { id };
    },
    async retrieve(id: string) {
      return { id, payouts_enabled: true, capabilities: { transfers: 'active' } };
    },
  },
  accountLinks: { async create({ account }: { account: string }) {
    return { url: `https://connect.stripe.test/${account}` };
  } },
  paymentIntents: { async retrieve(id: string) {
    return { id, latest_charge: `ch_${id}` };
  } },
  transfers: { async create(params: { amount: number; destination: string; source_transaction?: string; transfer_group?: string }, options: { idempotencyKey: string }) {
    if (failTransfers) throw new Error('Stripe no disponible');
    transfers.push({ ...params, key: options.idempotencyKey });
    return { id: `tr_${transfers.length}` };
  } },
  refunds: {
    async create(params: { payment_intent: string; amount?: number }, options?: { idempotencyKey?: string }) {
      refunds.push({ ...params, key: options?.idempotencyKey });
      return { id: `re_${refunds.length}` };
    },
    async list({ payment_intent }: { payment_intent: string }) {
      if (refundListFails) throw new Error('Stripe no disponible');
      return { data: refunds.filter((r) => r.payment_intent === payment_intent).concat(ghostRefunds.filter((r) => r.payment_intent === payment_intent)) };
    },
  },
  checkout: { sessions: {
    async create(params: Stripe.Checkout.SessionCreateParams) {
      checkoutParams.push(params);
      return { id: `cs_test_c${checkoutParams.length}`, url: 'https://checkout.stripe.test/x', expires_at: params.expires_at };
    },
  } },
} as unknown as Stripe);

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(() => {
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
  await db.query("DELETE FROM rate_limit_hits WHERE key LIKE 'register|%'");
  const reply = await call('POST', '/api/auth/register', undefined, { email: `cn${++counter}@example.com`, password: 'Sup3rSecret!', accept_terms: true });
  assert.equal(reply.status, 201);
  return { token: reply.body.token as string, id: reply.body.user.id as string };
}

async function sendAccountUpdated(accountId: string) {
  const payload = JSON.stringify({
    id: `evt_acct_${accountId}`, object: 'event', type: 'account.updated', created: Math.floor(Date.now() / 1000),
    data: { object: { id: accountId, object: 'account', payouts_enabled: true, capabilities: { transfers: 'active' } } },
  });
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  const response = await fetch(`${baseUrl}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header }, body: payload });
  assert.equal(response.status, 200);
}

const futureDate = () => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);

/** Asesor de $150/h con Connect listo y una asesoría de 1 h ya pagada. */
async function paidBooking() {
  const tutor = await register();
  const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Connect', subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
  const onboard = await call('POST', '/api/tutor/connect', tutor.token);
  const accountId = onboard.body.url.split('/').pop();
  await sendAccountUpdated(accountId);
  const student = await register();
  const booking = await call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), time: '10:00', hours: 1 });
  assert.equal(booking.status, 201, JSON.stringify(booking.body));
  const pi = `pi_${booking.body.id.slice(0, 8)}`;
  assert.equal(await store.confirmBookingPayment(booking.body.id, student.id, `cs_${pi}`, 17_250, pi), 'confirmed');
  return { tutor, student, accountId, bookingId: booking.body.id as string, pi };
}
const status = async (id: string) => (await db.query('SELECT status FROM bookings WHERE id = $1', [id]))[0].status;
const startNow = (id: string) => db.query("UPDATE bookings SET scheduled_at = now() - interval '1 minute' WHERE id = $1", [id]);

// ---------------------------------------------------------------------------
describe('Fase 4: onboarding de Connect', () => {
  it('sin cuenta lista no se reserva con pago; el alta crea una sola cuenta y account.updated la activa', async () => {
    const tutor = await register();
    const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Nuevo', subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
    const student = await register();
    const book = () => call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), time: '10:00', hours: 1 });
    assert.equal((await book()).status, 409, 'sin onboarding completo');
    assert.ok(!(await call('GET', `/api/entities/TutorProfile/${profile.body.id}`)).body.stripe_account_id, 'la cuenta no es pública');

    const before = accounts.length;
    const [a, b] = await Promise.all([call('POST', '/api/tutor/connect', tutor.token), call('POST', '/api/tutor/connect', tutor.token)]);
    assert.equal(a.body.url, b.body.url);
    assert.equal(accounts.length, before + 1, 'una sola cuenta Express');
    assert.equal((await book()).status, 409, 'alta empezada pero sin payouts');
    await sendAccountUpdated(a.body.url.split('/').pop());
    assert.equal((await book()).status, 201);
    assert.equal((await call('POST', '/api/tutor/connect', student.token)).status, 403, 'solo asesores');
  });
});

describe('Fase 4: cobro y pago al asesor', () => {
  it('en una asesoría de $150 el alumno paga $172.50 y el checkout liga el cobro al asesor', async () => {
    const tutor = await register();
    const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Precio', subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
    await sendAccountUpdated((await call('POST', '/api/tutor/connect', tutor.token)).body.url.split('/').pop());
    const student = await register();
    const booking = await call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), time: '10:00', hours: 1 });
    assert.equal(booking.body.total_amount, 172.5);
    assert.equal(booking.body.platform_commission, 22.5);
    assert.equal(booking.body.tutor_payout_cents, 15_000);
    assert.equal((await call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), hours: 1 })).status, 400, 'con pago la hora es obligatoria');

    const checkout = await call('POST', '/api/functions/createCheckoutSession', student.token, { kind: 'booking', booking_id: booking.body.id });
    assert.equal(checkout.status, 200, JSON.stringify(checkout.body));
    const params = checkoutParams.at(-1)!;
    assert.equal(params.line_items![0].price_data!.unit_amount, 17_250);
    assert.equal(params.payment_intent_data?.transfer_group, booking.body.id);
    assert.match(JSON.stringify(params.custom_text), /\/reembolsos/);
  });

  it('la transferencia sale solo tras "impartida" y una sola vez', async () => {
    const { tutor, student, accountId, bookingId, pi } = await paidBooking();
    assert.equal((await call('POST', `/api/bookings/${bookingId}/confirm`, student.token)).status, 409, 'aún no se imparte');
    assert.equal((await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token)).status, 409, 'la hora no ha llegado');
    await startNow(bookingId);
    assert.equal((await call('POST', `/api/tutor/bookings/${bookingId}/complete`, student.token)).status, 409, 'solo el asesor la marca');
    assert.equal((await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token)).status, 200);

    const before = transfers.length;
    const [a, b] = await Promise.all([
      call('POST', `/api/bookings/${bookingId}/confirm`, student.token),
      call('POST', `/api/bookings/${bookingId}/confirm`, student.token),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(transfers.length, before + 1, 'una sola transferencia');
    assert.deepEqual(transfers.at(-1), { amount: 15_000, currency: 'mxn', destination: accountId, transfer_group: bookingId, source_transaction: `ch_${pi}`, key: `transfer:${bookingId}` });
    assert.equal(await status(bookingId), 'paid_out');
  });

  it('sin confirmación del alumno, el pago sale 24 h después de "impartida"; si Stripe falla, se reintenta', async () => {
    const { tutor, bookingId } = await paidBooking();
    await startNow(bookingId);
    await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token);
    const before = transfers.length;
    await runDuePayouts();
    assert.equal(transfers.length, before, 'antes de 24 h no sale');

    await db.query("UPDATE bookings SET completed_at = now() - interval '25 hours' WHERE id = $1", [bookingId]);
    failTransfers = true;
    await runDuePayouts();
    failTransfers = false;
    assert.equal(await status(bookingId), 'completed', 'la falla regresa el estado');
    await runDuePayouts();
    assert.equal(transfers.length, before + 1);
    assert.equal(await status(bookingId), 'paid_out');
  });

  it('una disputa congela el pago al asesor', async () => {
    const { tutor, student, bookingId, pi } = await paidBooking();
    await startNow(bookingId);
    await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token);
    await store.revokeByPaymentIntent(pi, 'disputed');
    assert.equal(await status(bookingId), 'disputed');
    assert.equal((await call('POST', `/api/bookings/${bookingId}/confirm`, student.token)).status, 409);
  });
});

describe('Fase 4: cancelación', () => {
  it('con ≥ 12 h el reembolso es completo', async () => {
    const { student, bookingId, pi } = await paidBooking();
    const reply = await call('POST', `/api/bookings/${bookingId}/cancel`, student.token);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(refunds.at(-1), { payment_intent: pi, amount: 17_250, metadata: { booking_id: bookingId, reason: 'cancellation' }, key: `cancel:${bookingId}` });
    assert.equal(await status(bookingId), 'cancelled');
    assert.equal((await call('POST', `/api/bookings/${bookingId}/cancel`, student.token)).status, 409, 'no se reembolsa dos veces');
  });

  it('con menos de 12 h se reembolsa el 50 % y el asesor recibe la mitad de su tarifa', async () => {
    const { student, accountId, bookingId } = await paidBooking();
    await db.query("UPDATE bookings SET scheduled_at = now() + interval '2 hours' WHERE id = $1", [bookingId]);
    assert.equal((await call('POST', `/api/bookings/${bookingId}/cancel`, student.token)).body.refund_cents, 8_625);
    assert.equal(transfers.at(-1)?.amount, 7_500);
    assert.equal(transfers.at(-1)?.destination, accountId);
  });

  it('si cancela el asesor, el reembolso es completo aunque falte poco; nadie ajeno puede cancelar', async () => {
    const { tutor, bookingId } = await paidBooking();
    const stranger = await register();
    assert.equal((await call('POST', `/api/bookings/${bookingId}/cancel`, stranger.token)).status, 404);
    await db.query("UPDATE bookings SET scheduled_at = now() + interval '1 hour' WHERE id = $1", [bookingId]);
    assert.equal((await call('POST', `/api/bookings/${bookingId}/cancel`, tutor.token)).body.refund_cents, 17_250);
  });

  it('si el reembolso falla, la reserva sigue confirmada', async () => {
    const { student, bookingId } = await paidBooking();
    const original = refunds.push;
    refunds.push = () => {
      throw new Error('Stripe no disponible');
    };
    const reply = await call('POST', `/api/bookings/${bookingId}/cancel`, student.token);
    refunds.push = original;
    assert.equal(reply.status, 500);
    assert.equal(await status(bookingId), 'confirmed');
  });
});

describe('Fase 5: reembolso de admin contra pago al asesor', () => {
  it('reembolsar y confirmar a la vez: solo uno de los dos mueve dinero', async () => {
    const { tutor, student, bookingId } = await paidBooking();
    await startNow(bookingId);
    await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token);
    const admin = await register();
    await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [admin.id]);
    const [t0, r0] = [transfers.length, refunds.length];
    const [refund, confirm] = await Promise.all([
      call('POST', '/api/admin/payments/refund', admin.token, { type: 'booking', id: bookingId, password: 'Sup3rSecret!' }),
      call('POST', `/api/bookings/${bookingId}/confirm`, student.token),
    ]);
    assert.equal((transfers.length - t0) + (refunds.length - r0), 1, `refund ${refund.status}, confirm ${confirm.status}`);
    assert.deepEqual([refund.status, confirm.status].sort(), [200, 409]);
  });

  it('un asesor desactivado: sus solicitudes sin pagar se cierran y no se abre un cobro nuevo', async () => {
    const tutor = await register();
    const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Baja', subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
    await sendAccountUpdated((await call('POST', '/api/tutor/connect', tutor.token)).body.url.split('/').pop());
    const student = await register();
    const booking = await call('POST', '/api/entities/Booking', student.token, { tutor_id: profile.body.id, date: futureDate(), time: '10:00', hours: 1 });
    await store.setTutorFlags(profile.body.id, { active: false });
    assert.equal(await status(booking.body.id), 'declined');
    await db.query("UPDATE bookings SET status = 'pending' WHERE id = $1", [booking.body.id]); // aun si quedara una
    const checkout = await call('POST', '/api/functions/createCheckoutSession', student.token, { kind: 'booking', booking_id: booking.body.id });
    assert.equal(checkout.status, 404);
  });
});

describe('Fase 5: un error al reembolsar no regresa el estado si el reembolso pudo salir', () => {
  it('timeout con reembolso emitido, o sin poder preguntarle a Stripe: la cancelación se queda', async () => {
    for (const mode of ['ghost', 'unknown'] as const) {
      const { student, bookingId, pi } = await paidBooking();
      const original = refunds.push;
      refunds.push = () => {
        if (mode === 'ghost') ghostRefunds.push({ payment_intent: pi });
        throw new Error('timeout');
      };
      refundListFails = mode === 'unknown';
      const reply = await call('POST', `/api/bookings/${bookingId}/cancel`, student.token);
      refunds.push = original;
      refundListFails = false;
      assert.equal(reply.status, 500);
      assert.equal(await status(bookingId), 'cancelled', `${mode}: no vuelve a confirmed (no se le paga al asesor)`);
    }
  });
});

describe('Fase 6: "el asesor no se presentó"', () => {
  async function adminUser() {
    const admin = await register();
    await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [admin.id]);
    return admin;
  }

  it('congela el pago: ni la confirmación ni la ronda de 24 h lo liberan; el admin lo libera una vez', async () => {
    const { tutor, student, bookingId } = await paidBooking();
    await startNow(bookingId);
    await call('POST', `/api/tutor/bookings/${bookingId}/complete`, tutor.token);
    const before = transfers.length;
    const [report, confirm] = await Promise.all([
      call('POST', `/api/bookings/${bookingId}/no-show`, student.token),
      call('POST', `/api/bookings/${bookingId}/confirm`, student.token),
    ]);
    // Uno de los dos gana: o se reportó (y no se pagó) o se pagó (y ya no se puede reportar).
    assert.deepEqual([report.status, confirm.status].sort(), [200, 409]);
    if (report.status === 200) {
      assert.equal(transfers.length, before);
      await db.query("UPDATE bookings SET completed_at = now() - interval '3 days' WHERE id = $1", [bookingId]);
      await runDuePayouts();
      assert.equal(transfers.length, before, 'la ronda automática no paga lo reportado');
      assert.equal((await call('POST', `/api/bookings/${bookingId}/confirm`, student.token)).status, 409);

      const admin = await adminUser();
      assert.equal((await call('POST', `/api/admin/bookings/${bookingId}/release`, admin.token, { password: 'mala' })).status, 403);
      assert.equal(transfers.length, before, 'sin la contraseña no se paga');
      const pw = { password: 'Sup3rSecret!' };
      const [a, b] = await Promise.all([
        call('POST', `/api/admin/bookings/${bookingId}/release`, admin.token, pw),
        call('POST', `/api/admin/bookings/${bookingId}/release`, admin.token, pw),
      ]);
      assert.deepEqual([a.status, b.status].sort(), [200, 409]);
      assert.equal(transfers.length, before + 1, 'liberar paga una sola vez');
      assert.equal(await status(bookingId), 'paid_out');
      const [log] = await db.query("SELECT action FROM admin_actions WHERE admin_id = $1", [admin.id]);
      assert.equal(log.action, 'release_payout');
    } else {
      assert.equal(transfers.length, before + 1);
    }
  });

  it('se puede reportar sin que el asesor la marque; fuera de plazo o antes de la hora, no', async () => {
    const early = await paidBooking();
    assert.equal((await call('POST', `/api/bookings/${early.bookingId}/no-show`, early.student.token)).status, 409, 'antes de la hora');
    await startNow(early.bookingId);
    assert.equal((await call('POST', `/api/bookings/${early.bookingId}/no-show`, early.tutor.token)).status, 409, 'solo el alumno');
    assert.equal((await call('POST', `/api/bookings/${early.bookingId}/no-show`, early.student.token)).status, 200);
    assert.equal((await call('POST', `/api/tutor/bookings/${early.bookingId}/complete`, early.tutor.token)).status, 409, 'el asesor ya no la marca');

    const late = await paidBooking();
    await db.query("UPDATE bookings SET scheduled_at = now() - interval '25 hours' WHERE id = $1", [late.bookingId]);
    assert.equal((await call('POST', `/api/bookings/${late.bookingId}/no-show`, late.student.token)).status, 409, 'pasaron 24 h');
  });

  it('el admin reembolsa una reportada; y reintenta la mitad de una cancelación tardía que falló', async () => {
    const admin = await adminUser();
    const { student, bookingId, pi } = await paidBooking();
    await startNow(bookingId);
    await call('POST', `/api/bookings/${bookingId}/no-show`, student.token);
    const listed = (await call('GET', '/api/admin/payments', admin.token)).body.reported.map((b: { id: string }) => b.id);
    assert.ok(listed.includes(bookingId));
    assert.equal((await call('POST', '/api/admin/payments/refund', admin.token, { type: 'booking', id: bookingId, password: 'Sup3rSecret!' })).status, 200);
    assert.equal(refunds.at(-1)?.payment_intent, pi);
    assert.equal(await status(bookingId), 'refunded');

    const lateCancel = await paidBooking();
    await db.query("UPDATE bookings SET scheduled_at = now() + interval '2 hours' WHERE id = $1", [lateCancel.bookingId]);
    failTransfers = true;
    await call('POST', `/api/bookings/${lateCancel.bookingId}/cancel`, lateCancel.student.token);
    failTransfers = false;
    const before = transfers.length;
    assert.equal((await call('POST', `/api/admin/bookings/${lateCancel.bookingId}/retry-transfer`, admin.token, { password: 'mala' })).status, 403);
    assert.equal(transfers.length, before, 'sin la contraseña no se transfiere');
    assert.equal((await call('POST', `/api/admin/bookings/${lateCancel.bookingId}/retry-transfer`, admin.token, { password: 'Sup3rSecret!' })).status, 200);
    assert.equal(transfers.at(-1)?.amount, 7_500);
    assert.equal(transfers.length, before + 1);
    assert.equal((await call('POST', `/api/admin/bookings/${lateCancel.bookingId}/retry-transfer`, admin.token, { password: 'Sup3rSecret!' })).status, 409, 'ya se pagó');
  });
});
