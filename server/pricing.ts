/**
 * Fuente única de verdad del precio de las asesorías. El cliente NUNCA fija montos.
 * El asesor recibe su tarifa completa y el alumno paga encima un cargo por servicio (decisión 5, Fase 4).
 */
export const SERVICE_FEE_RATE = 0.15;
export const ALLOWED_BOOKING_HOURS = [1, 1.5, 2] as const;
export const MIN_HOURLY_RATE_MXN = 50;
export const MAX_HOURLY_RATE_MXN = 5000;

export interface BookingPrice {
  totalCents: number;
  tutorPayoutCents: number;
  serviceFeeCents: number;
  totalAmount: number;
  platformCommission: number;
}

/** Aritmética en centavos enteros para evitar errores de coma flotante. */
export function priceBooking(hourlyRateMxn: number, hours: number): BookingPrice {
  const tutorPayoutCents = Math.round(hourlyRateMxn * hours * 100);
  const serviceFeeCents = Math.round(tutorPayoutCents * SERVICE_FEE_RATE);
  const totalCents = tutorPayoutCents + serviceFeeCents;
  return {
    totalCents,
    tutorPayoutCents,
    serviceFeeCents,
    totalAmount: totalCents / 100,
    platformCommission: serviceFeeCents / 100,
  };
}

/** Política de cancelación (decisión 8): reembolso completo con ≥ 12 h de anticipación; si no, 50 %. */
export const FULL_REFUND_NOTICE_MS = 12 * 60 * 60 * 1000;
export const LATE_CANCEL_REFUND_RATE = 0.5;
/** Sin queja del alumno, el pago al asesor sale 24 h después de que marca la sesión como impartida. */
export const PAYOUT_HOLD_MS = 24 * 60 * 60 * 1000;

/** Reglas de progresión (XP) controladas por el servidor. */
export const LEVEL_STEP = 100;
export const DAILY_XP_CAP = 600;
export const levelFromXp = (xp: number) => Math.floor(xp / LEVEL_STEP) + 1;

/** Recompensas de XP por tipo de acción (el cliente solo declara el tipo, nunca la cantidad). */
export const XP_REWARDS = { exercise: 15, diagnostic: 50, examPerCorrectAnswer: 10, daily: 25 } as const;

/** Las cuotas diarias por plan viven en server/entitlements.ts (quotaFor); el conteo, en la DB. */
/**
 * Cada pregunta de texto reserva su PEOR caso y luego se liquida con el costo real (`usage`), igual que
 * las fotos. Peor caso = ≈ 4,000 tokens de entrada (reglas + 6 mensajes de historial + ejercicio) y 300
 * de salida (TEXT_MAX_TOKENS de server/ai.ts) a la tarifa más alta (Opus 5.5), a $18 MXN por dólar ≈
 * $0.40 MXN. Con Haiku 5.5 lo real es ≈ 1 centavo.
 */
export const AI_CALL_COST_CENTS = 40;

/**
 * Cada foto reserva del tope diario el PEOR caso y luego se ajusta al costo real (`usage`): así varias
 * fotos simultáneas no rebasan el presupuesto. Peor caso = 2 llamadas (pista + reintento) × (≈ 3,000
 * tokens de entrada + 4,000 de salida, el max_tokens de server/ai.ts) a la tarifa más alta (Opus 5.5,
 * por si responde el modelo de respaldo), a $18 MXN por dólar ≈ $3.31 MXN. Lo típico son ≈ $0.27.
 */
export const AI_PHOTO_COST_CENTS = 340;
