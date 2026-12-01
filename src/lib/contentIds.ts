// Ids del contenido que se puede reportar y revisar (Fase 7). Lo usan el frontend y el servidor, por eso
// importa solo los datos que no dependen de nada (las materias y las fichas de teoría son JS plano).
import { MATH_SUBJECTS } from '../data/subjectsMath.js';
import { SCIENCE_SUBJECTS } from '../data/subjectsScience.js';
import { THEORY } from '../data/simTheory.js';
import { LAUNCH_SUBJECT_IDS } from './launch.js';

export type ContentKind = 'exercise' | 'sim' | 'live';
export interface ContentEntry {
  id: string;
  subjectId: string;
  kind: ContentKind;
  label: string;
  /** Lo que se revisa: enunciado y respuesta (o la ficha de teoría), normalizado. Si cambia, la revisión vence. */
  text: string;
}

type Exercise = { q: string; answer: unknown };
type Module = { title: string; exercises: Exercise[] };
type Subject = { id: string; name: string; sim: string | null; modules: Module[] };

/**
 * Problemas en vivo de las materias de lanzamiento. Viven en src/data/liveProblems.js, que depende de
 * alias del frontend; la prueba de test:launch comprueba que esta lista coincide con ese archivo.
 */
export const LIVE_PROBLEM_IDS: Array<{ id: string; subjectId: string; title: string }> = [
  { id: 'helice', subjectId: 'fisica-dinamica', title: 'Hélice con aceleración angular' },
  { id: 'resorte', subjectId: 'ecuaciones-diferenciales', title: 'Oscilador masa-resorte' },
];

const norm = (value: string) => value.replace(/\s+/g, ' ').trim();

export const exerciseId = (subjectId: string, moduleIndex: number, exerciseIndex: number) => `${subjectId}:m${moduleIndex}:e${exerciseIndex}`;
export const simId = (sim: string) => `sim:${sim}`;
export const liveId = (id: string) => `live:${id}`;

function build(): Map<string, ContentEntry> {
  const all = [...(MATH_SUBJECTS as Subject[]), ...(SCIENCE_SUBJECTS as Subject[])];
  const entries = new Map<string, ContentEntry>();
  for (const subjectId of LAUNCH_SUBJECT_IDS) {
    const subject = all.find((s) => s.id === subjectId);
    if (!subject) continue;
    subject.modules.forEach((m, mi) => m.exercises.forEach((ex, ei) => {
      const id = exerciseId(subjectId, mi, ei);
      entries.set(id, { id, subjectId, kind: 'exercise', label: `${m.title} · Ejercicio ${ei + 1}`, text: norm(`${ex.q} | ${JSON.stringify(ex.answer)}`) });
    }));
    const theory = subject.sim ? (THEORY as Record<string, { title: string }>)[subject.sim] : undefined;
    if (subject.sim && theory) {
      const id = simId(subject.sim);
      entries.set(id, { id, subjectId, kind: 'sim', label: `Simulador · ${theory.title}`, text: norm(JSON.stringify(theory)) });
    }
  }
  for (const live of LIVE_PROBLEM_IDS) {
    const id = liveId(live.id);
    entries.set(id, { id, subjectId: live.subjectId, kind: 'live', label: `Problema en vivo · ${live.title}`, text: id });
  }
  return entries;
}

/** Todo el contenido de las materias de lanzamiento, por id. */
export const CONTENT: ReadonlyMap<string, ContentEntry> = build();
