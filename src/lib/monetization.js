// @ts-check
import { api } from '@/api/apiClient';
import { localDay } from '@/lib/streakRules';

export const COMMISSION_RATE = 0.15;

/** "Hoy" en Saltillo (no en UTC): a las 19:00 locales el UTC ya es mañana. */
export const todayKey = () => localDay();

export const commissionOf = (total) => Math.round(total * COMMISSION_RATE * 100) / 100;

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