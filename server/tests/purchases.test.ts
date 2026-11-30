/**
 * Fase 4: Pase de Parcial y Premium semestral como pagos únicos. SPEI solo da acceso cuando llega el
 * dinero (async_payment_succeeded), un reembolso total o una disputa lo revocan y el webhook es
 * idempotente aunque Stripe entregue el mismo evento dos veces a la vez. Stripe es un cliente falso.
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
process.env.STRIPE_PRICE_PASS = 'price_pass';
process.env.STRIPE_PRICE_SEMESTER = 'price_semester';
process.env.SEMESTER_END_DATES = '2099-06-30';

const { createApp } = await import('../app.js');
const { setStripeClient, clearPricingCache } = await import('../stripeService.js');
const { db } = await import('../db.js');

// ---- Stripe falso ----------------------------------------------------------
const prices: Record<string, number> = { price_pass: 6900, price_semester: 34900 };
type Params = Stripe.Checkout.SessionCreateParams;
type FakeSession = { id: string; url: string; status: string; payment_status: string; expires_at: number; amount_total: number; metadata: unknown; params: Params };
const sessions = new Map<string, FakeSession>();
const refunds: string[] = [];
let customers = 0;
const realStripe = new Stripe('sk_test_dummy');
setStripeClient({
  webhooks: realStripe.webhooks,
  prices: {
    async retrieve(id: string) {
      return { id, active: true, currency: 'mxn', type: 'one_time', unit_amount: prices[id] };
    },
  },
  customers: {
    async create() {
      customers += 1;
      return { id: 'cus_test' };
    },
  },
  checkout: {
    sessions: {
      async create(params: Params) {
        const id = `cs_test_p${sessions.size + 1}`;
        const session: FakeSession = {
          id, url: `https://checkout.stripe.test/${id}`, status: 'open', payment_status: 'unpaid', expires_at: params.expires_at!,
          amount_total: prices[params.line_items![0].price!], metadata: params.metadata, params,
        };
        sessions.set(id, session);
        return session;
      },
      async retrieve(id: string) {
        return sessions.get(id)!;
      },
      async expire(id: string) {
        sessions.get(id)!.status = 'expired';
        return sessions.get(id)!;
      },
    },
  },
  refunds: {
    async create(params: { payment_intent: string }) {
      refunds.push(params.payment_intent);
      return { id: `re_${refunds.length}` };
    },
  },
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
  const reply = await call('POST', '/api/auth/register', undefined, { email: `pu${++counter}@example.com`, password: 'Sup3rSecret!', accept_terms: true });
  assert.equal(reply.status, 201);
  return { token: reply.body.token as string, id: reply.body.user.id as string };
}
const buy = (token: string, body: object) => call('POST', '/api/functions/createCheckoutSession', token, body);
const plans = async (token: string) => (await call('GET', '/api/me/plan', token)).body.plans as Record<string, { plan: string }>;

let events = 0;
async function send(type: string, object: Record<string, unknown>, id = `evt_p${++events}`) {
  const payload = JSON.stringify({ id, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  const response = await fetch(`${baseUrl}/api/stripe/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header }, body: payload,
  });
  assert.equal(response.status, 200);
}
/** El objeto Checkout Session que manda Stripe en el webhook. */
const sessionEvent = (id: string, extra: Record<string, unknown> = {}) => {
  const s = sessions.get(id)!;
  return {
    id, object: 'checkout.session', mode: 'payment', currency: 'mxn', status: 'complete', amount_total: s.amount_total,
    payment_status: 'paid', payment_intent: `pi_${id}`, metadata: s.params.metadata, ...extra,
  };
};

