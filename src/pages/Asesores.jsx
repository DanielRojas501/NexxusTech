import { useEffect, useState } from 'react';
import { GraduationCap, Inbox, Loader2 } from 'lucide-react';
import Pills from '@/components/sims/Pills';
import TutorCard from '@/components/asesores/TutorCard';
import ApplyTutorDialog from '@/components/asesores/ApplyTutorDialog';
import BookingDialog from '@/components/monetization/BookingDialog';
import { api, getPublicConfig } from '@/api/apiClient';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import MyTutorPanel from '@/components/asesores/MyTutorPanel';
import { SUBJECTS } from '@/data/subjects';

/** Materias que puede ofrecer un asesor: las de lanzamiento (mismos ids que reservas y "Me atoré"). */
export const SUBJECT_OPTIONS = SUBJECTS.map((s) => ({ id: s.id, label: s.name }));

const STATUS_LABEL = {
  requested: 'Solicitud enviada',
  declined: 'Rechazada',
  awaiting_payment: 'Pago en curso',
  pending: 'Por pagar',
  confirmed: 'Confirmada',
  completed: 'Impartida',
  paid_out: 'Completada',
  cancelled: 'Cancelada',
  refunded: 'Reembolsada',
  disputed: 'En aclaración',
  reported: 'Reportada: la revisamos',
};

// Desde "Me atoré" se llega con ?subject=<materia>&professor=<profe>&conversation=<pista>.
const params = () => new URLSearchParams(window.location.search);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidParam = (name) => (UUID.test(params().get(name) || '') ? params().get(name) : undefined);

