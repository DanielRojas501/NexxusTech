import { useEffect, useRef, useState } from 'react';
import { Bot, X, Send } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '@/api/apiClient';
import { askProfeBot } from '@/lib/askProfeBot';
import { getSimContextSummary } from '@/lib/simState';

export default function ProfeBot({ context = '', defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const [extraCtx, setExtraCtx] = useState('');
  // Ref y no estado: al cambiar de ejercicio se reinicia y se pregunta en el mismo tick (ver onAsk).
  const conversationRef = useRef();
  const [remaining, setRemaining] = useState(null);
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState('');
  const scroller = useRef(null);

  const send = async (text = q, askCtx = extraCtx) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ('');
    setBusy(true);
    const history = msgs.slice(-6).map((m) => `${m.role === 'user' ? 'Alumno' : 'Profe Bot'}: ${m.text}`);
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    try {
      const simCtx = getSimContextSummary();
      const fullCtx = [context, askCtx, simCtx && `SIMULACIONES ACTIVAS (valores actuales de los sliders): ${simCtx}`].filter(Boolean).join(' · ');
      const res = await askProfeBot({ question, context: fullCtx, history, conversationId: conversationRef.current });
      setDemo(res.demo);
      conversationRef.current = res.conversationId;
      if (typeof res.remaining === 'number') setRemaining(res.remaining);
      setUnverified(res.blocked === 'email_unverified');
      setMsgs((m) => [...m, { role: 'bot', text: res.reply || 'Intenta de nuevo en un momento.' }]);
    } catch {
      setMsgs((m) => [...m, { role: 'bot', text: 'Hubo un problema de conexión. Inténtalo otra vez.' }]);
    }
    setBusy(false);
  };

  // Un ejercicio puede abrir Profe Bot con su enunciado y pista (ver openProfeBot).
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const onAsk = (e) => {
      setOpen(true);
      setExtraCtx(e.detail.context || '');
      conversationRef.current = undefined; // otro ejercicio: conversación nueva
      sendRef.current(e.detail.question, e.detail.context || '');
    };
    window.addEventListener('profebot:ask', onAsk);
    return () => window.removeEventListener('profebot:ask', onAsk);
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, busy]);

  return (
    <>
      <motion.button onClick={() => setOpen((v) => !v)} whileTap={{ scale: 0.92 }}
        className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full bg-gradient-to-r from-guinda-800 to-dorado-500 text-guinda-50 dark:text-guinda-950 pl-3 pr-4 py-2.5 font-medium text-sm shadow-lg shadow-dorado-500/25">
        <Bot className="w-5 h-5" /> Profe Bot
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div drag dragMomentum={false} initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.97 }}
            className="fixed bottom-20 left-4 z-50 w-[min(92vw,340px)] rounded-2xl border border-border bg-popover/95 backdrop-blur-xl shadow-2xl shadow-black/50 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border/60 cursor-grab active:cursor-grabbing">
              <span className="flex items-center gap-2 text-sm font-medium">
                <Bot className="w-4 h-4 text-primary" /> Profe Bot · tutor socrático
                {demo && <span title="Respuestas guiadas sin IA. Se activa la IA al configurar ANTHROPIC_API_KEY en el servidor." className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">modo demo</span>}
              </span>
              <button onClick={() => setOpen(false)} className="p-1 rounded text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
            </div>
            <div ref={scroller} className="h-[300px] overflow-y-auto p-4 space-y-3" onPointerDownCapture={(e) => e.stopPropagation()}>
              {msgs.length === 0 && (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Pregúntame lo que quieras del ejercicio. No te daré la respuesta: te haré las preguntas correctas para que la encuentres tú.
                </p>
              )}
              {msgs.map((m, i) => (
                <div key={i} className={`max-w-[85%] rounded-xl px-3 py-2 text-sm leading-relaxed ${m.role === 'user' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-secondary text-foreground'}`}>
                  {m.text}
                </div>
              ))}
              {unverified && (
                <button onClick={async () => {
                  try {
                    const r = await api.auth.sendVerification();
                    setResent(r.verified ? 'Tu correo ya está confirmado: vuelve a preguntar.' : 'Te enviamos un enlace nuevo.');
                  } catch (err) {
                    setResent(err.message || 'No se pudo enviar el correo.');
                  }
                }} className="text-xs text-primary underline">
                  {resent || 'Reenviar el correo de confirmación'}
                </button>
              )}
              {busy && <div className="flex gap-1 px-2"><span className="w-2 h-2 rounded-full bg-muted-foreground animate-bounce" /><span className="w-2 h-2 rounded-full bg-muted-foreground animate-bounce [animation-delay:0.15s]" /><span className="w-2 h-2 rounded-full bg-muted-foreground animate-bounce [animation-delay:0.3s]" /></div>}
            </div>
            {remaining !== null && !demo && (
              <p className="px-4 pt-2 text-[11px] text-muted-foreground">Te quedan {remaining} preguntas hoy.</p>
            )}
            <div className="flex gap-2 p-3 border-t border-border/60" onPointerDownCapture={(e) => e.stopPropagation()}>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="¿No sabes por dónde empezar?" disabled={busy} aria-label="Escribe tu duda para Profe Bot"
                className="flex-1 rounded-lg bg-slate-950/70 border border-border px-3 py-2 text-sm focus:outline-none focus:border-primary disabled:opacity-50" />
              <button onClick={() => send()} disabled={busy} aria-label="Enviar" className="p-2.5 rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send className="w-4 h-4" /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}