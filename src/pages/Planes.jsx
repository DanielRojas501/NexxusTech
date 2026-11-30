import PlansPanel from '@/components/monetization/PlansPanel';
import { SUBJECTS } from '@/data/subjects';

/** Planes de pago (Fase 4). Al volver de Stripe, CheckoutSuccess (en el layout) confirma el pago. */
export default function Planes() {
  const subject = new URLSearchParams(window.location.search).get('subject');
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <span className="text-xs uppercase tracking-widest text-dorado-300">Planes</span>
        <h1 className="text-3xl sm:text-4xl font-bold mt-2">Pasa el parcial de esta semana</h1>
        <p className="text-muted-foreground mt-2">
          Gratis tienes 3 fotos al día en "Me atoré", además de contenido, simulacros y simuladores. Tu primera foto activa
          14 días de Premium sin tarjeta.
        </p>
      </div>
      <section className="panel p-6">
        <PlansPanel subjectId={SUBJECTS.some((s) => s.id === subject) ? subject : undefined} />
      </section>
    </div>
  );
}
