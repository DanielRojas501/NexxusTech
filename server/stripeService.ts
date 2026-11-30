import Stripe from 'stripe';
import { config } from './config.js';
import {
  activatePurchase,
  claimStripeEvent,
  confirmBookingPayment,
  failPurchaseCheckout,
  findUserById,
  releaseBookingCheckout,
  releaseStripeEvent,
  revokeByPaymentIntent,
  setTutorPayouts,
  trackEvent,
} from './store.js';

let client: Stripe | null = null;
export function getStripe(): Stripe | null {
  if (!config.stripe.secretKey) return null;
  client ??= new Stripe(config.stripe.secretKey);
  return client;
}

/** Solo pruebas: sustituye el cliente de Stripe por uno falso (sin red). */
export function setStripeClient(next: Stripe | null): void {
  client = next;
}

/**
 * Un cobro que no puede cumplirse (reserva borrada o ya pagada con otra sesión, monto distinto,
 * usuario inexistente) se reembolsa completo en automático (A-2). La llave de idempotencia
 * evita reembolsar dos veces si llegan el webhook y /verifyStripeSession a la vez.
 */
async function refundUnfulfillable(session: Stripe.Checkout.Session, reason: string): Promise<void> {
  const paymentIntent = idOf(session.payment_intent as string | Stripe.PaymentIntent | null);
  const stripe = getStripe();
  if (!paymentIntent || !stripe) {
    console.error(`[stripe] Cobro sin cumplir en la sesión ${session.id} (${reason}) y sin payment_intent: reembolsar a mano.`);
    return;
  }
  await stripe.refunds.create(
    { payment_intent: paymentIntent, metadata: { reason, session_id: session.id } },
    { idempotencyKey: `refund:${session.id}` },
  );
  console.error(`[stripe] Reembolso automático de la sesión ${session.id} (${reason}).`);
}

const idOf = (value: string | { id: string } | null | undefined): string | undefined =>
  typeof value === 'string' ? value : value?.id;

export type FulfillmentResult =
  | { ok: true; kind: 'pass' | 'semester' | 'booking' }
  | { ok: false; reason: string };

/**
 * Concede lo comprado en una Checkout Session. Se usa tanto desde el webhook
 * (fuente de verdad) como desde /verifyStripeSession (confirmación inmediata al
 * volver del pago); ambas rutas aplican exactamente las mismas comprobaciones
 * y son idempotentes.
 */
export async function fulfillCheckoutSession(session: Stripe.Checkout.Session): Promise<FulfillmentResult> {
  if (session.payment_status !== 'paid') return { ok: false, reason: `payment_status=${session.payment_status}` };
  const metadata = session.metadata ?? {};
  const userId = metadata.user_id;
  if (!userId || !(await findUserById(userId))) {
    await refundUnfulfillable(session, 'unknown_user');
    return { ok: false, reason: 'unknown_user' };
  }

  const paymentIntentId = idOf(session.payment_intent as string | Stripe.PaymentIntent | null) ?? null;

  if ((metadata.kind === 'pass' || metadata.kind === 'semester') && metadata.purchase_id) {
    if (session.mode !== 'payment' || session.currency !== 'mxn' || typeof session.amount_total !== 'number') {
      return { ok: false, reason: 'invalid_purchase_session' };
    }
    const result = await activatePurchase(metadata.purchase_id, userId, session.id, session.amount_total, paymentIntentId);
    if (result === 'activated') {
      await trackEvent('paid', { userId }, { kind: metadata.kind, subject_id: metadata.subject_id ?? null, amount_cents: session.amount_total });
    }
    if (result === 'activated' || result === 'already_active') return { ok: true, kind: metadata.kind };
    await refundUnfulfillable(session, `${result}:${metadata.purchase_id}`);
    return { ok: false, reason: result };
  }

  if (metadata.kind === 'booking' && metadata.booking_id) {
    if (session.mode !== 'payment' || session.currency !== 'mxn' || typeof session.amount_total !== 'number') {
      return { ok: false, reason: 'invalid_booking_session' };
    }
    const result = await confirmBookingPayment(metadata.booking_id, userId, session.id, session.amount_total, paymentIntentId);
    if (result === 'confirmed') await trackEvent('paid', { userId }, { kind: 'booking', amount_cents: session.amount_total });
    if (result === 'confirmed' || result === 'already_confirmed') return { ok: true, kind: 'booking' };
    await refundUnfulfillable(session, `${result}:${metadata.booking_id}`);
    return { ok: false, reason: result };
  }
  return { ok: false, reason: 'unknown_kind' };
}

