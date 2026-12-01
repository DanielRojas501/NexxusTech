import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag } from 'lucide-react';
import { api } from '@/api/apiClient';
import { useAuth } from '@/lib/AuthContext';

/**
 * "¿Ves un error?" (Fase 7): dos clics, uno para abrir y otro para el motivo. `contentId` es el id de
 * src/lib/contentIds.ts (ejercicio, simulador o problema en vivo).
 */
export default function ReportError({ contentId }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState('idle'); // idle | sent | error

  if (state === 'sent') return <span className="text-[11px] text-verde-400">Gracias: lo revisamos.</span>;
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary">
        <Flag className="w-3 h-3" /> ¿Ves un error?
      </button>
    );
  }
  if (!user || user.is_guest) {
    return <span className="text-[11px] text-muted-foreground"><Link to="/login" className="underline">Inicia sesión</Link> para reportarlo.</span>;
  }
  const send = (reason) =>
    api.catedra.report({ target_type: 'exercise', target_id: contentId, reason }).then(() => setState('sent'), () => setState('error'));
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-[11px]">
      <button onClick={() => send('error_contenido')} className="rounded-md border border-border px-2 py-0.5 hover:border-primary">Error en el contenido</button>
      <button onClick={() => send('otro')} className="rounded-md border border-border px-2 py-0.5 hover:border-primary">Otro problema</button>
      {state === 'error' && <span className="text-destructive">No se pudo enviar. Revisa que tu correo esté confirmado.</span>}
    </span>
  );
}

/** "Revisado por Ing. X · nov 2026" (Fase 7). */
export function ReviewedBy({ review }) {
  if (!review) return null;
  const when = new Date(review.reviewed_at).toLocaleDateString('es-MX', { month: 'short', year: 'numeric', timeZone: 'America/Monterrey' });
  return <span className="text-[11px] text-verde-400">Revisado por {review.tutor_name} · {when}</span>;
}
