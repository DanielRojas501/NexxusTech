/**
 * Fase 3: "hablar con un asesor que llevó esta materia con este profe". Con el cobro apagado, la
 * reserva es una solicitud que le llega al asesor por correo (C-1, pasos 3 y 4).
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';
process.env.BOOKING_PAYMENTS_ENABLED = 'false';

const { createApp } = await import('../app.js');
const { setMailTransport } = await import('../mailer.js');
const { db } = await import('../db.js');

const mails: Array<{ kind: string; to: string; text: string }> = [];
let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(() => {
  setMailTransport(async (mail) => {
    mails.push({ kind: mail.kind, to: mail.to, text: mail.text });
  });
  server = createApp().listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function call(method: string, path: string, options: { token?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

let counter = 0;
async function register(verified = true) {
  await db.query("DELETE FROM rate_limit_hits WHERE key LIKE 'register|%'");
  const email = `tm${++counter}@example.com`;
  const reply = await call('POST', '/api/auth/register', { body: { email, password: 'Sup3rSecret!', accept_terms: true } });
  assert.equal(reply.status, 201);
  if (verified) await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  return { token: reply.body.token as string, id: reply.body.user.id as string, email };
}
async function professor(name: string) {
  const [row] = await db.query("INSERT INTO professors (full_name, status) VALUES ($1, 'approved') RETURNING id", [name]);
  return row.id as string;
}
async function tutor(name: string, course?: { professor_id: string | null; grade?: number }) {
  const user = await register();
  const profile = await call('POST', '/api/entities/TutorProfile', {
    token: user.token, body: { full_name: name, subjects_offered: ['fisica-dinamica'], hourly_rate: 150 },
  });
  assert.equal(profile.status, 201);
  if (course) {
    const saved = await call('POST', '/api/tutor/courses', {
      token: user.token, body: { subject_id: 'fisica-dinamica', professor_id: course.professor_id, term_taken: '2026-1', grade: course.grade ?? 95 },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  }
  return { ...user, profileId: profile.body.id as string };
}
const futureDate = () => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);

describe('Fase 3: asesores por materia y profe', () => {
  it('primero quien llevó la materia con ese profe; la lista pública no expone la cuenta', async () => {
    const ruiz = await professor('Ing. Ruiz Match');
    const otro = await professor('Ing. Otro Match');
    const conOtro = await tutor('Asesor Con Otro', { professor_id: otro });
    const conRuiz = await tutor('Asesor Con Ruiz', { professor_id: ruiz });
    const soloEtiqueta = await tutor('Asesor Solo Etiqueta'); // eligió la materia al postularse, sin registrarla como llevada

    const list = await call('GET', `/api/tutors?subject_id=fisica-dinamica&professor_id=${ruiz}`);
    assert.equal(list.status, 200);
    const ids = list.body.map((t: { id: string }) => t.id);
    assert.ok(ids.indexOf(conRuiz.profileId) < ids.indexOf(conOtro.profileId), 'el que llevó al mismo profe va primero');
    assert.equal(list.body.find((t: { id: string }) => t.id === conRuiz.profileId).match, 'professor');
    assert.equal(list.body.find((t: { id: string }) => t.id === conOtro.profileId).match, 'subject');
    assert.ok(ids.includes(soloEtiqueta.profileId), 'quien la ofrece al postularse también aparece');
    assert.ok(ids.indexOf(soloEtiqueta.profileId) > ids.indexOf(conOtro.profileId), 'después de quien la registró como llevada');
    assert.equal(list.body.find((t: { id: string }) => t.id === soloEtiqueta.profileId).match, null);
    for (const t of list.body) {
      assert.ok(!('created_by_id' in t) && !JSON.stringify(t).includes('@example.com'), 'sin datos de la cuenta');
    }
    assert.equal((await call('GET', '/api/tutors?subject_id=calculo-integral')).status, 400);
  });

  it('un asesor sin correo verificado no aparece ni recibe solicitudes (su correo podría ser de otra persona)', async () => {
    const t = await tutor('Asesor Sin Verificar', { professor_id: null });
    await db.query('UPDATE users SET email_verified_at = NULL WHERE email = $1', [t.email]);
    const list = await call('GET', '/api/tutors?subject_id=fisica-dinamica');
    assert.ok(!list.body.some((x: { id: string }) => x.id === t.profileId));
    const student = await register();
    const before = mails.length;
    const reply = await call('POST', '/api/entities/Booking', {
      token: student.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1 },
    });
    assert.equal(reply.status, 409);
    assert.equal(mails.length, before, 'no salió ningún correo');
  });

  it('solo un asesor con perfil registra materias, y con un profe aprobado', async () => {
    const student = await register();
    const noProfile = await call('POST', '/api/tutor/courses', { token: student.token, body: { subject_id: 'fisica-dinamica' } });
    assert.equal(noProfile.status, 403);
    const t = await tutor('Asesor Profe Falso');
    const fake = await call('POST', '/api/tutor/courses', {
      token: t.token, body: { subject_id: 'fisica-dinamica', professor_id: '00000000-0000-4000-8000-00000000f00d' },
    });
    assert.equal(fake.status, 404);
    const verified = await call('POST', '/api/tutor/courses', { token: t.token, body: { subject_id: 'fisica-dinamica', grade: 60 } });
    assert.equal(verified.status, 400, 'calificación reprobatoria');
  });
});

describe('Fase 3: solicitud de asesoría sin pago', () => {
  it('la reserva queda como solicitud, el asesor recibe un correo y la ve en "Mis solicitudes"', async () => {
    const prof = await professor('Ing. Solicitud');
    const t = await tutor('Asesor Solicitud', { professor_id: prof });
    const student = await register();
    const booking = await call('POST', '/api/entities/Booking', {
      token: student.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1 },
    });
    assert.equal(booking.status, 201, JSON.stringify(booking.body));
    assert.equal(booking.body.status, 'requested');
    assert.equal(booking.body.notified, true, 'el alumno sabe que el correo sí salió');
    const mail = mails.find((m) => m.kind === 'tutor_request' && m.to === t.email);
    assert.ok(mail, 'el asesor recibe el aviso');
    assert.ok(mail.text.includes(student.email), 'con el correo del alumno para ponerse de acuerdo');

    const inbox = await call('GET', '/api/tutor/bookings', { token: t.token });
    assert.equal(inbox.body.length, 1);
    assert.equal(inbox.body[0].student_email, student.email);
    const stranger = await register();
    assert.deepEqual((await call('GET', '/api/tutor/bookings', { token: stranger.token })).body, [], 'nadie más ve sus solicitudes');

    // No hay forma de pagar desde el loop con el cobro apagado.
    const checkout = await call('POST', '/api/functions/createCheckoutSession', { token: student.token, body: { kind: 'booking', booking_id: booking.body.id } });
    assert.equal(checkout.status, 503);

    assert.equal((await call('POST', `/api/tutor/bookings/${booking.body.id}/decline`, { token: stranger.token })).status, 404);
    assert.equal((await call('POST', `/api/tutor/bookings/${booking.body.id}/decline`, { token: t.token })).status, 200);
    const mine = await call('GET', `/api/entities/Booking/${booking.body.id}`, { token: student.token });
    assert.equal(mine.body.status, 'declined');
  });

  it('la solicitud se liga a la pista solo si es del mismo alumno; el alumno puede cancelarla', async () => {
    const t = await tutor('Asesor Pista', { professor_id: null });
    const alice = await register();
    const bob = await register();
    const [conv] = await db.query("INSERT INTO ai_conversations (user_id, kind) VALUES ($1, 'photo') RETURNING id", [alice.id]);
    const hijack = await call('POST', '/api/entities/Booking', {
      token: bob.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1, conversation_id: conv.id },
    });
    assert.equal(hijack.status, 201);
    assert.equal(hijack.body.conversation_id, undefined, 'la pista de otra persona no se liga');

    const own = await call('POST', '/api/entities/Booking', {
      token: alice.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1, conversation_id: conv.id },
    });
    assert.equal(own.body.conversation_id, conv.id);
    const [escalated] = await db.query('SELECT escalated_at FROM ai_conversations WHERE id = $1', [conv.id]);
    assert.ok(escalated.escalated_at, 'la pista queda marcada como escalada');
    assert.equal((await call('DELETE', `/api/entities/Booking/${own.body.id}`, { token: alice.token })).status, 204);
  });

  it('pedir asesoría exige correo verificado, una solicitud abierta por asesor y máximo 5 al día', async () => {
    const t = await tutor('Asesor Antispam', { professor_id: null });
    const request = (token: string, tutorId = t.profileId) => call('POST', '/api/entities/Booking', {
      token, body: { tutor_id: tutorId, subject: 'fisica-dinamica', date: futureDate(), hours: 1 },
    });
    assert.equal((await request((await register(false)).token)).status, 403, 'sin correo verificado no se manda nada');

    const student = await register();
    const first = await request(student.token);
    assert.equal(first.status, 201);
    assert.equal((await request(student.token)).status, 409, 'una sola solicitud abierta con el mismo asesor');

    // Crear y borrar no reinicia el tope diario (los intentos cuentan, también el rechazado con 409).
    await call('DELETE', `/api/entities/Booking/${first.body.id}`, { token: student.token });
    for (let i = 0; i < 3; i += 1) {
      const reply = await request(student.token);
      assert.equal(reply.status, 201, `intento ${i + 3}`);
      await call('DELETE', `/api/entities/Booking/${reply.body.id}`, { token: student.token });
    }
    assert.equal((await request(student.token)).status, 429);
  });

  it('el alumno puede quitar de su lista una solicitud rechazada', async () => {
    const t = await tutor('Asesor Rechaza', { professor_id: null });
    const student = await register();
    const booking = await call('POST', '/api/entities/Booking', {
      token: student.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1 },
    });
    await call('POST', `/api/tutor/bookings/${booking.body.id}/decline`, { token: t.token });
    assert.equal((await call('DELETE', `/api/entities/Booking/${booking.body.id}`, { token: student.token })).status, 204);
  });

  it('un asesor con solicitudes (y rechazadas) puede borrar su perfil', async () => {
    const t = await tutor('Asesor Que Se Va', { professor_id: null });
    const student = await register();
    const booking = await call('POST', '/api/entities/Booking', {
      token: student.token, body: { tutor_id: t.profileId, subject: 'fisica-dinamica', date: futureDate(), hours: 1 },
    });
    await call('POST', `/api/tutor/bookings/${booking.body.id}/decline`, { token: t.token });
    assert.equal((await call('DELETE', `/api/entities/TutorProfile/${t.profileId}`, { token: t.token })).status, 204);
  });
});
