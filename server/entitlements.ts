/**
 * Único lugar donde se decide el acceso (Fase 4). Funciones puras: reciben al usuario y sus compras
 * activas y no tocan la base, así se prueban con una tabla de casos.
 */
export type Plan = 'free' | 'trial' | 'pass' | 'premium';

export const TRIAL_DAYS = 14;
export const PASS_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlanUser {
  trial_ends_at: string | Date | null;
}
export interface PlanPurchase {
  kind: 'pass' | 'semester';
  subject_id: string | null;
  status: string;
  starts_at: string | Date;
  ends_at: string | Date;
}

const ms = (value: string | Date) => new Date(value).getTime();
const current = (p: PlanPurchase, now: number) => p.status === 'active' && ms(p.starts_at) <= now && now < ms(p.ends_at);

/**
 * Plan del usuario para una materia. `subjectId = null` (Profe Bot de texto sin materia): cuenta
 * cualquier pase vigente.
 */
export function planFor(user: PlanUser, purchases: PlanPurchase[], subjectId: string | null, now = Date.now()): Plan {
  const live = purchases.filter((p) => current(p, now));
  if (live.some((p) => p.kind === 'semester')) return 'premium';
  if (live.some((p) => p.kind === 'pass' && (subjectId === null || p.subject_id === subjectId))) return 'pass';
  if (user.trial_ends_at && now < ms(user.trial_ends_at)) return 'trial';
  return 'free';
}

/** Cuotas diarias por plan (decisión 2 de la Fase 4). El trial es Premium. */
export function quotaFor(plan: Plan): { photos: number; texts: number } {
  switch (plan) {
    case 'premium':
    case 'trial':
      return { photos: 20, texts: 200 };
    case 'pass':
      return { photos: 15, texts: 200 };
    default:
      return { photos: 3, texts: 20 };
  }
}

export const trialWindow = (now = Date.now()) => ({ starts: new Date(now), ends: new Date(now + TRIAL_DAYS * DAY_MS) });
export const passWindow = (now = Date.now()) => ({ starts: new Date(now), ends: new Date(now + PASS_DAYS * DAY_MS) });

/**
 * Fin del Premium semestral: la primera fecha de SEMESTER_END_DATES (fin del día en Saltillo) que
 * aún no pasa. null si no hay ninguna configurada.
 */
export function semesterEnd(dates: string[], now = Date.now()): Date | null {
  // ponytail: UTC-6 fijo (México quitó el horario de verano en 2022); usa Intl si cambia.
  const ends = dates.map((d) => new Date(`${d}T23:59:59-06:00`)).filter((d) => d.getTime() > now);
  ends.sort((a, b) => a.getTime() - b.getTime());
  return ends[0] ?? null;
}