export default function Asesores() {
  const { user } = useAuth();
  const [subject, setSubject] = useState(() => (SUBJECTS.some((s) => s.id === params().get('subject')) ? params().get('subject') : 'todas'));
  // El profe y la pista solo valen para la materia con la que se llegó; al cambiar de materia se olvidan.
  const [origin] = useState(() => ({ subject: params().get('subject'), professor: uuidParam('professor'), conversation: uuidParam('conversation') }));
  const fromLoop = subject === origin.subject;
  const professorId = fromLoop ? origin.professor : undefined;
  const conversationId = fromLoop ? origin.conversation : undefined;
  const [payments, setPayments] = useState(null);
  const { checkUserAuth } = useAuth();
  useEffect(() => {
    getPublicConfig().then((c) => setPayments(!!c.booking_payments_enabled)).catch(() => setPayments(false));
  }, []);
  const [tutors, setTutors] = useState([]);
  const [loadingTutors, setLoadingTutors] = useState(true);
  const [bookings, setBookings] = useState([]);
  const [bookingTutor, setBookingTutor] = useState(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [actionError, setActionError] = useState('');

  /** Cancelar (reembolso según la política) o confirmar que se impartió (libera el pago al asesor). */
  const act = async (booking, action) => {
    setActionError('');
    if (action === 'cancel' && !window.confirm('¿Cancelar la asesoría? El reembolso sigue la política de cancelación.')) return;
    if (action === 'no-show' && !window.confirm('¿El asesor no se presentó? Congelamos su pago y revisamos tu caso.')) return;
    try {
      if (action === 'cancel') await api.billing.cancelBooking(booking.id);
      else if (action === 'no-show') await api.billing.reportNoShow(booking.id);
      else await api.billing.confirmBooking(booking.id);
      const status = { cancel: 'cancelled', 'no-show': 'reported', confirm: 'paid_out' }[action];
      setBookings((list) => list.map((b) => (b.id === booking.id ? { ...b, status } : b)));
    } catch (e) {
      setActionError(e.message || 'No se pudo completar la acción.');
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingTutors(true);
    // Con una materia de lanzamiento: quienes la llevaron, primero con tu profe. Si no, el directorio completo.
    const launch = SUBJECTS.some((s) => s.id === subject);
    (launch
      ? api.tutors.forSubject(subject, professorId)
      : api.entities.TutorProfile.filter(subject === 'todas' ? {} : { subjects_offered: subject }, { sort: '-total_sessions', limit: 50 }))
      .then((page) => {
        if (!cancelled) setTutors(page || []);
      })
      .catch(() => {
        if (!cancelled) setTutors([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingTutors(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subject, professorId]);

  useEffect(() => {
    let cancelled = false;
    api.entities.Booking
      .filter({}, { sort: '-created_date', limit: 50 })
      .then((page) => {
        if (!cancelled) {
          setBookings(page || []);
        }
      })
      .catch(() => {
        if (!cancelled) setBookings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  return (
    <div className="space-y-10">
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-xs uppercase tracking-widest text-dorado-300">Red de asesores</span>
            <h1 className="text-3xl sm:text-4xl font-bold mt-2">Asesorías de ingeniería</h1>
            <p className="text-muted-foreground mt-2 max-w-2xl">
              Encuentra a alguien que ya pasó la materia, de preferencia con tu profe.{' '}
              {payments
                ? 'Pagas en línea con Stripe: el asesor recibe su tarifa completa y tú pagas un cargo por servicio del 15 %.'
                : 'Por ahora envías una solicitud y se ponen de acuerdo por correo; el pago en línea llega pronto.'}
            </p>
          </div>
          {user && !user.is_guest ? (
            user.is_tutor ? (
              <Badge className="bg-verde-500/15 text-verde-400 border-verde-500/40">Perfil de asesor activo</Badge>
            ) : (
              <Button variant="outline" onClick={() => setApplyOpen(true)}>
                <GraduationCap className="w-4 h-4 mr-1.5" /> Quiero ser asesor
              </Button>
            )
          ) : (
            <Button variant="outline" onClick={() => setApplyOpen(true)}>
              <GraduationCap className="w-4 h-4 mr-1.5" /> Quiero ser asesor
            </Button>
          )}
        </div>

        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <Pills
            options={[{ id: 'todas', label: 'Todas' }, ...SUBJECTS.map((s) => ({ id: s.id, label: s.name }))]}
            value={subject}
            onChange={setSubject}
          />
        </div>

        {loadingTutors ? (
          <div className="panel py-16 text-center text-muted-foreground"><Loader2 className="w-6 h-6 mx-auto animate-spin" /></div>
        ) : tutors.length ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {tutors.map((t) => (
              <TutorCard key={t.id} tutor={t} onBook={setBookingTutor} />
            ))}
          </div>
        ) : (
          <div className="panel py-16 text-center">
            <Inbox className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">Aún no hay asesores que hayan registrado esta materia.</p>
          </div>
        )}
      </section>

      {user?.is_tutor && <MyTutorPanel />}

      {bookings.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-2xl font-bold">Mis asesorías</h2>
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <div className="space-y-2">
            {bookings.map((b) => (
              <div key={b.id} className="panel p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-semibold">{b.tutor_name} · {SUBJECTS.find((s) => s.id === b.subject)?.name || b.subject}</div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {b.scheduled_at
                      ? new Date(b.scheduled_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Monterrey' })
                      : b.date} · {b.hours} h · ${Number(b.total_amount).toFixed(2)} MXN
                    {b.status === 'completed' && ' · El asesor la marcó como impartida; si no fue así, avísanos antes de 24 h.'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                {b.status === 'confirmed' && b.stripe_payment_intent_id && Date.parse(b.scheduled_at) > Date.now() && (
                  <Button size="sm" variant="ghost" onClick={() => act(b, 'cancel')}>Cancelar</Button>
                )}
                {b.status === 'completed' && (
                  <Button size="sm" onClick={() => act(b, 'confirm')}>Sí, se impartió</Button>
                )}
                {/* Plazo de 24 h; el servidor decide si todavía aplica. */}
                {['confirmed', 'completed'].includes(b.status) && b.stripe_payment_intent_id && Date.parse(b.scheduled_at) <= Date.now() && (
                  <Button size="sm" variant="ghost" onClick={() => act(b, 'no-show')}>No se presentó</Button>
                )}
                <Badge
                  variant="outline"
                  className={
                    b.status === 'confirmed'
                      ? 'border-verde-500/50 text-verde-400'
                      : b.status === 'completed'
                        ? 'border-border text-muted-foreground'
                        : 'border-dorado-500/50 text-dorado-300'
                  }
                >
                  {STATUS_LABEL[b.status] || b.status}
                </Badge>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <BookingDialog
        tutor={bookingTutor}
        open={!!bookingTutor}
        onClose={() => setBookingTutor(null)}
        subjectId={SUBJECTS.some((s) => s.id === subject) ? subject : undefined}
        conversationId={conversationId}
        onRequested={(booking) => setBookings((list) => [booking, ...list])}
      />
      <ApplyTutorDialog open={applyOpen} onClose={() => setApplyOpen(false)} onCreated={() => { setSubject('todas'); checkUserAuth(); }} />
    </div>
  );
}