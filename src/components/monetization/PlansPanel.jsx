import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Loader2, Sparkles, Zap } from 'lucide-react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { mxn, openStripeCheckout } from '@/lib/monetization';
import { Button } from '@/components/ui/button';

const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;
const dateLabel = (iso) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'America/Monterrey' });
const daysLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));

/**
 * Pase de Parcial (una materia, 14 días) y Premium semestral. Los precios vienen de Stripe (/api/pricing);
 * si un producto no tiene precio, no se ofrece. `compact`: la versión del paywall dentro de "Me atoré".
 */
export default function PlansPanel({ subjectId = SUBJECTS[0].id, compact = false }) {
  const [subject, setSubject] = useState(subjectId);
  const [pricing, setPricing] = useState(null);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.billing.pricing().then(setPricing).catch(() => setPricing({}));
    api.billing.myPlan().then(setPlan).catch(() => setPlan(null));
  }, []);

  const buy = async (payload) => {
    setBusy(payload.kind);
    setError('');
    try {
      await openStripeCheckout(payload);
    } catch (e) {
      setError(e.message || 'No se pudo abrir el pago.');
      setBusy('');
    }
  };

  if (!pricing) return <div className="py-6 text-center text-muted-foreground"><Loader2 className="w-5 h-5 mx-auto animate-spin" /></div>;

  const current = plan?.plans?.[subject]?.plan;
  const active = (plan?.purchases || []).filter((p) => p.status === 'active');
  const paying = (plan?.purchases || []).some((p) => p.status === 'awaiting_payment');
  const trialLeft = plan?.trial_ends_at && Date.parse(plan.trial_ends_at) > Date.now() ? daysLeft(plan.trial_ends_at) : 0;
  const hasPass = current === 'pass' || current === 'premium';
  const hasPremium = current === 'premium';

  return (
    <div className="space-y-4">
      {!compact && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label htmlFor="plan-subject" className="text-muted-foreground">Materia</label>
          <select id="plan-subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="h-10 rounded-lg border border-border bg-card px-3 text-sm">
            {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      )}

      {(trialLeft > 0 || active.length > 0 || paying) && (
        <ul className="rounded-xl border border-border bg-secondary/40 p-3 text-sm space-y-1">
          {trialLeft > 0 && <li>Prueba gratis de Premium: te quedan {trialLeft} {trialLeft === 1 ? 'día' : 'días'}.</li>}
          {active.map((p) => (
            <li key={p.id}>{p.kind === 'semester' ? 'Premium semestral' : `Pase de ${subjectName(p.subject_id)}`} · hasta el {dateLabel(p.ends_at)}</li>
          ))}
          {paying && <li className="text-dorado-300">Tienes un pago en proceso. Si elegiste transferencia, el acceso se activa en cuanto llegue.</li>}
        </ul>
      )}

      <div className={`grid gap-3 ${compact ? '' : 'sm:grid-cols-2'}`}>
        {pricing.pass_cents && (
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold"><Zap className="w-4 h-4 text-primary" /> Pase de Parcial · {subjectName(subject)}</div>
            <p className="text-sm text-muted-foreground">15 fotos al día en esta materia durante 14 días. Ideal para la semana del examen.</p>
            <Button className="w-full" disabled={hasPass || !!busy} onClick={() => buy({ kind: 'pass', subject_id: subject })}>
              {busy === 'pass' ? <Loader2 className="w-4 h-4 animate-spin" /> : hasPass ? 'Ya lo tienes' : `Comprar por ${mxn(pricing.pass_cents)}`}
            </Button>
          </div>
        )}
        {pricing.semester_cents && (
          <div className="rounded-xl border border-dorado-500/40 bg-dorado-500/5 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold"><Sparkles className="w-4 h-4 text-dorado-300" /> Premium semestral</div>
            <p className="text-sm text-muted-foreground">
              20 fotos al día en las 3 materias hasta el {dateLabel(pricing.semester_ends_at)}. Un solo pago, no se renueva.
            </p>
            <Button variant="outline" className="w-full" disabled={hasPremium || !!busy} onClick={() => buy({ kind: 'semester' })}>
              {busy === 'semester' ? <Loader2 className="w-4 h-4 animate-spin" /> : hasPremium ? 'Ya lo tienes' : `Comprar por ${mxn(pricing.semester_cents)}`}
            </Button>
          </div>
        )}
      </div>
      {!pricing.pass_cents && !pricing.semester_cents && (
        <p className="text-sm text-muted-foreground flex items-center gap-2"><CalendarCheck className="w-4 h-4" /> Los planes de pago llegan pronto. Mañana tienes más fotos gratis.</p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <p className="text-[11px] text-muted-foreground">
        Pago con tarjeta o transferencia SPEI con Stripe. <Link to="/reembolsos" className="underline">Cancelación y reembolsos</Link>
      </p>
    </div>
  );
}