/**
 * Tras un error al reembolsar, ¿salió el reembolso de todos modos (timeout, red)? Solo un "no" de Stripe
 * permite regresar el estado; si ni siquiera se puede preguntar, se asume que sí (falla cerrada:
 * mejor revisar a mano que pagarle al asesor un cobro ya reembolsado).
 */
export async function refundWentThrough(stripe: Stripe, paymentIntentId: string): Promise<boolean> {
  try {
    return (await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 1 })).data.length > 0;
  } catch {
    return true;
  }
}

const piOf = (object: { payment_intent?: string | Stripe.PaymentIntent | null }) => idOf(object.payment_intent ?? null);

/** Procesa un evento ya verificado (firma válida). Idempotente por event.id. */
export async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  if (!(await claimStripeEvent(event.id))) return;
  try {
    await applyEvent(event);
  } catch (error) {
    await releaseStripeEvent(event.id); // que el reintento de Stripe lo procese
    throw error;
  }
}

async function applyEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    // Con SPEI, `completed` llega con payment_status = 'unpaid' (no se acredita); el acceso se da
    // con `async_payment_succeeded`, cuando el dinero ya llegó.
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const result = await fulfillCheckoutSession(event.data.object);
      if (!result.ok) console.info(`[stripe] ${event.type} sin cumplimiento: ${result.reason}`);
      break;
    }
    // La sesión venció sin pago o la transferencia falló: se libera la reserva o la compra.
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed':
      await releaseBookingCheckout(event.data.object.id);
      await failPurchaseCheckout(event.data.object.id);
      break;
    case 'charge.refunded': {
      const charge = event.data.object;
      const pi = piOf(charge);
      // Solo un reembolso total revoca; los parciales son los de la política de cancelación.
      if (pi && charge.refunded) await revokeByPaymentIntent(pi, 'refunded');
      break;
    }
    case 'charge.dispute.created': {
      const pi = piOf(event.data.object);
      if (pi) await revokeByPaymentIntent(pi, 'disputed');
      break;
    }
    case 'account.updated': {
      const account = event.data.object;
      await setTutorPayouts(account.id, Boolean(account.payouts_enabled) && account.capabilities?.transfers === 'active');
      break;
    }
    default:
      break; // otros eventos se aceptan y se ignoran
  }
}

/** Precios vigentes en Stripe (fuente única, B-13); se guardan 5 min en memoria. */
let pricingCache: { at: number; value: { pass: number | null; semester: number | null } } | null = null;
export async function stripePrices(): Promise<{ pass: number | null; semester: number | null }> {
  const stripe = getStripe();
  if (!stripe) return { pass: null, semester: null };
  if (pricingCache && Date.now() - pricingCache.at < 5 * 60_000) return pricingCache.value;
  const amount = async (id?: string) => {
    if (!id) return null;
    const price = await stripe.prices.retrieve(id);
    return price.active && price.currency === 'mxn' && price.type === 'one_time' ? price.unit_amount : null;
  };
  const [pass, semester] = await Promise.all([amount(config.stripe.pricePass), amount(config.stripe.priceSemester)]);
  pricingCache = { at: Date.now(), value: { pass, semester } };
  return pricingCache.value;
}
/** Solo pruebas. */
export const clearPricingCache = () => {
  pricingCache = null;
};
