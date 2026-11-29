/** Fuente única de verdad del precio de las asesorías. El cliente NUNCA fija montos. */
export const COMMISSION_RATE = 0.15;
export const ALLOWED_BOOKING_HOURS = [1, 1.5, 2] as const;
export const MIN_HOURLY_RATE_MXN = 50;
export const MAX_HOURLY_RATE_MXN = 5000;

export interface BookingPrice {
  totalCents: number;
  commissionCents: number;
  totalAmount: number;
  platformCommission: number;
}

/** Aritmética en centavos enteros para evitar errores de coma flotante. */
export function priceBooking(hourlyRateMxn: number, hours: number): BookingPrice {
  const totalCents = Math.round(hourlyRateMxn * hours * 100);
  const commissionCents = Math.round(totalCents * COMMISSION_RATE);
  return {
    totalCents,
    commissionCents,
    totalAmount: totalCents / 100,
    platformCommission: commissionCents / 100,
  };
}

/** Reglas de progresión (XP) controladas por el servidor. */
export const LEVEL_STEP = 100;
export const DAILY_XP_CAP = 600;
export const levelFromXp = (xp: number) => Math.floor(xp / LEVEL_STEP) + 1;

/** Recompensas de XP por tipo de acción (el cliente solo declara el tipo, nunca la cantidad). */
export const XP_REWARDS = { exercise: 15, diagnostic: 50, examPerCorrectAnswer: 10, daily: 25 } as const;

/** Profe Bot: preguntas por día (hora de Saltillo). La cuota vive en la DB (users.ai_calls_today). */
export const FREE_DAILY_AI_CALLS = 20;
export const PREMIUM_DAILY_AI_CALLS = 200;
// ponytail: costo fijo estimado por llamada de texto (gpt-4o-mini ≈ 0.3 centavos); la Fase 3 lo cambia
// por el costo real calculado con `usage` de cada respuesta, cuando entren las fotos.
export const AI_CALL_COST_CENTS = 1;

/** "Me atoré": fotos por día. Cada foto reserva un costo estimado y luego se ajusta al real (`usage`). */
export const FREE_DAILY_AI_PHOTOS = 3;
export const PREMIUM_DAILY_AI_PHOTOS = 20;
export const AI_PHOTO_COST_CENTS = 30; // ≈ $0.30 MXN con Sonnet 5.5 (docs/plan.md, unit economics)
