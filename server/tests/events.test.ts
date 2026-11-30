/**
 * Fase 5: embudo propio. El cliente solo registra la visita (lista cerrada); `paid` y el resto los
 * escribe el servidor. Al registrarse, el anon_id de la visita queda ligado a la cuenta y la vista
 * funnel_weekly cuenta un recorrido completo una vez en cada etapa.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';

const { createApp } = await import('../app.js');
const { db } = await import('../db.js');
const { trackEvent } = await import('../store.js');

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

describe('Fase 5: POST /api/events', () => {
  it('solo acepta la lista cerrada; paid y los demás los escribe el servidor', async () => {
    assert.equal((await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: 'anon_ok_1234' })).status, 204);
    for (const name of ['paid', 'signup', 'hint_helpful', 'otra_cosa']) {
      assert.equal((await call('POST', '/api/events', undefined, { name, anon_id: 'anon_ok_1234' })).status, 400, name);
    }
    assert.equal((await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: 'x' })).status, 400, 'anon_id con forma');
    assert.equal((await call('POST', '/api/events', undefined, { name: 'landing_view', props: { a: 1 } })).status, 400, 'sin campos extra');
  });
});

describe('Fase 5: embudo', () => {
  it('un recorrido completo suma 1 en cada etapa y la visita anónima queda ligada a la cuenta', async () => {
    const week = async () => (await db.query("SELECT * FROM funnel_weekly WHERE week = date_trunc('week', now())"))[0]
      ?? { visitas: 0, registros: 0, primera_duda_resuelta: 0, pagos: 0 };
    const before = await week();

    const anon = 'anon_funnel_5678';
    await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: anon });
    await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: anon }); // recargar no cuenta doble
    const reg = await call('POST', '/api/auth/register', undefined, { email: 'funnel@example.com', password: 'Sup3rSecret!', accept_terms: true, anon_id: anon });
    assert.equal(reg.status, 201);
    const userId = reg.body.user.id as string;
    const [linked] = await db.query("SELECT count(*)::int AS n FROM events WHERE anon_id = $1 AND user_id = $2 AND name = 'landing_view'", [anon, userId]);
    assert.equal(linked.n, 2, 'las visitas quedaron ligadas al usuario');

    // Foto, 👍 y pago los escribe el servidor (los caminos reales se prueban en stuck/purchases).
    await trackEvent('photo_uploaded', { userId });
    await trackEvent('hint_helpful', { userId });
    await trackEvent('hint_helpful', { userId });
    await trackEvent('paid', { userId }, { kind: 'pass' });

    const after = await week();
    assert.equal(after.visitas - before.visitas, 1, 'una visita (anónima y luego ligada) cuenta una vez');
    assert.equal(after.registros - before.registros, 1);
    assert.equal(after.primera_duda_resuelta - before.primera_duda_resuelta, 1);
    assert.equal(after.pagos - before.pagos, 1);
  });

  it('el 👍 de una pista registra hint_helpful desde el servidor', async () => {
    const reg = await call('POST', '/api/auth/register', undefined, { email: 'thumbs@example.com', password: 'Sup3rSecret!', accept_terms: true });
    const userId = reg.body.user.id as string;
    const [conv] = await db.query("INSERT INTO ai_conversations (user_id, kind) VALUES ($1, 'photo') RETURNING id", [userId]);
    assert.equal((await call('POST', '/api/functions/rateHint', reg.body.token, { conversation_id: conv.id, helpful: true })).status, 200);
    const [row] = await db.query("SELECT count(*)::int AS n FROM events WHERE user_id = $1 AND name = 'hint_helpful'", [userId]);
    assert.equal(row.n, 1);
  });
});

describe('Fase 5: encuesta "¿pasaste el parcial?"', () => {
  it('una respuesta por materia y semestre; aparece en el reporte', async () => {
    const reg = await call('POST', '/api/auth/register', undefined, { email: 'survey@example.com', password: 'Sup3rSecret!', accept_terms: true });
    const answer = (passed: boolean) => call('POST', '/api/me/survey', reg.body.token, { subject_id: 'quimica-general', term: '2026-2', passed });
    assert.equal((await answer(true)).status, 200);
    assert.equal((await answer(false)).status, 200);
    const [row] = await db.query("SELECT passed FROM parcial_surveys WHERE user_id = $1", [reg.body.user.id]);
    assert.equal(row.passed, true, 'la segunda no la cambia');
    const courses = await call('POST', '/api/me/courses', reg.body.token, { subject_id: 'quimica-general', professor_id: null, term: '2026-2' });
    assert.equal(courses.body[0].surveyed, true, 'mi parcial ya no la vuelve a preguntar');
    assert.equal((await call('POST', '/api/me/survey', reg.body.token, { subject_id: 'calculo', term: '2026-2', passed: true })).status, 400);
  });
});

describe('Fase 6: métricas del embudo', () => {
  it('primera pista útil, trial → pago y Pase por materia sobre un recorrido sembrado', async () => {
    const { funnelReport } = await import('../store.js');
    const reg = await call('POST', '/api/auth/register', undefined, { email: 'metrics@example.com', password: 'Sup3rSecret!', accept_terms: true });
    const userId = reg.body.user.id as string;
    // signup lo escribió el registro; el 👍 llega 30 min después.
    await db.query("INSERT INTO events (name, user_id, created_at) VALUES ('hint_helpful', $1, now() + interval '30 minutes')", [userId]);
    await db.query("UPDATE users SET trial_started_at = now(), trial_ends_at = now() + interval '14 days' WHERE id = $1", [userId]);
    await trackEvent('photo_uploaded', { userId }, { subject_id: 'quimica-general' });
    await trackEvent('photo_uploaded', { userId }, { subject_id: 'fisica-dinamica' });
    await db.query("INSERT INTO events (name, user_id, props, created_at) VALUES ('paid', $1, $2, now() + interval '5 days')", [
      userId, JSON.stringify({ kind: 'pass', subject_id: 'quimica-general' }),
    ]);

    const report = await funnelReport('2026-2');
    const firstHint = report.firstHint[0];
    assert.ok(firstHint.users >= 1);
    const [mine] = await db.query(
      "SELECT extract(epoch FROM h.created_at - s.created_at) / 60 AS m FROM events s JOIN events h ON h.user_id = s.user_id AND h.name = 'hint_helpful' WHERE s.user_id = $1 AND s.name = 'signup'",
      [userId],
    );
    assert.ok(Math.abs(Number(mine.m) - 30) < 1, 'la mediana sale de la diferencia registro → 👍');
    const trial = report.trials[0];
    assert.ok(trial.trials >= 1 && trial.paid >= 1, 'quien empezó el trial y pagó en 30 días cuenta');
    const quimica = report.passBySubject.find((r) => r.subject_id === 'quimica-general');
    const fisica = report.passBySubject.find((r) => r.subject_id === 'fisica-dinamica');
    assert.ok(quimica!.pass_buyers >= 1);
    assert.equal(fisica!.pass_buyers, 0, 'el Pase de Química no cuenta para Física');
  });
});

describe('Fase 6: retención de events', () => {
  it('borra los eventos de más de 13 meses y conserva el resto', async () => {
    const { purgeOldEvents } = await import('../store.js');
    await db.query("INSERT INTO events (name, anon_id, created_at) VALUES ('landing_view', 'anon_old_000001', now() - interval '14 months'), ('landing_view', 'anon_new_000001', now() - interval '12 months')");
    await purgeOldEvents();
    const rows = await db.query("SELECT anon_id FROM events WHERE anon_id IN ('anon_old_000001', 'anon_new_000001')");
    assert.deepEqual(rows.map((r) => r.anon_id), ['anon_new_000001']);
  });
});

describe('Fase 7: de dónde llegan y oferta', () => {
  it('?ref= de la lista se guarda; uno inventado se ignora pero la visita cuenta', async () => {
    assert.equal((await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: 'anon_ref_fb_01', ref: 'fb' })).status, 204);
    assert.equal((await call('POST', '/api/events', undefined, { name: 'landing_view', anon_id: 'anon_ref_xx_01', ref: 'x'.repeat(300) })).status, 204);
    const rows = await db.query("SELECT anon_id, props FROM events WHERE anon_id IN ('anon_ref_fb_01', 'anon_ref_xx_01') ORDER BY anon_id");
    assert.deepEqual(rows.map((r) => r.props), [{ ref: 'fb' }, {}]);

    await call('POST', '/api/auth/register', undefined, { email: 'reffb@example.com', password: 'Sup3rSecret!', accept_terms: true, anon_id: 'anon_ref_fb_01' });
    const { funnelReport } = await import('../store.js');
    const fb = (await funnelReport('2026-2')).refs.find((r) => r.ref === 'fb');
    assert.ok(fb && fb.signups >= 1 && fb.visitors >= 1);
  });

  it('cobertura, asesores por materia y profe, tiempo de respuesta y retención en semana de parcial', async () => {
    const { funnelReport } = await import('../store.js');
    const term = '2026-2';
    const reg = async (email: string) => {
      const r = await call('POST', '/api/auth/register', undefined, { email, password: 'Sup3rSecret!', accept_terms: true });
      await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
      return { token: r.body.token as string, id: r.body.user.id as string };
    };
    const [covered] = await db.query("INSERT INTO professors (full_name, status) VALUES ('Ing. Cubierto F7', 'approved') RETURNING id");
    const [bare] = await db.query("INSERT INTO professors (full_name, status) VALUES ('Ing. Sin Formato F7', 'approved') RETURNING id");
    const past = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    await db.query(
      `INSERT INTO eval_formats (professor_id, subject_id, term, weight_exam, weight_homework, weight_project, weight_other,
         num_parciales, exam_type, allows_formula_sheet, allows_calculator, parcial_dates, status)
       VALUES ($1, 'ecuaciones-diferenciales', $2, 100, 0, 0, 0, 1, 'abierto', 'no', 'no', ARRAY[$3]::date[], 'approved')`,
      [covered.id, term, past],
    );
    const a = await reg('f7a@example.com');
    const b = await reg('f7b@example.com');
    await db.query("INSERT INTO user_courses (user_id, subject_id, professor_id, term) VALUES ($1, 'ecuaciones-diferenciales', $2, $4), ($3, 'ecuaciones-diferenciales', $5, $4)", [a.id, covered.id, b.id, term, bare.id]);
    // a subió foto de la materia 2 días antes del parcial; b no tiene formato con fechas.
    await db.query("INSERT INTO events (name, user_id, props, created_at) VALUES ('photo_uploaded', $1, $2, $3::date - 2)", [
      a.id, JSON.stringify({ subject_id: 'ecuaciones-diferenciales' }), past,
    ]);

    // Un asesor con la materia y ese profe, y una solicitud que rechaza.
    const t = await reg('f7tutor@example.com');
    const profile = await call('POST', '/api/entities/TutorProfile', t.token, { full_name: 'Ing. Oferta', subjects_offered: ['ecuaciones-diferenciales'], hourly_rate: 150 });
    await call('POST', '/api/tutor/courses', t.token, { subject_id: 'ecuaciones-diferenciales', professor_id: covered.id, term_taken: null, grade: 90 });
    // Solicitud sin pago hecha hace 3 h (en este archivo el cobro está prendido: se siembra directo).
    const [booking] = await db.query(
      `INSERT INTO bookings (created_by_id, tutor_id, tutor_name, subject, date, hours, total_amount, platform_commission, status, created_date)
       VALUES ($1, $2, 'Ing. Oferta', 'ecuaciones-diferenciales', current_date + 7, 1, 150, 0, 'requested', now() - interval '3 hours') RETURNING id`,
      [a.id, profile.body.id],
    );
    assert.equal((await call('POST', `/api/tutor/bookings/${booking.id}/decline`, t.token, {})).status, 200);
    const [first] = await db.query('SELECT responded_at FROM bookings WHERE id = $1', [booking.id]);
    assert.ok(first.responded_at, 'rechazar es responder');

    const report = await funnelReport(term);
    const ed = report.coverage.find((r) => r.subject_id === 'ecuaciones-diferenciales')!;
    assert.ok(ed.pairs >= 2 && ed.covered >= 1 && ed.covered < ed.pairs, JSON.stringify(ed));
    const supply = report.tutorSupply.find((r) => r.subject_id === 'ecuaciones-diferenciales' && r.professor_name === 'Ing. Cubierto F7')!;
    assert.equal(supply.tutors, 1);
    assert.ok(report.responseTime.some((w) => Number(w.median_hours) >= 2.9), JSON.stringify(report.responseTime));
    const ret = report.parcialRetention.find((r) => r.subject_id === 'ecuaciones-diferenciales')!;
    assert.ok(ret.student_parciales >= 1 && ret.active_before >= 1, JSON.stringify(ret));
  });
});
