/**
 * Stripe Connect (Fase 4): el asesor cobra con una cuenta Express. Modelo "separate charges and
 * transfers": la plataforma cobra al reservar y transfiere la tarifa al asesor cuando la sesión se
 * imparte (lo confirma el alumno o pasan 24 h sin queja). El cargo por servicio se queda.
 */
import type Stripe from 'stripe';
import { config } from './config.js';
import { getStripe, refundWentThrough } from './stripeService.js';
import {
  claimCancellation,
  claimPayout,
  duePayouts,
  latePayoutRetry,
  httpError,
  revertCancellation,
  revertPayout,
  savePayoutTransfer,
  saveTutorAccount,
  setTutorPayouts,
  tutorConnectInfo,
} from './store.js';

function stripeOrFail(): Stripe {
  const stripe = getStripe();
  if (!stripe) throw httpError(503, 'Los pagos no están configurados.');
  return stripe;
}

const payoutsReady = (account: Stripe.Account) =>
  Boolean(account.payouts_enabled) && account.capabilities?.transfers === 'active';

/** Crea (una vez) la cuenta Express del asesor y devuelve el enlace de alta de Stripe. */
export async function startOnboarding(userId: string): Promise<{ url: string }> {
  const stripe = stripeOrFail();
  const tutor = await tutorConnectInfo(userId);
  if (!tutor) throw httpError(403, 'Primero crea tu perfil de asesor.');
  let accountId = tutor.stripe_account_id;
  if (!accountId) {
    const account = await stripe.accounts.create(
      { type: 'express', country: 'MX', email: tutor.email, capabilities: { transfers: { requested: true } }, metadata: { tutor_id: tutor.id } },
      { idempotencyKey: `connect:${tutor.id}` },
    );
    accountId = await saveTutorAccount(tutor.id, account.id);
  }
  const link = await stripe.accountLinks.create({
    account: accountId,
    type: 'account_onboarding',
    refresh_url: `${config.appUrl}/asesores?connect=refresh`,
    return_url: `${config.appUrl}/asesores?connect=done`,
  });
  return { url: link.url };
}

/** Estado en vivo (el webhook account.updated puede tardar al volver del alta). */
export async function connectStatus(userId: string): Promise<{ onboarded: boolean; payouts_enabled: boolean }> {
  const tutor = await tutorConnectInfo(userId);
  if (!tutor) throw httpError(403, 'Primero crea tu perfil de asesor.');
  const stripe = getStripe();
  if (!tutor.stripe_account_id || !stripe) return { onboarded: false, payouts_enabled: tutor?.payouts_enabled ?? false };
  const ready = payoutsReady(await stripe.accounts.retrieve(tutor.stripe_account_id));
  if (ready !== tutor.payouts_enabled) await setTutorPayouts(tutor.stripe_account_id, ready);
  return { onboarded: true, payouts_enabled: ready };
}

async function chargeOf(stripe: Stripe, paymentIntentId: string): Promise<string | undefined> {
  const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
  return typeof pi.latest_charge === 'string' ? pi.latest_charge : pi.latest_charge?.id;
}

async function transfer(stripe: Stripe, input: { bookingId: string; amountCents: number; accountId: string; paymentIntentId: string }) {
  return stripe.transfers.create(
    {
      amount: input.amountCents,
      currency: 'mxn',
      destination: input.accountId,
      transfer_group: input.bookingId,
      // Ligada al cobro: Stripe la ejecuta cuando ese dinero está disponible.
      source_transaction: await chargeOf(stripe, input.paymentIntentId),
    },
    { idempotencyKey: `transfer:${input.bookingId}` },
  );
}

/** Transfiere la tarifa al asesor. `studentId`: el alumno confirma que se impartió. */
export async function payOut(bookingId: string, studentId?: string): Promise<boolean> {
  const stripe = stripeOrFail();
  const claim = await claimPayout(bookingId, studentId);
  if (!claim) return false;
  try {
    const sent = await transfer(stripe, { bookingId: claim.id, ...claim });
    await savePayoutTransfer(claim.id, sent.id);
    return true;
  } catch (error) {
    await revertPayout(claim.id); // el siguiente intento repite la misma llave de idempotencia
    throw error;
  }
}

/** Pagos cuyo plazo de 24 h ya venció. Lo corre un intervalo en index.ts. */
export async function runDuePayouts(): Promise<void> {
  if (!getStripe()) return;
  for (const id of await duePayouts()) {
    await payOut(id).catch((error: unknown) =>
      console.error(`[connect] No se pudo pagar la reserva ${id}:`, error instanceof Error ? error.message : error));
  }
}

/** Cancela con el reembolso que marca la política; si la cancelación es tardía, el asesor recibe la mitad. */
export async function cancelBooking(bookingId: string, userId: string): Promise<{ refund_cents: number } | null> {
  const stripe = stripeOrFail();
  const claim = await claimCancellation(bookingId, userId);
  if (!claim) return null;
  try {
    await stripe.refunds.create(
      { payment_intent: claim.paymentIntentId, amount: claim.refundCents, metadata: { booking_id: claim.id, reason: 'cancellation' } },
      { idempotencyKey: `cancel:${claim.id}` },
    );
  } catch (error) {
    // Solo se regresa a `confirmed` si Stripe confirma que no hubo reembolso: si no, se le podría pagar al asesor.
    if (!(await refundWentThrough(stripe, claim.paymentIntentId))) await revertCancellation(claim.id);
    else console.error(`[connect] Cancelación ${claim.id} con error pero quizá reembolsada: queda 'cancelled'; revisa Stripe.`);
    throw error;
  }
  if (claim.payoutCents > 0 && claim.accountId) {
    try {
      const sent = await transfer(stripe, { bookingId: claim.id, amountCents: claim.payoutCents, accountId: claim.accountId, paymentIntentId: claim.paymentIntentId });
      await savePayoutTransfer(claim.id, sent.id);
    } catch (error) {
      // El reembolso ya salió; esta mitad queda en "Pagos" con "Reintentar transferencia" (retryLatePayout).
      console.error(`[connect] Cancelación tardía ${claim.id} sin pago al asesor:`, error instanceof Error ? error.message : error);
    }
  }
  return { refund_cents: claim.refundCents };
}

/** Reintenta la mitad para el asesor de una cancelación tardía. Misma llave: Stripe no la duplica. */
export async function retryLatePayout(bookingId: string): Promise<boolean> {
  const stripe = stripeOrFail();
  const claim = await latePayoutRetry(bookingId);
  if (!claim) return false;
  const sent = await transfer(stripe, { bookingId: claim.id, ...claim });
  await savePayoutTransfer(claim.id, sent.id);
  return true;
}
