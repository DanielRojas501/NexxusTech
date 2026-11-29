import { useState } from 'react';
import { SIMS } from '@/components/sims/registry';
import { SIM_LABELS } from '@/data/areas';
import { LAUNCH_SIMS } from '@/data/subjects';
import { LIVE_PROBLEMS } from '@/data/liveProblems';
import Pills from '@/components/sims/Pills';
import TheoryPanel from '@/components/sims/TheoryPanel';
import LiveProblem from '@/components/problems/LiveProblem';

/** Simuladores de las materias de lanzamiento, gratis y sin límite diario (CLAUDE.md: "Gratis: simuladores"). */
export default function Lab() {
  const [sim, setSim] = useState(() => {
    const s = new URLSearchParams(window.location.search).get('sim');
    return LAUNCH_SIMS.includes(s) ? s : LAUNCH_SIMS[0];
  });
  const [prob, setProb] = useState(LIVE_PROBLEMS[0]?.id);
  const Sim = SIMS[sim];
  const problem = LIVE_PROBLEMS.find((p) => p.id === prob);

  return (
    <div className="space-y-14">
      <section className="space-y-6">
        <div>
          <span className="text-xs uppercase tracking-widest text-primary">Sandbox interactivo</span>
          <h1 className="text-3xl sm:text-4xl font-bold mt-2">Laboratorio de simulación</h1>
          <p className="text-muted-foreground mt-2 max-w-2xl">Cambia los parámetros y observa la física y las matemáticas reaccionar en tiempo real.</p>
        </div>
        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <Pills options={LAUNCH_SIMS.map((k) => ({ id: k, label: SIM_LABELS[k] }))} value={sim} onChange={setSim} />
        </div>
        <div key={sim} className="grid xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
          <Sim />
          <TheoryPanel theoryKey={sim} />
        </div>
      </section>
      {problem && (
        <section className="space-y-6">
          <div>
            <span className="text-xs uppercase tracking-widest text-primary">Live Problem Engine</span>
            <h2 className="text-2xl sm:text-3xl font-bold mt-2">Problemas en vivo</h2>
            <p className="text-muted-foreground mt-2 max-w-2xl">Mueve las variables del enunciado: el procedimiento, la revisión por pasos y la simulación se recalculan al instante.</p>
          </div>
          <Pills options={LIVE_PROBLEMS.map((p) => ({ id: p.id, label: p.title }))} value={prob} onChange={setProb} />
          <LiveProblem key={prob} problem={problem} />
        </section>
      )}
    </div>
  );
}
