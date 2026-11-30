/**
 * Fase 5: panel de admin. Sin role = 'admin' todo /api/admin/* es 403; cada acción deja una fila en
 * admin_actions; se verifican asesores y sus materias; las compras atoradas > 1 h se listan y se
 * pueden reconciliar con Stripe; el reembolso exige la contraseña. Stripe es un cliente falso.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type Stripe from 'stripe';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
process.env.BOOKING_PAYMENTS_ENABLED = 'false';

const { createApp } = await import('../app.js');
const { setStripeClient } = await import('../stripeService.js');
const { db } = await import('../db.js');

const refunds: string[] = [];
const sessions = new Map<string, Record<string, unknown>>();
setStripeClient({
  checkout: { sessions: { async retrieve(id: string) {
    return sessions.get(id);
  } } },
  refunds: { async create({ payment_intent }: { payment_intent: string }) {
    refunds.push(payment_intent);
    return { id: `re_${refunds.length}` };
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
async function register(admin = false) {
  await db.query("DELETE FROM rate_limit_hits WHERE key LIKE 'register|%'");
  const email = `ad${++counter}@example.com`;
  const reply = await call('POST', '/api/auth/register', undefined, { email, password: 'Sup3rSecret!', accept_terms: true });
  assert.equal(reply.status, 201);
  await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  if (admin) await db.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  return { token: reply.body.token as string, id: reply.body.user.id as string };
}
const actions = async (adminId: string) =>
  (await db.query('SELECT action, target_type, target_id, detail FROM admin_actions WHERE admin_id = $1 ORDER BY id', [adminId]));

async function tutorWithCourse() {
  const tutor = await register();
  const profile = await call('POST', '/api/entities/TutorProfile', tutor.token, { full_name: 'Ing. Revisar', subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
  assert.equal(profile.status, 201);
  await call('POST', '/api/tutor/courses', tutor.token, { subject_id: 'fisica-dinamica', professor_id: null, term_taken: null, grade: 95 });
  return profile.body.id as string;
}

describe('Fase 5: acceso', () => {
  it('sin role = admin, todo /api/admin/* responde 403 (y 401 sin sesión)', async () => {
    const user = await register();
    const routes: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/moderation'], ['GET', '/api/admin/tutors'], ['GET', '/api/admin/payments'], ['GET', '/api/admin/funnel'],
      ['GET', '/api/admin/actions'], ['POST', '/api/admin/tutors/00000000-0000-4000-8000-000000000000', { verified: true }],
      ['POST', '/api/admin/payments/reconcile', { session_id: 'cs_x' }],
      ['POST', '/api/admin/payments/refund', { type: 'purchase', id: '00000000-0000-4000-8000-000000000000', password: 'x' }],
    ];
    for (const [method, path, body] of routes) {
      assert.equal((await call(method, path, user.token, body)).status, 403, `${method} ${path}`);
      assert.equal((await call(method, path, undefined, body)).status, 401, `${method} ${path} sin sesión`);
    }
  });
});

describe('Fase 5: asesores', () => {
  it('verificar la materia y al asesor, y desactivarlo, deja auditoría; desactivado no aparece ni se reserva', async () => {
    const admin = await register(true);
    const tutorId = await tutorWithCourse();
    const listed = (await call('GET', '/api/admin/tutors', admin.token)).body.find((t: { id: string }) => t.id === tutorId);
    assert.equal(listed.courses[0].verified, false);
    assert.match(listed.email, /@example\.com$/, 'el admin ve el correo para contactarlo');

    assert.equal((await call('POST', `/api/admin/tutors/${tutorId}/courses/fisica-dinamica`, admin.token, { verified: true })).status, 200);
    assert.equal((await call('POST', `/api/admin/tutors/${tutorId}`, admin.token, { verified: true })).status, 200);
    const match = (await call('GET', '/api/tutors?subject_id=fisica-dinamica')).body.find((t: { id: string }) => t.id === tutorId);
    assert.equal(match.course_verified, true);
    assert.equal(match.verified, true);

    assert.equal((await call('POST', `/api/admin/tutors/${tutorId}`, admin.token, { active: false })).status, 200);
    assert.ok(!(await call('GET', '/api/tutors?subject_id=fisica-dinamica')).body.some((t: { id: string }) => t.id === tutorId));
    assert.ok(!(await call('GET', '/api/entities/TutorProfile?limit=500')).body.some((t: { id: string }) => t.id === tutorId));
    const student = await register();
    const date = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    assert.equal((await call('POST', '/api/entities/Booking', student.token, { tutor_id: tutorId, date, hours: 1 })).status, 404);

    assert.deepEqual((await actions(admin.id)).map((a) => [a.action, a.target_type]), [
      ['verify_course', 'tutor_course'], ['tutor_flags', 'tutor_profile'], ['tutor_flags', 'tutor_profile'],
    ]);
    assert.equal((await call('POST', `/api/admin/tutors/${tutorId}`, admin.token, {})).status, 400, 'nada que cambiar');
  });

  it('moderar también queda en admin_actions', async () => {
    const admin = await register(true);
    const author = await register();
    const created = await call('POST', '/api/catedra/formats', author.token, {
      subject_id: 'quimica-general', professor_name: 'Ing. Auditado', term: '2026-2', weight_exam: 70, weight_homework: 30,
      weight_project: 0, weight_other: 0, num_parciales: 3, exam_type: 'abierto', allows_formula_sheet: 'no',
      allows_calculator: 'cientifica', has_extraordinario: null, parcial_dates: [null, null, null],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await call('POST', '/api/admin/moderation', admin.token, { target: 'eval_format', id: created.body.id, action: 'approve' })).status, 200);
    assert.deepEqual((await actions(admin.id)).map((a) => [a.action, a.target_type, a.target_id]), [['approve', 'eval_format', created.body.id]]);
  });
});

describe('Fase 5: pagos', () => {
  it('una compra en pago por más de 1 h aparece y se reconcilia con Stripe', async () => {
    const admin = await register(true);
    const buyer = await register();
    const [fresh] = await db.query(
      `INSERT INTO purchases (user_id, kind, subject_id, starts_at, ends_at, amount_cents, stripe_session_id)
       VALUES ($1, 'pass', 'quimica-general', now(), now() + interval '14 days', 6900, 'cs_test_fresh') RETURNING id`,
      [buyer.id],
    );
    const [stuck] = await db.query(
      `INSERT INTO purchases (user_id, kind, subject_id, starts_at, ends_at, amount_cents, stripe_session_id, created_date)
       VALUES ($1, 'pass', 'fisica-dinamica', now(), now() + interval '14 days', 6900, 'cs_test_stuck', now() - interval '2 hours') RETURNING id`,
      [buyer.id],
    );
    const overview = (await call('GET', '/api/admin/payments', admin.token)).body;
    const ids = overview.stuck.map((p: { id: string }) => p.id);
    assert.ok(ids.includes(stuck.id));
    assert.ok(!ids.includes(fresh.id), 'menos de 1 h todavía no está atorada');

    // El webhook nunca llegó, pero Stripe dice que sí se pagó: reconciliar la activa.
    sessions.set('cs_test_stuck', {
      id: 'cs_test_stuck', object: 'checkout.session', mode: 'payment', currency: 'mxn', status: 'complete', payment_status: 'paid',
      amount_total: 6900, payment_intent: 'pi_stuck', metadata: { kind: 'pass', user_id: buyer.id, purchase_id: stuck.id },
    });
    const reconcile = await call('POST', '/api/admin/payments/reconcile', admin.token, { session_id: 'cs_test_stuck' });
    assert.equal(reconcile.body.ok, true, JSON.stringify(reconcile.body));
    const plan = (await call('GET', '/api/me/plan', buyer.token)).body;
    assert.equal(plan.plans['fisica-dinamica'].plan, 'pass');
    const [log] = await actions(admin.id);
    assert.deepEqual([log.action, log.target_id, log.detail.result], ['reconcile', 'cs_test_stuck', 'ok']);
  });

  it('el reembolso manual exige la contraseña, revoca el acceso y queda auditado', async () => {
    const admin = await register(true);
    const buyer = await register();
    const [p] = await db.query(
      `INSERT INTO purchases (user_id, kind, starts_at, ends_at, amount_cents, status, stripe_session_id, stripe_payment_intent_id)
       VALUES ($1, 'semester', now(), now() + interval '60 days', 34900, 'active', 'cs_test_sem', 'pi_sem') RETURNING id`,
      [buyer.id],
    );
    const refund = (password: string) => call('POST', '/api/admin/payments/refund', admin.token, { type: 'purchase', id: p.id, password });
    assert.equal((await refund('mala')).status, 403);
    assert.equal(refunds.length, 0);
    assert.equal((await refund('Sup3rSecret!')).status, 200);
    assert.deepEqual(refunds, ['pi_sem']);
    assert.equal((await call('GET', '/api/me/plan', buyer.token)).body.plans['quimica-general'].plan, 'free');
    assert.equal((await refund('Sup3rSecret!')).status, 409, 'no se reembolsa dos veces');
    assert.deepEqual((await actions(admin.id)).map((a) => a.action), ['refund']);
  });
});
