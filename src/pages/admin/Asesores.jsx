import { useEffect, useState } from 'react';
import { BadgeCheck, Power } from 'lucide-react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { Button } from '@/components/ui/button';

const subjectName = (id) => SUBJECTS.find((s) => s.id === id)?.name || id;

/**
 * Revisión de asesores (Fase 5). "Verificar materia" = revisaste su kárdex o constancia de esa materia;
 * "Verificar asesor" es el distintivo que ve el alumno. Desactivar lo oculta sin borrar su historial.
 */
export default function AdminAsesores() {
  const [tutors, setTutors] = useState(null);
  const [error, setError] = useState('');
  const load = () => api.admin.tutors().then(setTutors).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const run = async (fn) => {
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e.message || 'No se pudo aplicar.');
    }
  };

  if (!tutors) return <div className="panel py-16 text-center text-sm text-muted-foreground">{error || 'Cargando…'}</div>;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-bold">Asesores ({tutors.length})</h1>
        <p className="text-sm text-muted-foreground mt-1">Primero los que faltan por verificar. Cada cambio queda registrado.</p>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>
      {tutors.map((t) => (
        <div key={t.id} className={`panel p-4 space-y-3 ${t.active ? '' : 'opacity-60'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">{t.full_name} · ${t.hourly_rate}/h {t.verified && <BadgeCheck className="inline w-4 h-4 text-verde-400" />}</div>
              <div className="text-xs text-muted-foreground">
                <a href={`mailto:${t.email}`} className="underline">{t.email}</a>
                {!t.email_verified && ' · correo sin verificar'} · {t.payouts_enabled ? 'cobros activos' : 'sin Stripe'} · {t.total_sessions} sesiones
                {!t.active && ' · DESACTIVADO'}
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant={t.verified ? 'outline' : 'default'} onClick={() => run(() => api.admin.setTutor(t.id, { verified: !t.verified }))}>
                {t.verified ? 'Quitar verificado' : 'Verificar asesor'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => run(() => api.admin.setTutor(t.id, { active: !t.active }))}>
                <Power className="w-4 h-4 mr-1" /> {t.active ? 'Desactivar' : 'Reactivar'}
              </Button>
            </div>
          </div>
          {t.courses.length > 0 && (
            <ul className="space-y-1 text-sm">
              {t.courses.map((c) => (
                <li key={c.subject_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/50 px-3 py-1.5">
                  <span>
                    {subjectName(c.subject_id)}
                    <span className="text-muted-foreground">{c.professor_name ? ` · con ${c.professor_name}` : ''}{c.term_taken ? ` · ${c.term_taken}` : ''}{c.grade ? ` · ${c.grade}` : ''}</span>
                  </span>
                  <button className={`text-xs ${c.verified ? 'text-verde-400' : 'text-primary underline'}`}
                    onClick={() => run(() => api.admin.setCourse(t.id, c.subject_id, !c.verified))}>
                    {c.verified ? 'Kárdex verificado · quitar' : 'Verificar materia'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
