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

    const report = await funnelReport();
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