// ---------------------------------------------------------------------------
describe('Fase 4: Pase de Parcial', () => {
  it('el checkout es un pago único con tarjeta o SPEI, ligado a un Customer y a la política de reembolso', async () => {
    const { token } = await register();
    const first = await buy(token, { kind: 'pass', subject_id: 'quimica-general' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const again = await buy(token, { kind: 'pass', subject_id: 'quimica-general' });
    assert.equal(again.body.url, first.body.url, 'dos clics no abren dos cobros');
    const { params } = sessions.get(first.body.id)!;
    assert.equal(params.mode, 'payment', 'nada recurrente');
    assert.equal(params.customer, 'cus_test', 'Customer creado antes del checkout (M-1)');
    assert.deepEqual(params.allowed_payment_method_types, ['card', 'customer_balance']);
    assert.equal(params.payment_method_options?.customer_balance?.bank_transfer?.type, 'mx_bank_transfer');
    assert.match(JSON.stringify(params.custom_text), /\/reembolsos/);
    assert.equal(params.metadata?.kind, 'pass');
    assert.ok(params.metadata?.purchase_id);
    assert.equal((await buy(token, { kind: 'pass', subject_id: 'calculo' })).status, 400, 'solo materias de lanzamiento');
  });

  it('SPEI: volver del checkout no da acceso; llega con async_payment_succeeded y vale solo en su materia', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'pass', subject_id: 'quimica-general' });
    await send('checkout.session.completed', sessionEvent(body.id, { payment_status: 'unpaid' }));
    sessions.get(body.id)!.status = 'complete'; // eligió transferencia: Stripe ya dio la CLABE
    const verify = await call('POST', '/api/functions/verifyStripeSession', token, { session_id: body.id });
    assert.equal(verify.body.ok, false);
    assert.equal(verify.body.pending, true, 'la UI dice "tu acceso se activa cuando llegue la transferencia"');
    assert.equal((await plans(token))['quimica-general'].plan, 'free', 'transferencia pendiente: sin acceso');
    assert.equal((await buy(token, { kind: 'pass', subject_id: 'quimica-general' })).status, 409, 'no se abre otro cobro con el SPEI en camino');

    await send('checkout.session.async_payment_succeeded', sessionEvent(body.id));
    const now = await plans(token);
    assert.equal(now['quimica-general'].plan, 'pass');
    assert.equal(now['fisica-dinamica'].plan, 'free');
    const [row] = await db.query('SELECT extract(epoch FROM ends_at - starts_at)::int / 86400 AS span FROM purchases WHERE stripe_session_id = $1', [body.id]);
    assert.equal(row.span, 14, '14 días desde que se acreditó');
    assert.equal((await buy(token, { kind: 'pass', subject_id: 'quimica-general' })).status, 409, 'ya lo tiene');
  });

  it('una transferencia fallida deja la compra en failed y se puede volver a intentar', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'pass', subject_id: 'fisica-dinamica' });
    await send('checkout.session.async_payment_failed', sessionEvent(body.id, { payment_status: 'unpaid' }));
    const [row] = await db.query('SELECT status FROM purchases WHERE stripe_session_id = $1', [body.id]);
    assert.equal(row.status, 'failed');
    const retry = await buy(token, { kind: 'pass', subject_id: 'fisica-dinamica' });
    assert.equal(retry.status, 200);
    assert.notEqual(retry.body.id, body.id);
  });

  it('un reembolso total revoca el acceso; uno parcial no', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'pass', subject_id: 'quimica-general' });
    await send('checkout.session.completed', sessionEvent(body.id));
    assert.equal((await plans(token))['quimica-general'].plan, 'pass');
    await send('charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: `pi_${body.id}`, refunded: false, amount_refunded: 100 });
    assert.equal((await plans(token))['quimica-general'].plan, 'pass', 'parcial: sigue');
    await send('charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: `pi_${body.id}`, refunded: true, amount_refunded: 6900 });
    assert.equal((await plans(token))['quimica-general'].plan, 'free', 'total: revocado');
  });

  it('una disputa revoca el acceso', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'pass', subject_id: 'ecuaciones-diferenciales' });
    await send('checkout.session.completed', sessionEvent(body.id));
    await send('charge.dispute.created', { id: 'dp_1', object: 'dispute', charge: 'ch_2', payment_intent: `pi_${body.id}` });
    assert.equal((await plans(token))['ecuaciones-diferenciales'].plan, 'free');
    const [row] = await db.query('SELECT status FROM purchases WHERE stripe_session_id = $1', [body.id]);
    assert.equal(row.status, 'disputed');
  });

  it('un monto distinto se reembolsa, y el mismo evento dos veces en paralelo se procesa una vez', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'pass', subject_id: 'quimica-general' });
    const before = refunds.length;
    const tampered = sessionEvent(body.id, { amount_total: 100 });
    await Promise.all([send('checkout.session.completed', tampered, 'evt_dup'), send('checkout.session.completed', tampered, 'evt_dup')]);
    assert.deepEqual(refunds.slice(before), [`pi_${body.id}`], 'un solo reembolso');
    assert.equal((await plans(token))['quimica-general'].plan, 'free');
  });
});

describe('Fase 4: Premium semestral', () => {
  it('es un pago único que vence en la fecha fija del semestre y cubre las tres materias', async () => {
    const { token } = await register();
    const { body } = await buy(token, { kind: 'semester' });
    assert.equal(sessions.get(body.id)!.params.mode, 'payment');
    await send('checkout.session.completed', sessionEvent(body.id));
    const now = await plans(token);
    assert.ok(Object.values(now).every((p) => p.plan === 'premium'));
    const [row] = await db.query('SELECT ends_at FROM purchases WHERE stripe_session_id = $1', [body.id]);
    assert.equal(row.ends_at, '2099-07-01T05:59:59.000Z');
    assert.equal((await buy(token, { kind: 'pass', subject_id: 'quimica-general' })).status, 409, 'el semestral ya cubre el pase');
  });
});

describe('Fase 4: precio único', () => {
  it('/api/pricing lee el precio de Stripe: cambiarlo allá cambia la UI', async () => {
    clearPricingCache();
    const first = await call('GET', '/api/pricing');
    assert.equal(first.body.pass_cents, 6900);
    assert.equal(first.body.semester_cents, 34900);
    assert.equal(first.body.service_fee_rate, 0.15);
    prices.price_pass = 7900;
    clearPricingCache();
    assert.equal((await call('GET', '/api/pricing')).body.pass_cents, 7900);
    prices.price_pass = 6900;
    clearPricingCache();
  });
});
