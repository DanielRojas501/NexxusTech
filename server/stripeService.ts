import Stripe from 'stripe';
import { config } from './config.js';
import {
  applySubscriptionState,
  confirmBookingPayment,
  findUserByStripeCustomer,
  findUserById,
  hasProcessedStripeEvent,
  markStripeEventProcessed,
  releaseBookingCheckout,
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

/**
 * Estados de Stripe que conservan Premium. `past_due` mantiene el acceso mientras
 * Stripe reintenta el cobro (decisión de producto: quítalo para cortar de inmediato).
 */
const ENTITLED_STATUSES = new Set<string>(['active', 'trialing', 'past_due']);
export const isEntitled = (status: string) => ENTITLED_STATUSES.has(status);

const idOf = (value: string | { id: string } | null | undefined): string | undefined =>
  typeof value === 'string' ? value : value?.id;

export type FulfillmentResult =
  | { ok: true; kind: 'premium' | 'booking' }
  | { ok: false; reason: string };

/**
 * Concede lo comprado en una Checkout Session. Se usa tanto desde el webhook
 * (fuente de verdad) como desde /verifyStripeSession (confirmación inmediata al
 * volver del pago); ambas rutas aplican exactamente las mismas comprobaciones
 * y son idempotentes.
 */
export async function fulfillCheckoutSession(
  session: Stripe.Checkout.Session,
  eventAt: number,
): Promise<FulfillmentResult> {
  if (session.payment_status !== 'paid') return { ok: false, reason: `payment_status=${session.payment_status}` };
  const metadata = session.metadata ?? {};
  const userId = metadata.user_id;
  if (!userId || !(await findUserById(userId))) {
    if (metadata.kind === 'booking') await refundUnfulfillable(session, 'unknown_user');
    return { ok: false, reason: 'unknown_user' };
  }

  if (metadata.kind === 'premium') {
    const stripe = getStripe();
    if (session.mode !== 'subscription' || !stripe) return { ok: false, reason: 'invalid_premium_session' };
    const subscriptionId = idOf(session.subscription as string | Stripe.Subscription | null);
    if (!subscriptionId) return { ok: false, reason: 'missing_subscription' };
    // Estado en vivo: si ya la cancelaron, volver a la URL de éxito NO debe reactivar Premium.
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    await applySubscriptionState(userId, {
      entitled: isEntitled(subscription.status),
      customerId: idOf(subscription.customer as string | Stripe.Customer | null),
      subscriptionId: subscription.id,
      eventAt,
    });
    return isEntitled(subscription.status)
      ? { ok: true, kind: 'premium' }
      : { ok: false, reason: `subscription_${subscription.status}` };
  }

  if (metadata.kind === 'booking' && metadata.booking_id) {
    if (session.mode !== 'payment' || session.currency !== 'mxn' || typeof session.amount_total !== 'number') {
      return { ok: false, reason: 'invalid_booking_session' };
    }
    const result = await confirmBookingPayment(metadata.booking_id, userId, session.id, session.amount_total);
    if (result === 'confirmed' || result === 'already_confirmed') return { ok: true, kind: 'booking' };
    await refundUnfulfillable(session, `${result}:${metadata.booking_id}`);
    return { ok: false, reason: result };
  }
  return { ok: false, reason: 'unknown_kind' };
}

async function applySubscriptionEvent(subscription: Stripe.Subscription, eventAt: number): Promise<void> {
  const customerId = idOf(subscription.customer as string | Stripe.Customer | null);
  const userId = subscription.metadata?.user_id ?? (customerId ? (await findUserByStripeCustomer(customerId))?.id : undefined);
  if (!userId) {
    console.warn(`[stripe] Suscripción ${subscription.id} sin usuario asociado.`);
    return;
  }
  await applySubscriptionState(userId, {
    entitled: isEntitled(subscription.status),
    customerId,
    subscriptionId: subscription.id,
    eventAt,
  });
}

/** Procesa un evento ya verificado (firma válida). Idempotente por event.id. */
export async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  if (await hasProcessedStripeEvent(event.id)) return;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const result = await fulfillCheckoutSession(event.data.object as Stripe.Checkout.Session, event.created);
      if (!result.ok) console.info(`[stripe] ${event.type} sin cumplimiento: ${result.reason}`);
      break;
    }
    // La sesión venció sin pago o el pago asíncrono (OXXO, transferencia) falló: la reserva se libera.
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed':
      await releaseBookingCheckout((event.data.object as Stripe.Checkout.Session).id);
      break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await applySubscriptionEvent(event.data.object as Stripe.Subscription, event.created);
      break;
    default:
      break; // otros eventos se aceptan y se ignoran
  }
  await markStripeEventProcessed(event.id);
}
