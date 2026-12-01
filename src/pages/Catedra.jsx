import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, GraduationCap, Plus } from 'lucide-react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { isGuestSession } from '@/lib/guestStore';
import Pills from '@/components/sims/Pills';
import FormatCard from '@/components/catedra/FormatCard';
import FormatForm from '@/components/catedra/FormatForm';
import { Button } from '@/components/ui/button';

/**
 * Cátedra = formato de evaluación por profe y materia (Fase 2). No reseña profes: solo campos
 * factuales y cerrados, moderados antes de publicarse y con botón para reportar.
 */
export default function Catedra() {
  const guest = isGuestSession();
  const [subject, setSubject] = useState(SUBJECTS[0].id);
  const [professors, setProfessors] = useState([]);
  const [professor, setProfessor] = useState('');
  const [formats, setFormats] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api.catedra.professors().then(setProfessors).catch(() => setProfessors([]));
  }, []);

  useEffect(() => {
    setFormats(null);
    api.catedra.formats(subject).then(setFormats).catch(() => setFormats([]));
  }, [subject]);

  // El filtro de profe es local: solo ofrece profes con formato en esta materia.
  const withFormat = professors.filter((p) => formats?.some((f) => f.professor_id === p.id));
  const shown = formats && (professor ? formats.filter((f) => f.professor_id === professor) : formats);

  return (
    <div className="space-y-8">
      <div>
        <span className="text-xs uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
          <GraduationCap className="w-3.5 h-3.5" /> Cátedra
        </span>
        <h1 className="text-3xl sm:text-4xl font-bold mt-2">Formato de evaluación</h1>
        <p className="text-muted-foreground mt-2 max-w-2xl">
          Cómo evalúa cada profe: cuánto vale el examen, si deja formulario o calculadora y cuándo son los parciales.
          Solo datos, sin opiniones; todo se revisa antes de publicarse.
        </p>
      </div>

      <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
        <Pills options={SUBJECTS.map((s) => ({ id: s.id, label: s.name }))} value={subject} onChange={(id) => { setSubject(id); setProfessor(''); }} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Filtrar por profe"
          className="h-10 rounded-lg border border-border bg-card px-3 text-sm"
          value={professor}
          onChange={(e) => setProfessor(e.target.value)}
        >
          <option value="">Todos los profes</option>
          {withFormat.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
        {guest ? (
          <span className="text-sm text-muted-foreground">
            <Link to="/register" className="text-primary underline font-medium">Crea una cuenta</Link> para compartir el formato de tu profe.
          </span>
        ) : !formOpen && (
          <Button onClick={() => { setFormOpen(true); setSent(false); }} className="gap-2">
            <Plus className="w-4 h-4" /> Compartir el formato de mi profe
          </Button>
        )}
      </div>

      {sent && (
        <div className="panel p-4 flex items-center gap-3 border-verde-500/40 text-sm">
          <CheckCircle2 className="w-4 h-4 text-verde-400 shrink-0" />
          Gracias. Lo revisamos y, si todo está en orden, aparecerá aquí en uno o dos días.
        </div>
      )}

      {formOpen && (
        <FormatForm
          key={subject}
          subjectId={subject}
          professors={professors}
          onDone={(ok = true) => { setFormOpen(false); setSent(ok); }}
        />
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {formats === null && (
          <div className="panel py-12 text-center text-sm text-muted-foreground md:col-span-2">Cargando…</div>
        )}
        {shown?.length === 0 && (
          <div className="panel py-12 text-center text-sm text-muted-foreground md:col-span-2">
            Aún no hay formatos publicados para esta materia{professor ? ' con este profe' : ''}.
            {!guest && ' Sé el primero en compartir el de tu profe.'}
          </div>
        )}
        {shown?.map((f) => <FormatCard key={f.id} format={f} canReport={!guest} />)}
      </div>
    </div>
  );
}
