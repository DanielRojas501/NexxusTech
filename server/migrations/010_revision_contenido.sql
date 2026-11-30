-- Fase 7: "revisado por" en ejercicios y simuladores, y cuándo responde un asesor.

CREATE TABLE content_reviews (
  content_id   text PRIMARY KEY,                       -- 'fisica-dinamica:m0:e1' o 'sim:rotation'
  subject_id   text NOT NULL,
  content_hash text NOT NULL,                          -- sha-256 del contenido revisado (src/lib/contentIds.ts)
  tutor_id     uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE RESTRICT,
  reviewed_by  uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,  -- el admin que lo registró
  reviewed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_reviews_subject_idx ON content_reviews (subject_id);

-- Primera respuesta del asesor: rechazar, cancelar o marcar impartida.
ALTER TABLE bookings ADD COLUMN responded_at timestamptz;
