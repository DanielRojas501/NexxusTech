import { lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Cada simulador se descarga solo cuando se muestra (M-7): así Three.js no viaja con las
 * páginas que únicamente importan el registro. El Suspense va aquí dentro para que quien
 * use `SIMS[id]` no tenga que saber que es diferido.
 */
function deferred(load) {
  const Component = lazy(load);
  function DeferredSim(props) {
    return (
      <Suspense
        fallback={
          <div className="panel flex min-h-[320px] items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando simulador…
          </div>
        }
      >
        <Component {...props} />
      </Suspense>
    );
  }
  return DeferredSim;
}

const DynamicGrapher = deferred(() => import('./DynamicGrapher'));
const Riemann = (props) => <DynamicGrapher initialMode="riemann" {...props} />;

export const SIMS = {
  rotation: deferred(() => import('./RotationalSimulator')),
  vector3d: deferred(() => import('./VectorSpace3D')),
  grapher: DynamicGrapher,
  riemann: Riemann,
  oscillator: deferred(() => import('./OscillatorSimulator')),
  network: deferred(() => import('./NetworkSimplex')),
  engine3d: deferred(() => import('./EngineSimulator')),
  gears3d: deferred(() => import('./GearSimulator')),
  truss3d: deferred(() => import('./TrussSimulator')),
};
