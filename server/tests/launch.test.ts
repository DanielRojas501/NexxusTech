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
