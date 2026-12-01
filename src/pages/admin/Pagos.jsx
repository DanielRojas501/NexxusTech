import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Undo2 } from 'lucide-react';
import { api } from '@/api/apiClient';
import { mxn } from '@/lib/monetization';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const when = (iso) => (iso ? new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Monterrey' }) : '');
const dashboard = (path) => `https://dashboard.stripe.com/${path}`;

/**
 * Pagos que piden atención (Fase 5): compras atoradas (> 1 h sin webhook), disputas, transferencias a
 * asesores pendientes y reembolso total manual (pide tu contraseña otra vez).
 */
export default function AdminPagos() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [password, setPassword] = useState('');
  const load = () => api.admin.payments().then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const run = async (fn, ok) => {
    setError('');
    setNotice('');
    try {
      const res = await fn();
      setNotice(ok(res));
      await load();
    } catch (e) {
      setError(e.message || 'No se pudo aplicar.');
    }
  };
  const reconcile = (sessionId) => run(() => api.admin.reconcile(sessionId),
    (r) => (r.ok ? 'Entregado: el acceso quedó activo.' : `Stripe dice: ${r.stripe_status} / ${r.payment_status}. Sin entregar (${r.reason}).`));
  /** Lo que mueve dinero pide la contraseña (la misma caja de "Reembolso manual"). */
  const withPassword = (fn, ok) => (password ? run(() => fn(password), ok) : setError('Escribe tu contraseña abajo, en "Reembolso manual".'));
  const refund = (row) => {
    if (!password) return setError('Escribe tu contraseña para reembolsar.');
    if (!window.confirm(`¿Reembolsar completo ${mxn(row.amount_cents)} a ${row.email}?`)) return undefined;
    return run(() => api.admin.refund(row.type, row.id, password), () => 'Reembolso enviado; el acceso se revocó.');
  };

  if (!data) return <div className="panel py-16 text-center text-sm text-muted-foreground">{error || 'Cargando…'}</div>;
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold">Pagos</h1>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        {notice && <p className="mt-2 text-sm text-verde-400">{notice}</p>}
      </div>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Compras atoradas ({data.stuck.length})</h2>
        <p className="text-xs text-muted-foreground">En pago desde hace más de 1 h. Puede ser un SPEI en camino o un webhook que no llegó.</p>
        {data.stuck.map((p) => (
          <div key={p.id} className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{p.email} · {p.kind === 'pass' ? `Pase ${p.subject_id}` : 'Semestral'} · {mxn(p.amount_cents)} · {when(p.created_date)}</span>
            <span className="flex gap-2">
              <a href={dashboard(`checkout/sessions/${p.stripe_session_id}`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline">
                Ver en Stripe <ExternalLink className="w-3 h-3" />
              </a>
              <Button size="sm" variant="outline" onClick={() => reconcile(p.stripe_session_id)}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reintentar entrega</Button>
            </span>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Por resolver: "no se presentó" ({data.reported.length})</h2>
        <p className="text-xs text-muted-foreground">El pago al asesor está congelado. Habla con los dos y decide: reembolsa al alumno (abajo, en Reembolso manual) o libera el pago.</p>
        {data.reported.map((b) => (
          <div key={b.id} className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              Alumno <a href={`mailto:${b.email}`} className="underline">{b.email}</a> · asesor <a href={`mailto:${b.tutor_email}`} className="underline">{b.tutor_name}</a>
              {' · '}${Number(b.total_amount).toFixed(2)} · sesión {when(b.scheduled_at)} · reportada {when(b.no_show_reported_at)}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => refund({ type: 'booking', id: b.id, amount_cents: Math.round(Number(b.total_amount) * 100), email: b.email })}>
                <Undo2 className="w-3.5 h-3.5 mr-1" /> Reembolsar
              </Button>
              <Button size="sm" variant="outline" onClick={() => withPassword((pw) => api.admin.release(b.id, pw), (r) => (r.paid ? 'Pago liberado al asesor.' : 'Liberado; el pago sale en la siguiente ronda.'))}>
                Se impartió: pagar al asesor
              </Button>
            </span>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Asesorías en disputa ({data.disputed.length})</h2>
        {data.disputed.map((b) => (
          <div key={b.id} className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{b.email} · {b.tutor_name} · ${Number(b.total_amount).toFixed(2)} · {when(b.updated_date)}</span>
            <a href={dashboard(`payments/${b.stripe_payment_intent_id}`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline">
              Responder en Stripe <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Transferencias pendientes ({data.payouts.length})</h2>
        <p className="text-xs text-muted-foreground">Las impartidas se pagan solas a las 24 h. A una cancelación tardía cuya mitad no salió, reintenta la transferencia.</p>
        {data.payouts.map((b) => (
          <div key={b.id} className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {b.tutor_name} · {b.status === 'completed' ? `impartida ${when(b.completed_at)}` : `cancelación tardía ${when(b.cancelled_at)}`}
              {' · '}{mxn(b.status === 'completed' ? b.tutor_payout_cents : Math.round(b.tutor_payout_cents / 2))}
              {!b.payouts_enabled && <span className="text-destructive"> · el asesor no tiene cobros activos</span>}
            </span>
            {b.status === 'cancelled' && (
              <Button size="sm" variant="outline" onClick={() => withPassword((pw) => api.admin.retryTransfer(b.id, pw), () => 'Transferencia enviada.')}>
                <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reintentar transferencia
              </Button>
            )}
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Reembolso manual</h2>
        <p className="text-xs text-muted-foreground">Reembolso total. Para la política de 48 h del Pase o un asesor que no se presentó.</p>
        <Input type="password" autoComplete="current-password" placeholder="Tu contraseña (la piden reembolsar, liberar y reintentar)" value={password}
          onChange={(e) => setPassword(e.target.value)} className="max-w-sm" />
        {data.refundable.map((r) => (
          <div key={r.id} className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{r.email} · {r.type === 'purchase' ? (r.label === 'pass' ? 'Pase' : 'Semestral') : `Asesoría con ${r.label}`} · {mxn(r.amount_cents)} · {when(r.created_date)}</span>
            <Button size="sm" variant="ghost" onClick={() => refund(r)}><Undo2 className="w-3.5 h-3.5 mr-1" /> Reembolsar</Button>
          </div>
        ))}
      </section>
    </div>
  );
}
