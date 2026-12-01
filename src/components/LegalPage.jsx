import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { TERMS_VERSION } from '@/lib/legal';
import PublicFooter from '@/components/PublicFooter';

/** Marco común de las páginas legales: públicas, sin sesión y con el aviso de borrador mientras aplique. */
export default function LegalPage({ title, children }) {
  const draft = TERMS_VERSION.endsWith('borrador');
  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-3xl mx-auto px-5 py-10 sm:py-14">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Nexxus Tech
        </Link>
        <h1 className="mt-6 text-3xl sm:text-4xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Versión {TERMS_VERSION}</p>
        {draft && (
          <div role="note" className="mt-6 flex gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-200">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <p>
              <strong>Versión preliminar.</strong> Este texto todavía no ha sido revisado por un abogado y puede cambiar.
              Los datos entre corchetes están pendientes de completar.
            </p>
          </div>
        )}
        <div className="mt-8 space-y-6 text-[15px] leading-relaxed text-foreground/90 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-foreground [&_h2]:mt-10 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5">
          {children}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
