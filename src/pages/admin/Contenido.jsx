import { useEffect, useState } from 'react';
import { BadgeCheck, Clock } from 'lucide-react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { Button } from '@/components/ui/button';

const when = (iso) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Monterrey' }) : '');
const STATUS = { none: 'Sin revisar', ok: 'Revisado', stale: 'Revisión vencida (el contenido cambió)' };

/**
 * Revisión de contenido (Fase 7). Solo pueden revisar los asesores verificados que tienen esa materia con
 * kárdex verificado (pestaña Asesores). Si el ejercicio cambia en el código, la revisión vence sola.
 */
export default function AdminContenido() {
  const [data, setData] = useState(null);
  const [subject, setSubject] = useState(SUBJECTS[0].id);
  const [choice, setChoice] = useState({}); // content_id → tutor_id
  const [error, setError] = useState('');
  const load = () => api.admin.content().then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  if (!data) return <div className="panel py-16 text-center text-sm text-muted-foreground">{error || 'Cargando…'}</div>;
  const items = data.items.filter((i) => i.subject_id === subject);
  const reviewers = data.reviewers.filter((r) => r.subject_id === subject);
  const done = items.filter((i) => i.status === 'ok').length;

  const review = async (item) => {
    setError('');
    const tutorId = choice[item.id] || reviewers[0]?.id;
    if (!tutorId) return setError('No hay asesores verificados con esta materia verificada.');
    try {
      await api.admin.review(item.id, tutorId);
      await load();
    } catch (e) {
      setError(e.message || 'No se pudo registrar.');
    }
    return undefined;
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-bold">Contenido</h1>
        <p className="text-sm text-muted-foreground mt-1">El alumno ve "Revisado por" con el nombre del asesor. Registra solo lo que el asesor revisó de verdad.</p>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <select aria-label="Materia" value={subject} onChange={(e) => setSubject(e.target.value)} className="h-10 rounded-lg border border-border bg-card px-3">
          {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <span className="text-muted-foreground">{done}/{items.length} revisados · {reviewers.length} asesores pueden revisar</span>
      </div>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="panel p-3 flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-medium">{item.label}</span>
              <span className={`block text-xs ${item.status === 'ok' ? 'text-verde-400' : item.status === 'stale' ? 'text-dorado-300' : 'text-muted-foreground'}`}>
                {item.status === 'ok' ? <BadgeCheck className="inline w-3.5 h-3.5 mr-1" /> : item.status === 'stale' ? <Clock className="inline w-3.5 h-3.5 mr-1" /> : null}
                {STATUS[item.status]}{item.tutor_name ? ` · ${item.tutor_name}, ${when(item.reviewed_at)}` : ''}
                {item.tutor_active === false && ' · el asesor está desactivado: decide si se revisa otra vez'}
              </span>
            </span>
            {reviewers.length > 0 && (
              <span className="flex items-center gap-2">
                <select aria-label="Asesor que revisó" value={choice[item.id] || reviewers[0].id}
                  onChange={(e) => setChoice((c) => ({ ...c, [item.id]: e.target.value }))} className="h-9 rounded-lg border border-border bg-card px-2 text-xs">
                  {reviewers.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
                </select>
                <Button size="sm" variant={item.status === 'ok' ? 'ghost' : 'default'} onClick={() => review(item)}>
                  {item.status === 'none' ? 'Marcar revisado' : 'Registrar nueva revisión'}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
