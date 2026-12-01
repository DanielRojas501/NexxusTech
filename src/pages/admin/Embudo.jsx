import { useEffect, useState } from 'react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { termLabel } from '@/lib/evalFormat';

const STAGES = [
  ['visitas', 'Visitas'],
  ['registros', 'Registros'],
  ['primera_duda_resuelta', 'Primera duda resuelta'],
  ['pagos', 'Pagos'],
];
const pct = (num, den) => (den > 0 ? `${Math.round((num / den) * 100)} %` : '—');
const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;
const weekLabel = (iso) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Embudo por semana (Fase 5) y la métrica estrella: "¿pasaste el parcial?". */
export default function AdminEmbudo() {
  const [data, setData] = useState(null);
  const [actions, setActions] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    api.admin.funnel().then(setData).catch((e) => setError(e.message));
    api.admin.actions().then(setActions).catch(() => {});
  }, []);

  if (!data) return <div className="panel py-16 text-center text-sm text-muted-foreground">{error || 'Cargando…'}</div>;
  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h1 className="text-3xl font-bold">Embudo</h1>
        <p className="text-sm text-muted-foreground">Personas distintas por semana. Entre paréntesis, la conversión desde la etapa anterior.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Semana</th>
                {STAGES.map(([, label]) => <th key={label} className="py-2 pr-4 font-medium text-right">{label}</th>)}
              </tr>
            </thead>
            <tbody className="font-mono">
              {data.weeks.map((w) => (
                <tr key={w.week} className="border-t border-border">
                  <td className="py-2 pr-4">{weekLabel(w.week)}</td>
                  {STAGES.map(([key], i) => (
                    <td key={key} className="py-2 pr-4 text-right">
                      {w[key]}
                      {i > 0 && <span className="text-muted-foreground"> ({pct(w[key], w[STAGES[i - 1][0]])})</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {data.weeks.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay eventos.</p>}
        </div>
      </section>

      <section className="grid md:grid-cols-3 gap-6 text-sm">
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Hasta la primera pista útil</h2>
          <p className="text-xs text-muted-foreground">Mediana desde el registro hasta el primer 👍, por semana de registro.</p>
          <ul className="font-mono space-y-1">
            {data.firstHint.map((r) => <li key={r.week}>{weekLabel(r.week)}: {r.median_minutes} min <span className="text-muted-foreground">({r.users})</span></li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Trial → pago</h2>
          <p className="text-xs text-muted-foreground">Pagaron en los 30 días siguientes a empezar el trial.</p>
          <ul className="font-mono space-y-1">
            {data.trials.map((r) => <li key={r.week}>{weekLabel(r.week)}: {r.paid}/{r.trials} ({pct(r.paid, r.trials)})</li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Pase por materia</h2>
          <p className="text-xs text-muted-foreground">Compraron el Pase de la materia de la que subieron foto.</p>
          <ul className="font-mono space-y-1">
            {data.passBySubject.map((r) => <li key={r.subject_id}>{subjectName(r.subject_id)}: {r.pass_buyers}/{r.photo_users} ({pct(r.pass_buyers, r.photo_users)})</li>)}
          </ul>
        </div>
      </section>

      <section className="grid md:grid-cols-2 gap-6 text-sm">
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Cobertura de Cátedra</h2>
          <p className="text-xs text-muted-foreground">Pares materia × profe que declararon los alumnos este semestre, con formato aprobado.</p>
          <ul className="font-mono space-y-1">
            {data.coverage.map((r) => <li key={r.subject_id}>{subjectName(r.subject_id)}: {r.covered}/{r.pairs} ({pct(r.covered, r.pairs)})</li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Retención en semana de parcial</h2>
          <p className="text-xs text-muted-foreground">Alumno × parcial ya pasado: subió foto de esa materia en los 7 días previos.</p>
          <ul className="font-mono space-y-1">
            {data.parcialRetention.map((r) => <li key={r.subject_id}>{subjectName(r.subject_id)}: {r.active_before}/{r.student_parciales} ({pct(r.active_before, r.student_parciales)})</li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Asesores por materia y profe</h2>
          <p className="text-xs text-muted-foreground">Activos y con correo verificado; entre paréntesis, con kárdex verificado.</p>
          <ul className="font-mono space-y-1">
            {data.tutorSupply.map((r) => <li key={`${r.subject_id}-${r.professor_name}`}>{subjectName(r.subject_id)} · {r.professor_name}: {r.tutors} ({r.verified})</li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">Respuesta de asesores</h2>
          <p className="text-xs text-muted-foreground">Mediana en horas hasta rechazar, cancelar o marcar impartida, por semana de la solicitud.</p>
          <ul className="font-mono space-y-1">
            {data.responseTime.map((r) => <li key={r.week}>{weekLabel(r.week)}: {r.median_hours ?? '—'} h · {r.answered}/{r.requests} respondidas</li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h2 className="text-base font-semibold">De dónde llegan</h2>
          <p className="text-xs text-muted-foreground">Visitas y registros por enlace con ?ref= (fb, wa, reto).</p>
          <ul className="font-mono space-y-1">
            {data.refs.map((r) => <li key={r.ref}>{r.ref}: {r.signups} registros de {r.visitors} visitas ({pct(r.signups, r.visitors)})</li>)}
          </ul>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">¿Pasaste el parcial?</h2>
        <p className="text-xs text-muted-foreground">Autodeclarado: léelo como tendencia, no como dato exacto.</p>
        {data.surveys.length === 0 && <p className="text-sm text-muted-foreground">Sin respuestas todavía.</p>}
        <ul className="space-y-1 text-sm">
          {data.surveys.map((s) => (
            <li key={`${s.subject_id}-${s.term}`}>
              {subjectName(s.subject_id)} · {termLabel(s.term)}: <span className="font-mono">{s.passed}/{s.answers}</span> ({pct(s.passed, s.answers)})
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Últimas acciones de admin</h2>
        <ul className="space-y-1 text-xs font-mono text-muted-foreground">
          {actions.map((a) => (
            <li key={a.id}>{new Date(a.created_at).toLocaleString('es-MX', { timeZone: 'America/Monterrey' })} · {a.admin_email} · {a.action} · {a.target_type} {a.target_id}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
