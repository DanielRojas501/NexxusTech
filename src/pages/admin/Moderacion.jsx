import { useEffect, useState } from 'react';
import { Check, Flag, ShieldAlert, Undo2, X } from 'lucide-react';
import { api } from '@/api/apiClient';
import { useAuth } from '@/lib/AuthContext';
import { SUBJECTS } from '@/data/subjects';
import { REPORT_REASONS } from '@/lib/evalFormat';
import FormatCard from '@/components/catedra/FormatCard';
import { Button } from '@/components/ui/button';

const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;

/** Cola de moderación mínima (Fase 2): capturas y profes pendientes, y reportes abiertos. La Fase 5 la amplía. */
export default function Moderacion() {
  const { user } = useAuth();
  const [queue, setQueue] = useState(null);
  const [error, setError] = useState('');
  const isAdmin = user?.role === 'admin';

  const load = () => api.catedra.moderationQueue().then(setQueue).catch((e) => setError(e.message));
  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin]);

  const act = async (body) => {
    setError('');
    try {
      await api.catedra.moderate(body);
      await load();
    } catch (e) {
      setError(e.message || 'No se pudo aplicar.');
    }
  };

  if (!queue) return <div className="panel py-16 text-center text-sm text-muted-foreground">{error || 'Cargando…'}</div>;
  const contentReports = queue.reports.filter((r) => r.content);
  const otherReports = queue.reports.filter((r) => !r.content);

  return (
    <div className="space-y-10">
      <div>
        <span className="text-xs uppercase tracking-widest text-primary flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5" /> Moderación</span>
        <h1 className="text-3xl font-bold mt-2">Cátedra por revisar</h1>
        <p className="text-sm text-muted-foreground mt-1">Aprueba solo datos de cómo evalúa el profe. Rechaza cualquier cosa que opine sobre la persona.</p>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">Formatos pendientes ({queue.formats.length})</h2>
        {queue.formats.length === 0 && <p className="text-sm text-muted-foreground">Nada por revisar.</p>}
        <div className="grid md:grid-cols-2 gap-4">
          {queue.formats.map((f) => (
            <div key={f.id} className="space-y-2">
              <FormatCard format={f} showSubject={subjectName(f.subject_id)} />
              <p className="text-xs text-muted-foreground">
                {f.professor_status === 'pending' && 'Profe nuevo: se aprueba junto con el formato. '}
                {f.open_reports > 0 && `${f.open_reports} reportes abiertos.`}
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => act({ target: 'eval_format', id: f.id, action: 'approve' })}><Check className="w-4 h-4 mr-1" /> Aprobar</Button>
                <Button size="sm" variant="outline" onClick={() => act({ target: 'eval_format', id: f.id, action: 'reject' })}><X className="w-4 h-4 mr-1" /> Rechazar</Button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">Profes pendientes ({queue.professors.length})</h2>
        {queue.professors.length === 0 && <p className="text-sm text-muted-foreground">Nada por revisar.</p>}
        <ul className="space-y-2">
          {queue.professors.map((p) => (
            <li key={p.id} className="panel p-3 flex items-center justify-between gap-3">
              <span className="font-medium">{p.full_name}</span>
              <span className="flex gap-2">
                <Button size="sm" onClick={() => act({ target: 'professor', id: p.id, action: 'approve' })}>Aprobar</Button>
                <Button size="sm" variant="outline" onClick={() => act({ target: 'professor', id: p.id, action: 'reject' })}>Rechazar</Button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold flex items-center gap-2"><Flag className="w-4 h-4" /> Contenido ({contentReports.length})</h2>
        <p className="text-xs text-muted-foreground">Errores reportados en ejercicios, simuladores y problemas en vivo. Corrige el archivo en src/data y marca "Resuelto".</p>
        {contentReports.length === 0 && <p className="text-sm text-muted-foreground">Sin reportes de contenido.</p>}
        <ul className="space-y-2">
          {contentReports.map((r) => (
            <li key={r.target_id} className="panel p-3 space-y-2 text-sm">
              <div className="font-medium">{subjectName(r.content.subject_id)} · {r.content.label}</div>
              <div className="font-mono text-xs text-muted-foreground break-words">{r.content.kind === 'live' ? r.target_id : r.content.text}</div>
              <div>{r.count} {r.count === 1 ? 'reporte' : 'reportes'}: {r.reasons.map((x) => REPORT_REASONS[x] || x).join(', ')}</div>
              <div className="flex flex-wrap gap-2">
                <a href={`/materia/${r.content.subject_id}`} target="_blank" rel="noreferrer" className="text-xs underline self-center">Abrir la materia</a>
                <Button size="sm" onClick={() => act({ target: 'reports', target_type: 'exercise', target_id: r.target_id, action: 'resolve' })}><Check className="w-4 h-4 mr-1" /> Resuelto</Button>
                <Button size="sm" variant="ghost" onClick={() => act({ target: 'reports', target_type: 'exercise', target_id: r.target_id, action: 'dismiss' })}>Descartar</Button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold flex items-center gap-2"><Flag className="w-4 h-4" /> Otros reportes ({otherReports.length})</h2>
        {otherReports.length === 0 && <p className="text-sm text-muted-foreground">Sin reportes.</p>}
        <ul className="space-y-2">
          {otherReports.map((r) => (
            <li key={`${r.target_type}:${r.target_id}`} className="panel p-3 space-y-2">
              <div className="text-sm">
                <span className="font-mono text-xs text-muted-foreground">{r.target_type} · {r.target_id}</span>
                <div>{r.count} {r.count === 1 ? 'reporte' : 'reportes'}: {r.reasons.map((x) => REPORT_REASONS[x] || x).join(', ')}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {r.target_type === 'eval_format' && (
                  <Button size="sm" variant="outline" onClick={() => act({ target: 'eval_format', id: r.target_id, action: 'withdraw' })}>
                    <Undo2 className="w-4 h-4 mr-1" /> Retirar el formato
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => act({ target: 'reports', target_type: r.target_type, target_id: r.target_id, action: 'dismiss' })}>
                  Descartar reportes
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
