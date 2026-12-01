-- Fase 5: panel de admin (auditoría de cada acción) y embudo propio (sin SDK ni cookies de terceros).

CREATE TABLE admin_actions (
  id          bigserial PRIMARY KEY,
  admin_id    uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action      text NOT NULL,
  target_type text NOT NULL,
  target_id   text NOT NULL,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_actions_time_idx ON admin_actions (created_at DESC);

CREATE TABLE events (
  id         bigserial PRIMARY KEY,
  name       text NOT NULL CHECK (name IN ('landing_view', 'signup', 'photo_uploaded', 'hint_received',
                                           'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey')),
  anon_id    text,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  props      jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_name_time_idx ON events (name, created_at);
CREATE INDEX events_user_idx ON events (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX events_anon_idx ON events (anon_id) WHERE anon_id IS NOT NULL AND user_id IS NULL;

CREATE VIEW funnel_weekly AS
SELECT date_trunc('week', created_at) AS week,
       count(DISTINCT coalesce(user_id::text, anon_id)) FILTER (WHERE name = 'landing_view')  AS visitas,
       count(DISTINCT user_id) FILTER (WHERE name = 'signup')                                  AS registros,
       count(DISTINCT user_id) FILTER (WHERE name = 'hint_helpful')                            AS primera_duda_resuelta,
       count(DISTINCT user_id) FILTER (WHERE name = 'paid')                                    AS pagos
FROM events GROUP BY 1;

CREATE TABLE parcial_surveys (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id text NOT NULL,
  term       text NOT NULL,
  passed     boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject_id, term)
);

-- Desactivar a un asesor sin borrarlo (su historial de cobros se conserva; la FK de bookings es RESTRICT).
ALTER TABLE tutor_profiles ADD COLUMN active boolean NOT NULL DEFAULT true;
