/**
 * Fase 1: solo las materias de lanzamiento aparecen en catálogo, búsqueda, examen, reto del día
 * y Laboratorio. Corre aparte, con el alias "@/" del frontend (npm run test:launch).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Rutas en variable: son módulos JS del frontend, sin tipos para tsc (tsconfig.server.json).
const load = (path: string) => import(path);
const subjects = await load('../../src/data/subjects.js');
const exam = await load('../../src/data/examBank.js');
const search = await load('../../src/data/searchIndex.js');
const live = await load('../../src/data/liveProblems.js');

const LAUNCH = ['fisica-dinamica', 'quimica-general', 'ecuaciones-diferenciales'];
const names: string[] = subjects.SUBJECTS.map((s: { name: string }) => s.name);

describe('Materias de lanzamiento', () => {
  it('el catálogo tiene exactamente las 3 materias, en orden', () => {
    assert.deepEqual(subjects.LAUNCH_SUBJECT_IDS, LAUNCH);
    assert.deepEqual(subjects.SUBJECTS.map((s: { id: string }) => s.id), LAUNCH);
    assert.equal(subjects.getSubject('calculo-integral'), undefined, 'una materia oculta no tiene página');
  });

  it('la búsqueda solo lleva a las 3 materias y a ninguna página quitada', () => {
    for (const item of search.getSearchIndex()) {
      assert.ok(!item.to.startsWith('/formulario') && !item.to.startsWith('/diagnostico'), item.to);
      if (item.to.startsWith('/materia/')) assert.ok(LAUNCH.includes(item.to.slice(9)), item.to);
      if (item.type !== 'Materia' && item.type !== 'Simulación 3D') assert.ok(names.includes(item.subtitle), `${item.type}: ${item.subtitle}`);
    }
    for (const sim of subjects.LAUNCH_SIMS) {
      assert.ok(subjects.SUBJECTS.some((s: { sim: string | null }) => s.sim === sim));
    }
  });

  it('el reto del día sale siempre de las 3 materias', () => {
    for (let d = 1; d <= 60; d += 1) {
      const day = `2027-01-${String((d % 28) + 1).padStart(2, '0')}-${d}`;
      assert.ok(names.includes(exam.buildDailyChallenge(day).subject));
    }
  });

  it('el simulacro es de una sola materia, con el número de reactivos pedido y respuestas finitas', () => {
    for (const name of names) {
      const questions = exam.buildExam(10, name);
      assert.equal(questions.length, 10);
      for (const q of questions) {
        assert.equal(q.subject, name);
        assert.ok(Number.isFinite(q.answer), q.text);
      }
    }
  });

  it('un simulacro de 10 reactivos no repite enunciados', () => {
    for (let run = 0; run < 200; run += 1) {
      for (const name of names) {
        const texts = exam.buildExam(10, name).map((q: { text: string }) => q.text);
        assert.equal(new Set(texts).size, texts.length, `${name}: ${texts.join(' | ')}`);
      }
    }
  });

  it('el bloque con fricción nunca da una aceleración negativa', () => {
    for (let i = 0; i < 500; i += 1) {
      for (const q of exam.buildExam(5, 'Física General / Dinámica')) {
        if (q.text.includes('μk')) assert.ok(q.answer > 0, q.text);
      }
    }
  });

  it('los problemas en vivo son de las 3 materias', () => {
    assert.ok(live.LIVE_PROBLEMS.length > 0);
    for (const p of live.LIVE_PROBLEMS) assert.ok(LAUNCH.includes(p.subject), p.id);
  });
});

describe('Fase 7: contenido revisable', () => {
  it('la lista de problemas en vivo de contentIds coincide con src/data/liveProblems.js', async () => {
    const { LIVE_PROBLEM_IDS } = await load('../../src/lib/contentIds.ts');
    const fromIds = LIVE_PROBLEM_IDS.map((p: { id: string; subjectId: string }) => `${p.subjectId}:${p.id}`).sort();
    const fromData = live.LIVE_PROBLEMS.map((p: { id: string; subject: string }) => `${p.subject}:${p.id}`).sort();
    assert.deepEqual(fromIds, fromData);
  });

  it('cada ejercicio y simulador de las 3 materias tiene un id', async () => {
    const { CONTENT, exerciseId, simId } = await load('../../src/lib/contentIds.ts');
    for (const s of subjects.SUBJECTS) {
      s.modules.forEach((m: { exercises: unknown[] }, mi: number) => m.exercises.forEach((_: unknown, ei: number) => assert.ok(CONTENT.has(exerciseId(s.id, mi, ei)))));
      if (s.sim) assert.ok(CONTENT.has(simId(s.sim)), s.sim);
    }
  });

  it('las fichas de teoría no contradicen las unidades de sus fórmulas', async () => {
    const { THEORY } = await load('../../src/data/simTheory.js');
    const { stressMPa } = await load('../../src/components/sims/trussScene.js');
    for (const [key, sheet] of Object.entries(THEORY) as Array<[string, { laws: Array<{ tex: string }>; vars: Array<{ sym: string; desc: string }>; notes: string[] }]>) {
      // ω en una fórmula de potencia (Tω) o velocidad tangencial (ωr) solo cuadra en rad/s.
      const omega = sheet.vars.find((v) => v.sym === '\\omega');
      if (omega) assert.doesNotMatch(omega.desc, /\(RPM\)/, `${key}: ω dice RPM pero sus fórmulas usan rad/s`);
    }
    // "cada kN equivale a X MPa" debe salir del área que usa el simulador.
    const note = THEORY.truss3d.notes.find((n: string) => /cada kN equivale/.test(n));
    const said = Number(note.match(/a (\d+(?:\.\d+)?) MPa/)[1]);
    assert.equal(said, stressMPa(1000));
  });
});

it('migrateStorage copia las llaves de ApoyandoTec y borra los tokens viejos', async () => {
  const { migrateStorage } = await load('../../src/lib/migrateStorage.js');
  const data = new Map<string, string>([
    ['apoya_guest_progress', '{"x":1}'],
    ['vertice-its-prefs', '{"preset":"clasico"}'],
    ['nexxus_tech_prefs', '{"preset":"premium"}'],
    ['apoyandotec_access_token', 'viejo'],
  ]);
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  migrateStorage(storage);
  assert.equal(data.get('nexxus_guest_progress'), '{"x":1}');
  assert.equal(data.get('nexxus_tech_prefs'), '{"preset":"premium"}', 'no pisa una llave nueva que ya existe');
  assert.deepEqual([...data.keys()].sort(), ['nexxus_guest_progress', 'nexxus_tech_prefs']);
});
