// @ts-check
import { api } from '@/api/apiClient';
import { localDay } from '@/lib/streakRules';

/** "Hoy" en Saltillo (no en UTC): a las 19:00 locales el UTC ya es mañana. */
export const todayKey = () => localDay();

/** Centavos de MXN → "$69" o "$172.50". */
export const mxn = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Lo que paga el alumno por una asesoría: la tarifa íntegra del asesor + el cargo por servicio (igual que el servidor). */
export function bookingPrice(hourlyRate, hours, feeRate = 0.15) {
  const tutorCents = Math.round((hourlyRate || 0) * hours * 100);
  const feeCents = Math.round(tutorCents * feeRate);
  return { tutorCents, feeCents, totalCents: tutorCents + feeCents };
}

/**
 * Abre Stripe Checkout. Debe llamarse directo desde un onClick:
 * si la app está embebida (iframe del preview) abre una pestaña
 * sincrónicamente antes de crear la sesión; si no, navega la actual.
 */
export async function openStripeCheckout(payload) {
  const isFramed = window.self !== window.top;
  const checkoutTab = isFramed ? window.open('', '_blank') : null;
  if (isFramed && !checkoutTab) {
    throw new Error('Permite las ventanas emergentes para continuar con el pago.');
  }
  if (checkoutTab) checkoutTab.opener = null;
  try {
    const res = await api.functions.invoke('createCheckoutSession', payload);
    const url = res?.url;
    if (!url) throw new Error('No se pudo iniciar la pasarela de pago.');
    if (checkoutTab) checkoutTab.location.replace(url);
    else window.location.assign(url);
  } catch (error) {
    checkoutTab?.close();
    throw error;
  }
}