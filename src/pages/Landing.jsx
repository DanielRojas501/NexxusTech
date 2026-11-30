import { useEffect } from 'react';
import { track } from '@/lib/track';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Camera, Footprints, Sparkles, Timer, Activity, UserRound } from 'lucide-react';
import { SUBJECTS } from '@/data/subjects';
import { startGuestSession } from '@/lib/guestStore';
import PublicFooter from '@/components/PublicFooter';

/** Lo que ya funciona hoy. */
const NOW = [
  { icon: Bot, title: 'Pistas, no respuestas', desc: 'Profe Bot te hace la pregunta correcta para que encuentres tú el siguiente paso.' },
  { icon: Timer, title: 'Simulacro de tu parcial', desc: 'Examen cronometrado de tu materia, con valores nuevos en cada intento.' },
  { icon: Activity, title: 'Simuladores en vivo', desc: 'Mueve la masa, el resorte o la velocidad y mira cómo cambia todo al instante.' },
];

/** El loop principal (Fase 3). */
const LOOP = [
  { icon: Camera, title: 'Sube la foto de tu ejercicio', desc: 'Tal cual lo tienes en el cuaderno.' },
  { icon: Footprints, title: 'Te decimos en qué paso te atoraste', desc: 'Una pista sobre ese paso, sin darte la solución.' },
  { icon: UserRound, title: 'Y si no basta, un asesor', desc: 'Alguien que ya llevó esa materia con tu profe. Por ahora los conectamos por correo.' },
];

export default function Landing() {
  useEffect(() => track('landing_view'), []);
  const explore = () => {
    startGuestSession();
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen bg-background grid-bg flex flex-col">
      <header className="max-w-6xl w-full mx-auto px-5 h-16 flex items-center justify-between">
        <span className="flex items-center gap-2.5 font-heading font-bold text-lg tracking-tight">
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-guinda-900 to-dorado-500 grid place-items-center">
            <Sparkles className="w-4 h-4 text-dorado-200" />
          </span>
          ApoyandoTec
        </span>
        <nav className="flex items-center gap-2 text-sm">
          <Link to="/login" className="px-3 py-2 rounded-lg text-muted-foreground hover:text-foreground">Entrar</Link>
          <Link to="/register" className="px-3 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:brightness-110">Crear cuenta</Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="max-w-3xl mx-auto px-5 pt-12 sm:pt-20 text-center">
          <p className="text-xs uppercase tracking-widest text-primary">Para estudiantes del Tec de Saltillo</p>
          <h1 className="mt-4 text-4xl sm:text-6xl font-bold leading-[1.05]">Pasa el parcial de esta semana.</h1>
          <p className="mt-5 text-base sm:text-lg text-muted-foreground max-w-xl mx-auto">
            Lo que buscas en el grupo de Facebook, ordenado por materia y por tema. Ejercicios con pista, simulacros y
            simuladores de Física, Química y Ecuaciones Diferenciales.
          </p>
          <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
            <button onClick={explore} className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-guinda-800 to-dorado-500 text-guinda-50 dark:text-guinda-950 font-semibold hover:brightness-110 transition">
              Explorar sin cuenta <ArrowRight className="w-4 h-4" />
            </button>
            <Link to="/register" className="inline-flex items-center justify-center px-6 py-3.5 rounded-xl border border-border bg-card font-semibold hover:border-primary/50">
              Crear cuenta gratis
            </Link>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-5 mt-20 space-y-5">
          <h2 className="text-2xl font-bold text-center">Tres materias, a fondo</h2>
          <div className="grid sm:grid-cols-3 gap-4">
            {SUBJECTS.map((s) => (
              <div key={s.id} className="panel p-5">
                <div className="font-semibold">{s.name}</div>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{s.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-5 mt-20 space-y-5">
          <h2 className="text-2xl font-bold text-center">Lo que ya puedes usar</h2>
          <div className="grid sm:grid-cols-3 gap-4">
            {NOW.map((f) => (
              <div key={f.title} className="panel p-5">
                <f.icon className="w-5 h-5 text-primary" />
                <div className="mt-3 font-semibold">{f.title}</div>
                <p className="mt-1 text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-5 mt-20 mb-20 space-y-5">
          <div className="text-center">
            <span className="inline-block rounded-full bg-dorado-500/15 text-dorado-300 px-3 py-1 text-xs font-medium">Nuevo</span>
            <h2 className="mt-3 text-2xl font-bold">Cuando te atores a media tarea</h2>
          </div>
          <ol className="grid sm:grid-cols-3 gap-4">
            {LOOP.map((f, i) => (
              <li key={f.title} className="panel p-5">
                <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
                  <span className="w-6 h-6 rounded-full grid place-items-center bg-secondary">{i + 1}</span>
                  <f.icon className="w-4 h-4" />
                </div>
                <div className="mt-3 font-semibold">{f.title}</div>
                <p className="mt-1 text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
