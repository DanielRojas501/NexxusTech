-- Fase 6: "el asesor no se presentó" congela el pago (estado 'reported') y eventos de violaciones de CSP.

ALTER TABLE bookings ADD COLUMN no_show_reported_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN (
  'requested', 'pending', 'awaiting_payment', 'confirmed', 'declined',
  'completed', 'reported', 'paid_out', 'cancelled', 'refunded', 'disputed'));

ALTER TABLE events DROP CONSTRAINT events_name_check;
ALTER TABLE events ADD CONSTRAINT events_name_check CHECK (name IN ('landing_view', 'signup', 'photo_uploaded',
  'hint_received', 'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey', 'csp_violation'));
