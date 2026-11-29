-- Fase 3: loop "Me atoré". Foto del ejercicio → pista del paso donde falló → asesor que llevó
-- esa materia con ese profe. La imagen NUNCA se guarda: solo la transcripción en texto.

ALTER TABLE ai_conversations ADD COLUMN subject_id   text;
ALTER TABLE ai_conversations ADD COLUMN professor_id uuid REFERENCES professors(id) ON DELETE SET NULL;
ALTER TABLE ai_conversations ADD COLUMN kind         text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'photo'));
ALTER TABLE ai_conversations ADD COLUMN helpful      boolean;                 -- 👍 / 👎 de la pista
ALTER TABLE ai_conversations ADD COLUMN escalated_at timestamptz;             -- pidió asesor desde esta pista

-- Cuota diaria de fotos, aparte de la de preguntas de texto.
ALTER TABLE users ADD COLUMN ai_photos_today integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN ai_photos_date  date;

-- Qué materias llevó cada asesor, con qué profe y en qué semestre.
CREATE TABLE tutor_courses (
  tutor_id     uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  subject_id   text NOT NULL,
  professor_id uuid REFERENCES professors(id) ON DELETE SET NULL,
  term_taken   text CHECK (term_taken ~ '^\d{4}-(1|2)$'),
  grade        smallint CHECK (grade BETWEEN 70 AND 100),
  verified     boolean NOT NULL DEFAULT false,                              -- kárdex revisado (Fase 5)
  PRIMARY KEY (tutor_id, subject_id)
);
CREATE INDEX tutor_courses_match_idx ON tutor_courses (subject_id, professor_id);

-- Solicitud de asesoría sin pago (mientras BOOKING_PAYMENTS_ENABLED está apagado).
ALTER TABLE bookings ADD COLUMN conversation_id uuid REFERENCES ai_conversations(id) ON DELETE SET NULL;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('requested', 'pending', 'awaiting_payment', 'confirmed', 'declined'));
-- bookings(tutor_id) ya tiene índice desde 002.
