import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import Pills from '@/components/sims/Pills';
import { api, getPublicConfig } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { useAuth } from '@/lib/AuthContext';
import { bookingPrice, mxn, openStripeCheckout, todayKey } from '@/lib/monetization';
import { Link } from 'react-router-dom';

const HOURS = [
  { id: '1', label: '1 hora' },
  { id: '1.5', label: '1.5 horas' },
  { id: '2', label: '2 horas' },
];

/**
 * Reserva de asesoría. Con el cobro en la plataforma apagado (Fase 3) se envía como solicitud: el
 * asesor la recibe por correo junto con el correo del alumno y se ponen de acuerdo.
 */
export default function BookingDialog({ tutor, open, onClose, subjectId, conversationId, onRequested }) {
  const { user } = useAuth();
  const [payments, setPayments] = useState(null);
  const [sent, setSent] = useState(null); // null | { notified }
  useEffect(() => {
    if (open) getPublicConfig().then((c) => setPayments(!!c.booking_payments_enabled)).catch(() => setPayments(false));
    setSent(null);
  }, [open]);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [hours, setHours] = useState('1');
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const launchSubject = SUBJECTS.find((s) => s.id === subjectId);
  const subjects = launchSubject
    ? [{ id: launchSubject.id, label: launchSubject.name }]
    : (tutor?.subjects_offered || []).map((s) => ({ id: s, label: s }));
  // Vista previa: el monto real lo calcula el servidor con la misma regla.
  const price = useMemo(() => bookingPrice(tutor?.hourly_rate, Number(hours) || 1), [tutor, hours]);
  const cannotPay = payments && !tutor?.payouts_enabled;

  const confirm = async () => {
    if (!date || (payments && !time)) {
      setError(payments ? 'Elige la fecha y la hora de la sesión.' : 'Elige la fecha de la sesión.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const booking = await api.entities.Booking.create({
        tutor_id: tutor.id,
        subject: subject || subjects[0]?.id || '',
        date,
        ...(payments && { time }),
        hours: Number(hours),
        ...(conversationId && { conversation_id: conversationId }),
      });
      // Precio, comisión y estado los calcula el servidor; aquí solo se muestran como vista previa.
      if (booking.status === 'requested') {
        setSent({ notified: booking.notified });
        onRequested?.(booking);
        return;
      }
      await openStripeCheckout({ kind: 'booking', booking_id: booking.id });
    } catch (e) {
      setError(e?.message || 'No se pudo iniciar la pasarela de pago.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="max-w-md space-y-4">
        <DialogHeader>
          <DialogTitle>Agendar asesoría</DialogTitle>
          <DialogDescription>
            Sesión con <strong>{tutor?.full_name}</strong> · ${tutor?.hourly_rate}/hora
          </DialogDescription>
        </DialogHeader>

        {!user || user.is_guest ? (
          <div className="rounded-xl border border-border bg-secondary/40 p-4 text-sm text-center space-y-2">
            <p className="text-muted-foreground">Inicia sesión para agendar y pagar tu asesoría.</p>
            <a href="/login"><Button size="sm">Iniciar sesión</Button></a>
          </div>
        ) : (
          <>
            {subjects.length > 0 && (
              <div className="space-y-1.5">
                <Label>Materia</Label>
                <Pills options={subjects} value={subject || subjects[0]?.id} onChange={setSubject} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Fecha</Label>
              <Input type="date" min={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            {payments && (
              <div className="space-y-1.5">
                <Label htmlFor="booking-time">Hora (Saltillo)</Label>
                <Input id="booking-time" type="time" step={1800} value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Duración</Label>
              <Pills options={HOURS} value={hours} onChange={setHours} />
            </div>
            <div className="rounded-xl border border-border bg-secondary/40 p-3 text-sm space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">Tarifa del asesor (la recibe completa)</span><span className="font-mono">{mxn(price.tutorCents)}</span></div>
              {/* Sin cobro en línea se paga directo al asesor: no hay cargo por servicio. */}
              {payments && (
                <>
                  <div className="flex justify-between"><span className="text-muted-foreground">Cargo por servicio (15%)</span><span className="font-mono">{mxn(price.feeCents)}</span></div>
                  <div className="flex justify-between font-semibold border-t border-border pt-1"><span>Total a pagar</span><span className="font-mono text-dorado-300">{mxn(price.totalCents)} MXN</span></div>
                </>
              )}
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
            {sent ? (
              <p className="rounded-xl border border-verde-500/40 bg-verde-500/10 p-3 text-sm">
                {sent.notified
                  ? <>Listo: le avisamos a {tutor?.full_name} por correo. Te escribirá a tu correo para ponerse de acuerdo.</>
                  : <>Listo: {tutor?.full_name} verá tu solicitud la próxima vez que entre y te escribirá a tu correo.</>}
              </p>
            ) : (
              <>
                {cannotPay && <p className="text-xs text-muted-foreground">Este asesor todavía no activa sus pagos en línea. Elige a otro o vuelve más tarde.</p>}
                <Button onClick={confirm} disabled={busy || payments === null || cannotPay} className="w-full">
                  {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <CalendarPlus className="w-4 h-4 mr-1.5" />}
                  {payments ? 'Pagar y confirmar sesión' : 'Enviar solicitud'}
                </Button>
                <p className="text-[11px] text-muted-foreground text-center">
                  {payments
                    ? <>Pago protegido con Stripe: se le libera al asesor cuando se imparte la sesión. <Link to="/reembolsos" className="underline">Cancelación y reembolsos</Link></>
                    : 'El pago en línea llega pronto. Al enviar la solicitud compartimos tu correo con el asesor para que se pongan de acuerdo.'}
                </p>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}