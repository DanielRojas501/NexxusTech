import { useEffect, useState } from 'react';
import { CheckCircle2, Inbox, Landmark, Loader2, Plus, Trash2, X } from 'lucide-react';
import { api, getPublicConfig } from '@/api/apiClient';
import { mxn } from '@/lib/monetization';
import { SUBJECTS } from '@/data/subjects';
import { currentTerm } from '@/lib/launch';
import { termLabel } from '@/lib/evalFormat';
import { Button } from '@/components/ui/button';

const select = 'h-10 rounded-lg border border-border bg-card px-3 text-sm';
const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;
const STATUS = { confirmed: 'Pagada', completed: 'Impartida · pago en 24 h', reported: 'El alumno reportó que no llegaste: la revisamos', paid_out: 'Pagada al asesor' };
const when = (r) => (r.scheduled_at
  ? new Date(r.scheduled_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Monterrey' })
  : r.date);

/** Últimos 6 semestres, para elegir cuándo llevó la materia. */
function pastTerms() {
  let [y, h] = currentTerm().split('-').map(Number);
  return Array.from({ length: 6 }, () => {
    [y, h] = h === 1 ? [y - 1, 2] : [y, 1];
    return `${y}-${h}`;
  });
}

/**
 * Panel del asesor (Fase 3): qué materias llevó y con qué profe (así lo encuentra el alumno que se
 * atoró con ese profe) y las solicitudes que recibió, con el correo del alumno para ponerse de acuerdo.
 */
export default function MyTutorPanel() {
  const [courses, setCourses] = useState([]);
  const [requests, setRequests] = useState([]);
  const [professors, setProfessors] = useState([]);
  const [form, setForm] = useState({ subject_id: SUBJECTS[0].id, professor_id: '', term_taken: '', grade: '' });
  const [error, setError] = useState('');
  const [payments, setPayments] = useState(false);
  const [connect, setConnect] = useState(null); // { onboarded, payouts_enabled }
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    getPublicConfig().then((c) => {
      if (!c.booking_payments_enabled) return;
      setPayments(true);
      api.tutors.connectStatus().then(setConnect).catch(() => setConnect({ onboarded: false, payouts_enabled: false }));
    }).catch(() => {});
  }, []);

  /** Alta en Stripe Connect: Stripe pide los datos y la cuenta bancaria; al volver, el estado se actualiza. */
  const startConnect = async () => {
    setConnecting(true);
    try {
      window.location.assign((await api.tutors.connect()).url);
    } catch (e) {
      setError(e.message || 'No se pudo abrir Stripe.');
      setConnecting(false);
    }
  };
  const update = (id, status) => setRequests((list) => list.map((x) => (x.id === id ? { ...x, status } : x)));
  const complete = (r) => api.tutors.complete(r.id).then(() => update(r.id, 'completed')).catch((e) => setError(e.message || 'No se pudo marcar.'));
  const cancel = (r) => {
    if (!window.confirm('¿Cancelar esta asesoría? Al alumno se le reembolsa completo.')) return;
    api.billing.cancelBooking(r.id).then(() => setRequests((list) => list.filter((x) => x.id !== r.id))).catch((e) => setError(e.message || 'No se pudo cancelar.'));
  };

  useEffect(() => {
    api.tutors.myCourses().then(setCourses).catch(() => {});
    api.tutors.myRequests().then(setRequests).catch(() => {});
    api.catedra.professors().then(setProfessors).catch(() => {});
  }, []);

  const add = async (e) => {
    e.preventDefault();
    setError('');
    try {
      setCourses(await api.tutors.saveCourse({
        subject_id: form.subject_id,
        professor_id: form.professor_id || null,
        term_taken: form.term_taken || null,
        grade: form.grade ? Number(form.grade) : null,
      }));
    } catch (err) {
      setError(err.message || 'No se pudo guardar.');
    }
  };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <section className="grid lg:grid-cols-2 gap-6">
      {payments && connect && (
        <div className="panel p-5 lg:col-span-2 flex flex-wrap items-center gap-4">
          {connect.payouts_enabled ? <CheckCircle2 className="w-6 h-6 text-verde-400" /> : <Landmark className="w-6 h-6 text-primary" />}
          <div className="flex-1 min-w-[16rem]">
            <div className="font-semibold">{connect.payouts_enabled ? 'Cobros en línea activos' : 'Activa tus cobros en línea'}</div>
            <p className="text-sm text-muted-foreground">
              {connect.payouts_enabled
                ? 'Recibes tu tarifa completa en tu cuenta 24 h después de marcar cada sesión como impartida (o antes, si el alumno la confirma).'
                : 'Sin esto los alumnos no pueden reservarte con pago. Stripe te pide tus datos y tu CLABE; tarda unos minutos.'}
            </p>
          </div>
          {!connect.payouts_enabled && (
            <Button onClick={startConnect} disabled={connecting}>
              {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : connect.onboarded ? 'Terminar mi alta en Stripe' : 'Activar con Stripe'}
            </Button>
          )}
        </div>
      )}
      <div className="panel p-5 space-y-4">
        <h2 className="text-lg font-bold">Materias que llevé</h2>
        <p className="text-xs text-muted-foreground">Te mostramos primero a quien se atoró en esa materia con ese mismo profe.</p>
        <ul className="space-y-2">
          {courses.map((c) => (
            <li key={c.subject_id} className="flex items-center justify-between gap-2 rounded-lg bg-secondary/50 px-3 py-2 text-sm">
              <span>
                <span className="font-medium">{subjectName(c.subject_id)}</span>
                <span className="text-muted-foreground">
                  {c.professor_name ? ` · con ${c.professor_name}` : ''}{c.term_taken ? ` · ${termLabel(c.term_taken)}` : ''}{c.grade ? ` · ${c.grade}` : ''}
                </span>
              </span>
              <button aria-label="Quitar" onClick={() => api.tutors.removeCourse(c.subject_id).then(setCourses).catch((e) => setError(e.message || 'No se pudo quitar.'))} className="p-1 text-muted-foreground hover:text-destructive">
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="grid grid-cols-2 gap-2">
          <select aria-label="Materia" className={select} value={form.subject_id} onChange={set('subject_id')}>
            {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select aria-label="Profe" className={select} value={form.professor_id} onChange={set('professor_id')}>
            <option value="">Profe (opcional)</option>
            {professors.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
          <select aria-label="Semestre" className={select} value={form.term_taken} onChange={set('term_taken')}>
            <option value="">Semestre (opcional)</option>
            {pastTerms().map((t) => <option key={t} value={t}>{termLabel(t)}</option>)}
          </select>
          <input aria-label="Calificación" type="number" min={70} max={100} placeholder="Calificación (opcional)" className={select} value={form.grade} onChange={set('grade')} />
          <Button type="submit" className="col-span-2 gap-1.5"><Plus className="w-4 h-4" /> Agregar materia</Button>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <div className="panel p-5 space-y-4">
        <h2 className="text-lg font-bold">Solicitudes y asesorías</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Inbox className="w-4 h-4" /> Todavía no tienes solicitudes.</p>
        ) : (
          <ul className="space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="rounded-lg bg-secondary/50 px-3 py-2 text-sm space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {subjectName(r.subject)} · {when(r)} · {r.hours} h
                    {r.tutor_payout_cents ? <span className="text-muted-foreground font-normal"> · {mxn(r.tutor_payout_cents)} · {STATUS[r.status] || ''}</span> : null}
                  </span>
                  {r.status === 'confirmed' && (
                    <span className="flex gap-3 text-xs">
                      {Date.parse(r.scheduled_at) <= Date.now()
                        ? <button onClick={() => complete(r)} className="text-primary hover:underline">Marcar como impartida</button>
                        : <button onClick={() => cancel(r)} className="text-muted-foreground hover:text-destructive">Cancelar</button>}
                    </span>
                  )}
                  {r.status === 'requested' && (
                    <button onClick={() => api.tutors.decline(r.id).then(() => setRequests((list) => list.filter((x) => x.id !== r.id))).catch((e) => setError(e.message || 'No se pudo rechazar.'))}
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive">
                      <X className="w-3.5 h-3.5" /> Rechazar
                    </button>
                  )}
                </div>
                <a href={`mailto:${r.student_email}`} className="text-primary underline text-xs">{r.student_email}</a>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </section>
  );
}
