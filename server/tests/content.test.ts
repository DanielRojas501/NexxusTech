/**
 * Fase 7: reportar un error de contenido y "revisado por". Solo ids que existen; la revisión exige un
 * asesor verificado con la materia verificada; si el contenido cambia (otro hash) la revisión deja de
 * mostrarse; la respuesta pública nunca lleva el correo del asesor.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';
process.env.BOOKING_PAYMENTS_ENABLED = 'false';

const { createApp } = await import('../app.js');
const { db } = await import('../db.js');
const { CONTENT, exerciseId, simId, liveId } = await import('../../src/lib/contentIds.js');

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
  return { status: response.status, body: text ? JSON.parse(text) : null, raw: text };
}

let counter = 0;
async function register(admin = false) {
  await db.query("DELETE FROM rate_limit_hits WHERE key LIKE 'register|%'");
  const email = `ct${++counter}@example.com`;
  const reply = await call('POST', '/api/auth/register', undefined, { email, password: 'Sup3rSecret!', accept_terms: true });
  await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  if (admin) await db.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  return { token: reply.body.token as string, id: reply.body.user.id as string, email };
}

/** Asesor con Física; `verify` marca su perfil y su materia como verificados. */
async function tutor(verify: { profile: boolean; course: boolean }) {
  const owner = await register();
  const profile = await call('POST', '/api/entities/TutorProfile', owner.token, { full_name: `Ing. Revisor ${counter}`, subjects_offered: ['fisica-dinamica'], hourly_rate: 150 });
  await call('POST', '/api/tutor/courses', owner.token, { subject_id: 'fisica-dinamica', professor_id: null, term_taken: null, grade: 95 });
  await db.query('UPDATE tutor_profiles SET verified = $2 WHERE id = $1', [profile.body.id, verify.profile]);
  await db.query('UPDATE tutor_courses SET verified = $2 WHERE tutor_id = $1', [profile.body.id, verify.course]);
  return { id: profile.body.id as string, email: owner.email };
}

const EX = exerciseId('fisica-dinamica', 0, 0);

describe('Fase 7: reportar contenido', () => {
  it('ejercicio, simulador y problema en vivo se reportan; un id inventado da 404; llegan a Moderación con su texto', async () => {
    const student = await register();
    for (const id of [EX, simId('rotation'), liveId('helice')]) {
      assert.ok(CONTENT.has(id), id);
      assert.equal((await call('POST', '/api/reports', student.token, { target_type: 'exercise', target_id: id, reason: 'error_contenido' })).status, 201, id);
    }
    for (const id of ['fisica-dinamica:m9:e9', 'sim:no-existe', 'calculo-diferencial:m0:e0']) {
      assert.equal((await call('POST', '/api/reports', student.token, { target_type: 'exercise', target_id: id, reason: 'otro' })).status, 404, id);
    }
    const admin = await register(true);
    const queue = (await call('GET', '/api/admin/moderation', admin.token)).body;
    const reported = queue.reports.find((r: { target_id: string }) => r.target_id === EX);
    assert.equal(reported.content.subject_id, 'fisica-dinamica');
    assert.match(reported.content.text, /RPM/);
    assert.equal((await call('POST', '/api/admin/moderation', admin.token, { target: 'reports', target_type: 'exercise', target_id: EX, action: 'resolve' })).status, 200);
    const [log] = await db.query('SELECT action, target_type FROM admin_actions WHERE admin_id = $1', [admin.id]);
    assert.deepEqual([log.action, log.target_type], ['resolve', 'reports:exercise']);
  });
});

describe('Fase 7: "revisado por"', () => {
  it('solo un asesor verificado con la materia verificada; queda auditado y se ve sin correo', async () => {
    const admin = await register(true);
    const review = (contentId: string, tutorId: string) => call('POST', `/api/admin/content/${encodeURIComponent(contentId)}/review`, admin.token, { tutor_id: tutorId });
    const noCourse = await tutor({ profile: true, course: false });
    const noProfile = await tutor({ profile: false, course: true });
    const good = await tutor({ profile: true, course: true });
    assert.equal((await review(EX, noCourse.id)).status, 409, 'sin la materia verificada');
    assert.equal((await review(EX, noProfile.id)).status, 409, 'sin el perfil verificado');
    assert.equal((await review(exerciseId('quimica-general', 0, 0), good.id)).status, 409, 'verificado en otra materia');
    assert.equal((await review('fisica-dinamica:m9:e9', good.id)).status, 404);
    assert.equal((await review(liveId('helice'), good.id)).status, 404, 'los problemas en vivo no se revisan');
    assert.equal((await review(EX, good.id)).status, 200);
    assert.equal((await review(simId('rotation'), good.id)).status, 200);

    const reviews = await call('GET', '/api/content/reviews?subject_id=fisica-dinamica');
    assert.deepEqual(reviews.body.map((r: { content_id: string }) => r.content_id).sort(), [EX, simId('rotation')].sort());
    assert.match(reviews.body[0].tutor_name, /Ing\. Revisor/);
    assert.ok(!reviews.raw.includes(good.email) && !reviews.raw.includes('@'), 'sin correos');
    assert.equal((await call('GET', '/api/content/reviews?subject_id=calculo-diferencial')).status, 400);

    const logs = await db.query("SELECT target_id FROM admin_actions WHERE admin_id = $1 AND action = 'review_content'", [admin.id]);
    assert.equal(logs.length, 2);
    assert.equal((await call('GET', '/api/admin/content', (await register()).token)).status, 403);
  });

  it('si el contenido cambia (otro hash) la revisión deja de mostrarse y el panel la marca vencida', async () => {
    const admin = await register(true);
    const good = await tutor({ profile: true, course: true });
    const id = exerciseId('fisica-dinamica', 1, 1);
    await call('POST', `/api/admin/content/${encodeURIComponent(id)}/review`, admin.token, { tutor_id: good.id });
    const visible = async () => (await call('GET', '/api/content/reviews?subject_id=fisica-dinamica')).body.some((r: { content_id: string }) => r.content_id === id);
    assert.ok(await visible());
    // Simula que el ejercicio cambió en src/data: el hash guardado ya no coincide.
    await db.query("UPDATE content_reviews SET content_hash = 'otro' WHERE content_id = $1", [id]);
    assert.equal(await visible(), false);
    const item = (await call('GET', '/api/admin/content', admin.token)).body.items.find((i: { id: string }) => i.id === id);
    assert.equal(item.status, 'stale');
  });
});
