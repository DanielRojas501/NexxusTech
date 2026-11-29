import { MATH_SUBJECTS } from './subjectsMath';
import { SCIENCE_SUBJECTS } from './subjectsScience';
import { OTHER_SUBJECTS } from './subjectsOther';
import { normalize } from '@/lib/check';

/**
 * Materias de lanzamiento (CLAUDE.md). Las otras 15 siguen en src/data/subjects*.js, pero sin
 * catálogo, búsqueda, examen ni ruta: para reactivar una basta con agregar su id aquí.
 */
export const LAUNCH_SUBJECT_IDS = ['fisica-dinamica', 'quimica-general', 'ecuaciones-diferenciales'];

const ALL_SUBJECTS = [...MATH_SUBJECTS, ...SCIENCE_SUBJECTS, ...OTHER_SUBJECTS];
export const SUBJECTS = LAUNCH_SUBJECT_IDS.map((id) => ALL_SUBJECTS.find((s) => s.id === id));

/** Simuladores ligados a las materias de lanzamiento (el Laboratorio solo muestra estos). */
export const LAUNCH_SIMS = [...new Set(SUBJECTS.map((s) => s.sim).filter(Boolean))];

export const TOTAL_TOPICS = SUBJECTS.reduce((n, s) => n + s.syllabus.length, 0);

export const getSubject = (id) => SUBJECTS.find((s) => s.id === id);

export function searchSubjects(query) {
  const q = normalize(query.trim());
  return SUBJECTS.map((s) => {
    if (!q) return { subject: s, matches: [] };
    const topics = [...s.syllabus, ...s.modules.map((m) => m.title)];
    const matches = [...new Set(topics.filter((t) => normalize(t).includes(q)))];
    const hit = normalize(s.name).includes(q) || normalize(s.description).includes(q) || matches.length > 0;
    return hit ? { subject: s, matches } : null;
  }).filter(Boolean);
}