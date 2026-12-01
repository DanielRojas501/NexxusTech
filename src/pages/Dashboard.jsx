import { useMemo, useState } from 'react';
import { SearchX } from 'lucide-react';
import Hero from '@/components/dashboard/Hero';
import SubjectCard from '@/components/dashboard/SubjectCard';
import { searchSubjects } from '@/data/subjects';
import DoubtModule from '@/components/dashboard/DoubtModule';
import DailyChallenge from '@/components/dashboard/DailyChallenge';
import MyParcial from '@/components/dashboard/MyParcial';

/** Inicio: "mi parcial", las 3 materias de lanzamiento, el reto del día y accesos directos. */
export default function Dashboard() {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchSubjects(query), [query]);

  return (
    <div className="space-y-12">
      <Hero query={query} onQuery={setQuery} />
      <MyParcial />
      <section className="space-y-6">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold">Tus materias</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {query ? <>{results.length} {results.length === 1 ? 'materia' : 'materias'} para “{query}”</> : 'Física, Química y Ecuaciones Diferenciales, ordenadas por tema.'}
          </p>
        </div>
        {results.length ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {results.map((r, i) => <SubjectCard key={r.subject.id} subject={r.subject} matches={r.matches} index={i} />)}
          </div>
        ) : (
          <div className="panel py-16 text-center">
            <SearchX className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">No encontramos temas con esa búsqueda.</p>
          </div>
        )}
      </section>
      <DailyChallenge />
      <DoubtModule />
    </div>
  );
}
