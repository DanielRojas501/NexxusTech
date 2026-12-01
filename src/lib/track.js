// @ts-check
import { anonId, apiUrl, getAccessToken } from '@/api/apiClient';

/**
 * Evento del embudo (Fase 5). El servidor solo acepta los que el cliente puede afirmar (la visita);
 * registro, foto, pista, 👍, escalado, checkout y pago los escribe el servidor. Nunca falla en voz alta.
 * @param {'landing_view'} name
 */
export function track(name) {
  try {
    const token = getAccessToken();
    // keepalive: sobrevive a que la persona cambie de página, como sendBeacon, pero admite JSON y CORS.
    void fetch(apiUrl('/events'), {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      // ?ref= (fb, wa, reto): de dónde llegó la visita. El servidor ignora cualquier otro valor.
      body: JSON.stringify({ name, anon_id: anonId(), ref: new URLSearchParams(window.location.search).get('ref')?.slice(0, 40) || undefined }),
    }).catch(() => {});
  } catch {
    // sin localStorage o sin red: el embudo no es motivo para romper la página
  }
}
