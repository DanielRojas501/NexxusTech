// Materias de lanzamiento y semestre: los usa el frontend (src/data/subjects.js) y el servidor
// (validación de Cátedra y "mi parcial"), así que viven en un módulo sin dependencias.
import { localDay } from './streakRules.js';

/** Materias de lanzamiento (CLAUDE.md). Para reactivar otra materia basta con agregar su id. */
export const LAUNCH_SUBJECT_IDS = ['fisica-dinamica', 'quimica-general', 'ecuaciones-diferenciales'] as const;
export type LaunchSubjectId = (typeof LAUNCH_SUBJECT_IDS)[number];

export const TERM_PATTERN = /^\d{4}-(1|2)$/;

/** Semestre en curso: "AAAA-1" de enero a junio, "AAAA-2" de julio a diciembre (julio ya cuenta para el siguiente). */
export function currentTerm(day: string = localDay()): string {
  const [year, month] = day.split('-').map(Number);
  return `${year}-${month <= 6 ? 1 : 2}`;
}
