-- Fase 4: monetización. Trial de 14 días, Pase de Parcial y Premium semestral como pagos únicos
-- (sin suscripciones), SPEI verificado por webhook y asesorías con Stripe Connect y cargo por servicio.

ALTER TABLE users ADD COLUMN trial_started_at timestamptz;
ALTER TABLE users ADD COLUMN trial_ends_at    timestamptz;

CREATE TABLE purchases (                                   -- Pase de Parcial y Premium semestral
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind                     text NOT NULL CHECK (kind IN ('pass', 'semester')),
  subject_id               text,                           -- obligatorio en 'pass'
  starts_at                timestamptz NOT NULL,           -- se fijan de nuevo al acreditarse el pago
  ends_at                  timestamptz NOT NULL,
  amount_cents             integer NOT NULL CHECK (amount_cents > 0),
  status                   text NOT NULL DEFAULT 'awaiting_payment'
                           CHECK (status IN ('awaiting_payment', 'active', 'refunded', 'disputed', 'expired', 'failed')),
  stripe_session_id        text UNIQUE,
  stripe_payment_intent_id text UNIQUE,
  checkout_expires_at      timestamptz,
  created_date             timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'pass' OR subject_id IS NOT NULL),
  CHECK (ends_at > starts_at)
);
CREATE INDEX purchases_active_idx ON purchases (user_id, ends_at) WHERE status = 'active';
-- A lo más una compra en pago por producto: dos clics no abren dos cobros.
CREATE UNIQUE INDEX purchases_one_open_idx ON purchases (user_id, kind, coalesce(subject_id, ''))
  WHERE status = 'awaiting_payment';

ALTER TABLE tutor_profiles ADD COLUMN stripe_account_id text UNIQUE;
ALTER TABLE tutor_profiles ADD COLUMN payouts_enabled   boolean NOT NULL DEFAULT false;

ALTER TABLE bookings ADD COLUMN scheduled_at             timestamptz;   -- inicio de la sesión (política de cancelación)
ALTER TABLE bookings ADD COLUMN service_fee_cents        integer;       -- cargo por servicio que paga el alumno
ALTER TABLE bookings ADD COLUMN tutor_payout_cents       integer;       -- tarifa del asesor, íntegra
ALTER TABLE bookings ADD COLUMN refund_cents             integer;
ALTER TABLE bookings ADD COLUMN stripe_payment_intent_id text UNIQUE;
ALTER TABLE bookings ADD COLUMN stripe_transfer_id       text UNIQUE;
ALTER TABLE bookings ADD COLUMN completed_at             timestamptz;
ALTER TABLE bookings ADD COLUMN cancelled_at             timestamptz;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN (
  'requested', 'pending', 'awaiting_payment', 'confirmed', 'declined',
  'completed', 'paid_out', 'cancelled', 'refunded', 'disputed'));

-- Premium deja de ser una suscripción: el acceso lo decide planFor() (server/entitlements.ts).
ALTER TABLE users DROP COLUMN stripe_subscription_id;
ALTER TABLE users DROP COLUMN subscription_status;
