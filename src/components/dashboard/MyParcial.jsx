import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { api } from '@/api/apiClient';
import { useAuth } from '@/lib/AuthContext';
import { SUBJECTS } from '@/data/subjects';
import { currentTerm } from '@/lib/launch';
import { localDay } from '@/lib/streakRules';
import { nextParcial, termLabel } from '@/lib/evalFormat';
import FormatCard from '@/components/catedra/FormatCard';

/** "Mi parcial": por materia, el profe que llevas este semestre, su formato y cuánto falta. Solo con cuenta. */
export default function MyParcial() {
  const { user } = useAuth();
  const term = currentTerm();
  const today = localDay();
  const [professors, setProfessors] = useState([]);
  const [courses, setCourses] = useState(null);
  const [subject, setSubject] = useState(SUBJECTS[0].id);
  const [error, setError] = useState('');
  const registered = user && !user.is_guest;

  useEffect(() => {
    if (!registered) return;
    api.catedra.professors().then(setProfessors).catch(() => setProfessors([]));
    api.catedra.myCourses(term).then(setCourses).catch(() => setCourses([]));
  }, [registered, term]);

  if (!registered || courses === null) return null;

  const course = courses.find((c) => c.subject_id === subject);
  const format = course?.format;
  const next = format && nextParcial(format.parcial_dates, today);
  // Métrica estrella (Fase 5): una vez que pasó un parcial, se pregunta una sola vez por materia y semestre.
  const askSurvey = course && !course.surveyed && (format?.parcial_dates || []).some((d) => d && d < today);
  const answer = async (passed) => {
    setCourses((list) => list.map((c) => (c.subject_id === subject ? { ...c, surveyed: true } : c)));
    api.catedra.survey({ subject_id: subject, term, passed }).catch(() => {});
  };
  const choose = async (professorId) => {
    setError('');
    try {
      setCourses(await api.catedra.saveCourse({ subject_id: subject, professor_id: professorId || null, term }));
    } catch (e) {
      setError(e.message || 'No se pudo guardar tu profe.');
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <span className="text-xs uppercase tracking-widest text-primary flex items-center gap-1.5">
          <CalendarClock className="w-3.5 h-3.5" /> Mi parcial · {termLabel(term)}
        </span>
        <h2 className="text-2xl sm:text-3xl font-bold mt-1">
          {next ? (next.days === 0 ? `Hoy es tu parcial ${next.index}` : `Faltan ${next.days} ${next.days === 1 ? 'día' : 'días'} para tu parcial ${next.index}`) : '¿Con qué profe llevas cada materia?'}
        </h2>
      </div>
      <div className="flex flex-wrap gap-3">
        <select aria-label="Materia" className="h-10 rounded-lg border border-border bg-card px-3 text-sm" value={subject} onChange={(e) => setSubject(e.target.value)}>
          {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Profe" className="h-10 rounded-lg border border-border bg-card px-3 text-sm" value={course?.professor_id || ''} onChange={(e) => choose(e.target.value)}>
          <option value="">Elige a tu profe…</option>
          {professors.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {askSurvey && (
        <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold flex-1">¿Pasaste tu parcial de {SUBJECTS.find((s) => s.id === subject)?.name}?</span>
          <button onClick={() => answer(true)} className="rounded-lg bg-primary px-3 py-1.5 text-primary-foreground">Sí</button>
          <button onClick={() => answer(false)} className="rounded-lg border border-border px-3 py-1.5">No</button>
        </div>
      )}
      {format ? (
        <FormatCard format={format} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {course?.professor_id
            ? 'Todavía no hay formato publicado para este profe. '
            : 'Elige a tu profe para ver cómo evalúa y cuándo son sus parciales. '}
          <Link to="/catedra" className="text-primary underline">Compártelo en Cátedra</Link> si ya lo conoces.
        </p>
      )}
    </section>
  );
}
