import { useEffect } from 'react';
import { useToast } from '@/components/ui/use-toast';
import { api } from '@/api/apiClient';

/**
 * Se monta en el layout: al volver de Stripe (?checkout=success&session_id=…)
 * verifica el pago con el backend. Con transferencia (SPEI) el acceso llega después, por webhook.
 */
export default function CheckoutSuccess() {
  const { toast } = useToast();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') !== 'success') return undefined;
    const sessionId = params.get('session_id');
    if (!sessionId) return undefined;

    let cancelled = false;
    (async () => {
      let res = null;
      try {
        res = await api.functions.invoke('verifyStripeSession', { session_id: sessionId });
      } catch {
        res = null;
      }
      if (cancelled) return;
      const TITLES = { pass: '¡Pase de Parcial activado!', semester: '¡Premium semestral activado!', booking: '¡Asesoría confirmada!' };
      const TEXTS = {
        pass: 'Ya tienes 15 fotos al día en tu materia durante 14 días.',
        semester: 'Ya tienes 20 fotos al día en las 3 materias hasta fin de semestre.',
        booking: 'El asesor recibió tu reserva. Revisa "Mis asesorías".',
      };
      toast(res?.ok
        ? { title: TITLES[res.kind] || '¡Pago confirmado!', description: TEXTS[res.kind] || '' }
        : res?.pending
          ? { title: 'Esperando tu transferencia', description: 'Usa la CLABE que te dio Stripe. Tu acceso se activa en cuanto llegue el depósito.' }
          : { title: 'Pago en revisión', description: 'La verificación del pago puede tardar unos minutos.' });
      const url = new URL(window.location.href);
      url.searchParams.delete('checkout');
      url.searchParams.delete('session_id');
      const clean = url.pathname + (url.searchParams.toString() ? `?${url.searchParams}` : '');
      setTimeout(() => {
        if (!cancelled) window.location.replace(clean);
      }, 1800);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}