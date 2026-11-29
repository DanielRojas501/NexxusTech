-- Fase 1: aceptación del aviso de privacidad y los términos al registrarse, y fin del límite
-- diario de simuladores 3D (la visión dice "Gratis: simuladores").
ALTER TABLE users ADD COLUMN terms_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN terms_version text;
ALTER TABLE users DROP COLUMN daily_3d_credits, DROP COLUMN daily_reset_date;
