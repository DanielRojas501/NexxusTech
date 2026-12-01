-- M-6: contadores de rate limit compartidos entre instancias (antes vivían en memoria).
CREATE TABLE rate_limit_hits (
  key      text PRIMARY KEY,                             -- "<limitador>|<ip o usuario>"
  hits     integer NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE INDEX rate_limit_hits_reset_idx ON rate_limit_hits (reset_at);
