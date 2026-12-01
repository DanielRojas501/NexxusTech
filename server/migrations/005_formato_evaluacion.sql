-- Fase 2: Cátedra deja de ser texto libre sobre profes y pasa a "formato de evaluación":
-- solo campos factuales y cerrados, con moderación previa y reportes.
-- prof_insights (los tips de texto libre) NO se borra aquí: primero hay que exportarla de
-- producción. La API ya no la lee ni la escribe; una migración posterior la elimina.

CREATE TABLE professors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text NOT NULL CHECK (char_length(full_name) BETWEEN 3 AND 80),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date  timestamptz NOT NULL DEFAULT now()
);
-- Un mismo profe no se puede dar de alta dos veces con otras mayúsculas o espacios.
CREATE UNIQUE INDEX professors_name_idx ON professors (lower(regexp_replace(full_name, '\s+', ' ', 'g')));

CREATE TABLE eval_formats (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professor_id         uuid NOT NULL REFERENCES professors(id) ON DELETE CASCADE,
  subject_id           text NOT NULL,
  term                 text NOT NULL CHECK (term ~ '^\d{4}-(1|2)$'),        -- 2027-1 = ene-jun, 2027-2 = ago-dic
  weight_exam          smallint NOT NULL CHECK (weight_exam BETWEEN 0 AND 100),
  weight_homework      smallint NOT NULL CHECK (weight_homework BETWEEN 0 AND 100),
  weight_project       smallint NOT NULL CHECK (weight_project BETWEEN 0 AND 100),
  weight_other         smallint NOT NULL CHECK (weight_other BETWEEN 0 AND 100),
  num_parciales        smallint NOT NULL CHECK (num_parciales BETWEEN 1 AND 6),
  exam_type            text NOT NULL CHECK (exam_type IN ('abierto', 'opcion_multiple', 'mixto', 'oral', 'practico')),
  allows_formula_sheet text NOT NULL CHECK (allows_formula_sheet IN ('no', 'propio', 'del_profe')),
  allows_calculator    text NOT NULL CHECK (allows_calculator IN ('no', 'basica', 'cientifica', 'graficadora')),
  has_extraordinario   boolean,
  parcial_dates        date[] NOT NULL DEFAULT '{}',
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date         timestamptz NOT NULL DEFAULT now(),
  CHECK (weight_exam + weight_homework + weight_project + weight_other = 100),
  CHECK (cardinality(parcial_dates) <= num_parciales)
);
CREATE INDEX eval_formats_lookup_idx ON eval_formats (subject_id, professor_id, term) WHERE status = 'approved';
CREATE INDEX eval_formats_pending_idx ON eval_formats (created_date) WHERE status = 'pending';

CREATE TABLE content_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type   text NOT NULL CHECK (target_type IN ('eval_format', 'professor', 'exercise', 'tutor_profile')),
  target_id     text NOT NULL,
  reason        text NOT NULL CHECK (reason IN ('dato_falso', 'desactualizado', 'opinion_personal', 'datos_personales', 'error_contenido', 'otro')),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (target_type, target_id, created_by_id)
);
CREATE INDEX content_reports_open_idx ON content_reports (target_type, target_id) WHERE status = 'open';

CREATE TABLE user_courses (                                                -- "mi parcial"
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id   text NOT NULL,
  professor_id uuid REFERENCES professors(id) ON DELETE SET NULL,
  term         text NOT NULL CHECK (term ~ '^\d{4}-(1|2)$'),
  PRIMARY KEY (user_id, subject_id, term)
);
