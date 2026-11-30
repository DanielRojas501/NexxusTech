import { api } from '@/api/apiClient';
import { isGuestSession } from './guestStore';
import { simulateProfeBot } from './profeBotSim';

/**
 * Pregunta a Profe Bot: IA real si el servidor la tiene; si no (invitado, sin ANTHROPIC_API_KEY → 503
 * o presupuesto diario agotado → `fallback`), responde el tutor simulado. `demo` indica cuál respondió.
 *
 * El historial lo guarda el servidor: aquí solo viaja `conversationId`. `history` se usa
 * únicamente para el tutor simulado, que corre en el navegador.
 * Cuota agotada (429) o correo sin verificar (403) no son errores: vuelven como `blocked`
 * con el mensaje del servidor para mostrarlo en el chat.
 */
export async function askProfeBot({ question, context = '', history = [], conversationId }) {
  const simulated = async () => {
    await new Promise((r) => setTimeout(r, 500 + Math.min(question.length * 12, 700))); // que se sienta pensado
    return { reply: simulateProfeBot({ question, context, history }), demo: true, conversationId };
  };
  if (isGuestSession()) return simulated();
  try {
    const res = await api.functions.invoke('profeBot', { question, context, conversation_id: conversationId });
    if (res.fallback) return simulated();
    return { reply: res.reply, demo: false, conversationId: res.conversation_id, remaining: res.remaining };
  } catch (e) {
    if (e?.status === 503) return simulated();
    if (e?.code === 'email_unverified' || e?.code === 'ai_quota') {
      return { reply: e.message, demo: false, conversationId, blocked: e.code };
    }
    throw e;
  }
}

/** Abre el Profe Bot flotante de la página y le manda una duda con contexto (p. ej. desde un ejercicio). */
export const openProfeBot = (question, context) =>
  window.dispatchEvent(new CustomEvent('profebot:ask', { detail: { question, context } }));
