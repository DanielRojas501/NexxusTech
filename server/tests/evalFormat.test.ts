/**
 * Fase 2: Cátedra como "formato de evaluación". Solo campos cerrados, moderación previa,
 * reportes que ocultan y respuestas públicas sin autor.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';

const { createApp } = await import('../app.js');
const { db } = await import('../db.js');
const { currentTerm } = await import('../../src/lib/launch.js');

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
before(() => {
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
async function register(role: 'user' | 'admin' = 'user', verified = true) {
  // Esta suite crea más de 30 cuentas desde la misma IP; el límite de registro no es lo que se prueba aquí.
  await db.query("DELETE FROM rate_limit_hits WHERE key LIKE 'register|%'");
  const email = `ef${++counter}@example.com`;
  const reply = await call('POST', '/api/auth/register', { body: { email, password: 'Sup3rSecret!', accept_terms: true } });
  assert.equal(reply.status, 201);
  if (role === 'admin') await db.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  // Solo los reportes de cuentas verificadas cuentan para ocultar; aquí se verifica por SQL.
  if (verified) await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  return { token: reply.body.token as string, id: reply.body.user.id as string, email };
}

const TERM = currentTerm();
const valid = (extra: Record<string, unknown> = {}) => ({
  subject_id: 'fisica-dinamica',
  professor_name: `Ing. Prueba ${String.fromCharCode(65 + (counter % 26))}${counter}`.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]),
  term: TERM,
  weight_exam: 70, weight_homework: 20, weight_project: 10, weight_other: 0,
  num_parciales: 3,
  exam_type: 'abierto',
  allows_formula_sheet: 'propio',
  allows_calculator: 'cientifica',
  has_extraordinario: true,
  parcial_dates: ['2027-02-10', '2027-03-10'],
  ...extra,
});
const create = (token: string, body: unknown) => call('POST', '/api/catedra/formats', { token, body });
const publicFormats = (subject = 'fisica-dinamica') => call('GET', `/api/catedra/formats?subject_id=${subject}`);

let admin: Awaited<ReturnType<typeof register>>;
before(async () => {
  admin = await register('admin');
});

describe('Fase 2: solo campos cerrados', () => {
  it('rechaza texto libre, campos extra y ponderaciones que no suman 100', async () => {
    const { token } = await register();
    const cases: Array<[string, unknown]> = [
      ['campo extra de opinión', valid({ comment: 'Es muy estricto y grosero' })],
      ['ponderaciones ≠ 100', valid({ weight_exam: 90 })],
      ['tipo de examen inventado', valid({ exam_type: 'sorpresa' })],
      ['materia oculta', valid({ subject_id: 'calculo-integral' })],
      ['semestre mal escrito', valid({ term: '2027-3' })],
      ['más fechas que parciales', valid({ num_parciales: 1 })],
      ['fecha inválida', valid({ parcial_dates: ['2027-02-30'] })],
      ['fechas fuera de orden', valid({ parcial_dates: ['2027-03-10', '2027-02-10'] })],
      ['profe con enlace', valid({ professor_name: 'Ana López www.ejemplo.com' })],
      ['profe con opinión larga', valid({ professor_name: 'Ana López es la peor profe del tec' })],
      ['profe con dominio', valid({ professor_name: 'Ana López ejemplo.com' })],
      ['profe y nombre a la vez', valid({ professor_id: '00000000-0000-4000-8000-000000000001' })],
      ['ni profe ni nombre', { ...valid(), professor_name: undefined }],
    ];
    for (const [name, body] of cases) {
      const reply = await create(token, body);
      assert.equal(reply.status, 400, `${name}: ${JSON.stringify(reply.body)}`);
    }
  });

  it('acepta títulos con punto en el nombre del profe', async () => {
    const { token } = await register();
    for (const name of ['M.C. Ana López', 'Dr. José Ñúñez', "Ing. Mary O'Neil"]) {
      assert.equal((await create(token, valid({ professor_name: name }))).status, 201, name);
    }
  });

  it('exige sesión para capturar y reportar', async () => {
    assert.equal((await call('POST', '/api/catedra/formats', { body: valid() })).status, 401);
    assert.equal((await call('POST', '/api/reports', { body: { target_type: 'exercise', target_id: 'x', reason: 'otro' } })).status, 401);
  });
});

describe('Fase 2: moderación previa y respuestas sin autor', () => {
  it('una captura no se publica hasta que un admin la aprueba; la ficha pública no trae autor', async () => {
    const author = await register();
    const body = valid({ professor_name: 'Mtra. Laura Gómez' });
    const created = await create(author.token, body);
    assert.equal(created.status, 201);
    assert.deepEqual(Object.keys(created.body).sort(), ['id', 'status']);
    assert.equal(created.body.status, 'pending');
    assert.ok(!(await publicFormats()).body.some((f: { id: string }) => f.id === created.body.id), 'pendiente: no se ve');
    assert.ok(!(await call('GET', '/api/catedra/professors')).body.some((p: { full_name: string }) => p.full_name === 'Mtra. Laura Gómez'));

    const queue = await call('GET', '/api/admin/moderation', { token: admin.token });
    assert.ok(queue.body.formats.some((f: { id: string }) => f.id === created.body.id));
    assert.equal((await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id: created.body.id, action: 'approve' } })).status, 200);

    const listed = (await publicFormats()).body.find((f: { id: string }) => f.id === created.body.id);
    assert.ok(listed, 'aprobado: se ve');
    assert.equal(listed.professor_name, 'Mtra. Laura Gómez');
    assert.deepEqual(listed.parcial_dates, ['2027-02-10', '2027-03-10']);
    for (const hidden of ['created_by_id', 'created_by_name', 'reviewed_by_id', 'status']) {
      assert.ok(!(hidden in listed), `${hidden} no debe salir`);
    }
    assert.ok(!JSON.stringify(listed).includes(author.id));
    // Aprobar el formato aprobó también al profe nuevo.
    assert.ok((await call('GET', '/api/catedra/professors')).body.some((p: { full_name: string }) => p.full_name === 'Mtra. Laura Gómez'));
  });

  it('cada fecha conserva su número de parcial aunque falten las anteriores', async () => {
    const { token } = await register();
    const created = await create(token, valid({ professor_name: 'Ing. Solo Tercero', parcial_dates: [null, null, '2027-05-10'] }));
    assert.equal(created.status, 201);
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id: created.body.id, action: 'approve' } });
    const listed = (await publicFormats()).body.find((f: { id: string }) => f.id === created.body.id);
    assert.deepEqual(listed.parcial_dates, [null, null, '2027-05-10'], 'la fecha sigue siendo la del parcial 3');
  });

  it('un profe ya registrado con acento inicial se reutiliza, y dos altas simultáneas no chocan', async () => {
    const { token } = await register();
    assert.equal((await create(token, valid({ professor_name: 'Ángel Pérez Ríos' }))).status, 201);
    assert.equal((await create(token, valid({ professor_name: 'Ángel  Pérez Ríos' }))).status, 201, 'no responde 500');
    const [a, b] = await Promise.all([
      create((await register()).token, valid({ professor_name: 'Ing. Simultáneo Uno' })),
      create((await register()).token, valid({ professor_name: 'Ing. Simultáneo Uno' })),
    ]);
    assert.deepEqual([a.status, b.status], [201, 201]);
    const rows = await db.query("SELECT count(*)::int AS n FROM professors WHERE full_name IN ('Ángel Pérez Ríos', 'Ing. Simultáneo Uno')");
    assert.equal(rows[0].n, 2);
  });

  it('un formato de un profe rechazado no se puede aprobar; rechazar al profe rechaza sus capturas', async () => {
    const { token } = await register();
    const created = await create(token, valid({ professor_name: 'Ing. Duplicado Erróneo' }));
    const [prof] = await db.query("SELECT id FROM professors WHERE full_name = 'Ing. Duplicado Erróneo'");
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'professor', id: prof.id, action: 'reject' } });
    const [format] = await db.query('SELECT status FROM eval_formats WHERE id = $1', [created.body.id]);
    assert.equal(format.status, 'rejected', 'la captura pendiente se rechaza con su profe');
    const approve = await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id: created.body.id, action: 'approve' } });
    assert.equal(approve.status, 409);
  });

  it('un professor_id mal formado en la consulta pública responde 400, no 500', async () => {
    const reply = await call('GET', `/api/catedra/formats?subject_id=fisica-dinamica&professor_id=${'-'.repeat(36)}`);
    assert.equal(reply.status, 400);
  });

  it('el mismo profe con otras mayúsculas o espacios no se duplica', async () => {
    const { token } = await register();
    const a = await create(token, valid({ professor_name: 'Dr.  Pedro   Ruiz' }));
    const b = await create(token, valid({ professor_name: 'dr. pedro ruiz' }));
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    const rows = await db.query("SELECT count(*)::int AS n FROM professors WHERE lower(full_name) LIKE 'dr. pedro ruiz'");
    assert.equal(rows[0].n, 1);
  });

  it('solo un admin modera', async () => {
    const user = await register();
    assert.equal((await call('GET', '/api/admin/moderation', { token: user.token })).status, 403);
    assert.equal((await call('GET', '/api/admin/moderation')).status, 401);
    const body = { target: 'eval_format', id: '00000000-0000-4000-8000-000000000001', action: 'approve' };
    assert.equal((await call('POST', '/api/admin/moderation', { token: user.token, body })).status, 403);
    // Nadie se puede autoascender a admin.
    assert.equal((await call('PATCH', '/api/auth/me', { token: user.token, body: { role: 'admin' } })).status, 400);
  });

  it('una persona no puede llenar la cola de moderación', async () => {
    const { token } = await register();
    for (let i = 0; i < 10; i += 1) assert.equal((await create(token, valid({ professor_name: 'Ing. Cola Llena' }))).status, 201);
    assert.equal((await create(token, valid({ professor_name: 'Ing. Cola Llena' }))).status, 429);
  });
});

describe('Fase 2: reportes', () => {
  async function approvedFormat() {
    const author = await register();
    const created = await create(author.token, valid({ professor_name: `Ing. Reportado ${'xyzw'[counter % 4]}${'abcd'[counter % 4]}` }));
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id: created.body.id, action: 'approve' } });
    return created.body.id as string;
  }
  const report = (token: string, id: string) =>
    call('POST', '/api/reports', { token, body: { target_type: 'eval_format', target_id: id, reason: 'dato_falso' } });
  const visible = async (id: string) => (await publicFormats()).body.some((f: { id: string }) => f.id === id);

  it('tres reportes de personas distintas lo ocultan; los repetidos de una misma persona no cuentan', async () => {
    const id = await approvedFormat();
    const reporter = await register();
    for (let i = 0; i < 5; i += 1) assert.equal((await report(reporter.token, id)).status, 201);
    assert.ok(await visible(id), 'un solo reportero, aunque insista, no lo oculta');
    await report((await register()).token, id);
    assert.ok(await visible(id));
    await report((await register()).token, id);
    assert.ok(!(await visible(id)), 'con 3 reportes deja de verse');

    const queue = (await call('GET', '/api/admin/moderation', { token: admin.token })).body;
    assert.ok(queue.formats.some((f: { id: string; open_reports: number }) => f.id === id && f.open_reports === 3));
    assert.equal((await report((await register()).token, id)).status, 404, 'lo que ya está oculto no se reporta otra vez');
    // El admin lo vuelve a aprobar: se ve de nuevo y sus reportes se cierran.
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id, action: 'approve' } });
    assert.ok(await visible(id));
    const open = await db.query("SELECT count(*)::int AS n FROM content_reports WHERE target_id = $1 AND status = 'open'", [id]);
    assert.equal(open[0].n, 0);
  });

  it('cuentas sin verificar no bastan para ocultar un formato (Sybil)', async () => {
    const id = await approvedFormat();
    for (let i = 0; i < 5; i += 1) await report((await register('user', false)).token, id);
    assert.ok(await visible(id), 'cinco cuentas desechables no lo ocultan');
    const queue = (await call('GET', '/api/admin/moderation', { token: admin.token })).body;
    assert.ok(queue.reports.some((r: { target_id: string; count: number }) => r.target_id === id && r.count === 5), 'pero sí llegan a la cola');
  });

  it('un profe reportado no se oculta solo: queda para revisión', async () => {
    const id = await approvedFormat();
    const [{ professor_id: prof }] = await db.query('SELECT professor_id FROM eval_formats WHERE id = $1', [id]);
    for (let i = 0; i < 3; i += 1) {
      await call('POST', '/api/reports', { token: (await register()).token, body: { target_type: 'professor', target_id: prof, reason: 'dato_falso' } });
    }
    assert.ok(await visible(id), 'sus formatos siguen visibles');
  });

  it('una persona no puede tener más de 20 reportes abiertos ni reportar objetivos inventados', async () => {
    const { token } = await register();
    // Objetivos reales: todo el contenido de lanzamiento (Fase 7: ya no vale cualquier id) y perfiles de asesor.
    const { CONTENT } = await import('../../src/lib/contentIds.js');
    const targets: Array<[string, string]> = [...CONTENT.keys()].map((id) => ['exercise', id]);
    while (targets.length < 21) {
      const owner = await register();
      const profile = await call('POST', '/api/entities/TutorProfile', { token: owner.token, body: { full_name: 'Ing. Reportable', subjects_offered: ['calculo'], hourly_rate: 200 } });
      targets.push(['tutor_profile', profile.body.id]);
    }
    const report = ([type, id]: [string, string]) => call('POST', '/api/reports', { token, body: { target_type: type, target_id: id, reason: 'otro' } });
    for (const target of targets.slice(0, 20)) assert.equal((await report(target)).status, 201, target.join(' '));
    assert.equal((await report(targets[20])).status, 429);
    const other = await register();
    const bad = (target_type: string, target_id: string) =>
      call('POST', '/api/reports', { token: other.token, body: { target_type, target_id, reason: 'otro' } });
    assert.equal((await bad('tutor_profile', '00000000-0000-4000-8000-00000000beef')).status, 404);
    assert.equal((await bad('exercise', 'CUALQUIER COSA <script>')).status, 404);
  });

  it('el mismo UUID en mayúsculas cuenta como el mismo objetivo y la misma persona', async () => {
    const id = await approvedFormat();
    const reporter = await register();
    await report(reporter.token, id);
    await report(reporter.token, id.toUpperCase());
    const rows = await db.query('SELECT count(*)::int AS n FROM content_reports WHERE lower(target_id) = $1', [id]);
    assert.equal(rows[0].n, 1);
  });

  it('descartar reportes infundados vuelve a publicar lo que ocultaron', async () => {
    const id = await approvedFormat();
    for (let i = 0; i < 3; i += 1) await report((await register()).token, id.toUpperCase());
    assert.ok(!(await visible(id)));
    const dismiss = await call('POST', '/api/admin/moderation', {
      token: admin.token, body: { target: 'reports', target_type: 'eval_format', target_id: id, action: 'dismiss' },
    });
    assert.equal(dismiss.status, 200);
    assert.ok(await visible(id), 'vuelve a verse');
  });

  it('retirar un formato lo quita de la vista pública', async () => {
    const id = await approvedFormat();
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id, action: 'withdraw' } });
    assert.ok(!(await visible(id)));
  });

  it('reportar algo que no existe responde 404; un ejercicio se puede reportar por su id', async () => {
    const { token } = await register();
    assert.equal((await report(token, '00000000-0000-4000-8000-00000000dead')).status, 404);
    assert.equal((await report(token, 'no-es-uuid')).status, 404);
    const exercise = await call('POST', '/api/reports', { token, body: { target_type: 'exercise', target_id: 'fisica-dinamica:m1:e1', reason: 'error_contenido' } });
    assert.equal(exercise.status, 201);
  });
});

describe('Fase 2: mi parcial', () => {
  it('guarda el profe por materia y devuelve su formato aprobado', async () => {
    const author = await register();
    const created = await create(author.token, valid({ professor_name: 'Ing. Mi Parcial', subject_id: 'quimica-general' }));
    await call('POST', '/api/admin/moderation', { token: admin.token, body: { target: 'eval_format', id: created.body.id, action: 'approve' } });
    const prof = (await call('GET', '/api/catedra/professors')).body.find((p: { full_name: string }) => p.full_name === 'Ing. Mi Parcial');

    const student = await register();
    const saved = await call('POST', '/api/me/courses', { token: student.token, body: { subject_id: 'quimica-general', professor_id: prof.id, term: TERM } });
    assert.equal(saved.status, 200);
    const course = saved.body.find((c: { subject_id: string }) => c.subject_id === 'quimica-general');
    assert.equal(course.professor_name, 'Ing. Mi Parcial');
    assert.equal(course.format.id, created.body.id);
    assert.ok(!('created_by_id' in course.format));

    // Un profe sin aprobar no se puede elegir, y cada quien solo ve lo suyo.
    assert.equal((await call('POST', '/api/me/courses', { token: student.token, body: { subject_id: 'quimica-general', professor_id: '00000000-0000-4000-8000-000000000009', term: TERM } })).status, 404);
    assert.deepEqual((await call('GET', '/api/me/courses', { token: author.token })).body, []);
    assert.equal((await call('GET', '/api/me/courses')).status, 401);
  });
});
