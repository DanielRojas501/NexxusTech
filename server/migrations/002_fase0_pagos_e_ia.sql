-- Fase 0 de docs/plan.md: checkout ligado a la reserva (A-2), asesor no borrable con reservas (M-8),
-- correo verificado, cuota de IA y conversación en el servidor (A-3, A-4).
-- ---------------------------------------------------------------------------
-- Fase 0 (A-2, M-8): el pago queda ligado a una sola sesión de Checkout y un asesor
-- con reservas no se puede borrar.
-- ---------------------------------------------------------------------------
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checkout_expires_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('pending', 'awaiting_payment', 'confirmed'));
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_tutor_id_fkey;
ALTER TABLE bookings ADD CONSTRAINT bookings_tutor_id_fkey
  FOREIGN KEY (tutor_id) REFERENCES tutor_profiles(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS bookings_tutor_idx ON bookings (tutor_id);

-- ---------------------------------------------------------------------------
-- Fase 0 (A-3, A-4): correo verificado, cuota diaria de IA y conversación guardada en el servidor.
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_today integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_date date;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash text PRIMARY KEY,                           -- sha256, igual que los de restablecimiento
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_daily (              -- tope global de gasto por día (hora de Saltillo)
  day        date PRIMARY KEY,
  calls      integer NOT NULL DEFAULT 0,
  cost_cents integer NOT NULL DEFAULT 0                  -- centavos de MXN estimados
);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context    text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversations_user_idx ON ai_conversations (user_id);

CREATE TABLE IF NOT EXISTS ai_messages (
  id              bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_messages_conv_idx ON ai_messages (conversation_id, id);
