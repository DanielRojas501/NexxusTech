import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Loader2, Send, ThumbsDown, ThumbsUp, UserRound } from 'lucide-react';
import { api } from '@/api/apiClient';
import { useAuth } from '@/lib/AuthContext';
import { askProfeBot } from '@/lib/askProfeBot';
import { SUBJECTS } from '@/data/subjects';
import { currentTerm } from '@/lib/launch';
import { Button } from '@/components/ui/button';
import PlansPanel from '@/components/monetization/PlansPanel';

const MAX_SIDE = 1568; // lado mayor que lee el modelo sin reescalar (≈ 1,600 tokens por foto)

/** Reduce la foto en el navegador: menos datos en 4G y la imagen original nunca sale del celular. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo procesar la foto.'))), 'image/jpeg', 0.8));
}

/**
 * Loop principal (Fase 3): foto del ejercicio → pista del paso donde fallaste → seguir preguntando
 * o hablar con un asesor que llevó la materia con tu profe.
 */
export default function StuckPanel({ initialSubject }) {
  const { user } = useAuth();
  const registered = user && !user.is_guest;
  const [subject, setSubject] = useState(SUBJECTS.some((s) => s.id === initialSubject) ? initialSubject : SUBJECTS[0].id);
  const [professorId, setProfessorId] = useState(null);
  const [state, setState] = useState('idle'); // idle | uploading | done
  const [error, setError] = useState('');
  const [paywall, setPaywall] = useState(false); // se acabaron las fotos del día: ofrecer el Pase de esta materia
  const [result, setResult] = useState(null);
  const [rated, setRated] = useState(null);
  const [followUps, setFollowUps] = useState([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const input = useRef(null);

  // El profe de "mi parcial" para esta materia, para escalar con el asesor correcto.
  useEffect(() => {
    if (!registered) return;
    api.catedra.myCourses(currentTerm())
      .then((courses) => setProfessorId(courses.find((c) => c.subject_id === subject)?.professor_id ?? null))
      .catch(() => setProfessorId(null));
  }, [registered, subject]);

  const upload = async (file) => {
    if (!file) return;
    setError('');
    setPaywall(false);
    setState('uploading');
    setResult(null);
    setRated(null);
    setFollowUps([]);
    try {
      const blob = await shrink(file);
      setResult(await api.stuck.upload(blob, { subjectId: subject, professorId }));
      setState('done');
    } catch (e) {
      setError(e.message || 'No se pudo analizar la foto.');
      setPaywall(e.code === 'ai_photo_quota');
      setState('idle');
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const rate = async (helpful) => {
    setRated(helpful);
    api.stuck.rate(result.conversation_id, helpful).catch(() => {});
  };

  const follow = async (e) => {
    e.preventDefault();
    const text = question.trim();
    if (text.length < 3 || asking) return;
    setQuestion('');
    setAsking(true);
    setFollowUps((f) => [...f, { role: 'user', text }]);
    try {
      const res = await askProfeBot({ question: text, conversationId: result.conversation_id });
      setFollowUps((f) => [...f, { role: 'bot', text: res.reply }]);
    } catch {
      setFollowUps((f) => [...f, { role: 'bot', text: 'Hubo un problema de conexión. Inténtalo otra vez.' }]);
    }
    setAsking(false);
  };

  if (!registered) {
    return (
      <div className="panel p-6 flex flex-col sm:flex-row sm:items-center gap-4">
        <Camera className="w-8 h-8 text-primary shrink-0" />
        <div className="flex-1">
          <div className="font-semibold">¿Te atoraste? Sube la foto de tu ejercicio</div>
          <p className="text-sm text-muted-foreground">Te decimos en qué paso te equivocaste, sin darte la respuesta. Necesitas una cuenta gratis.</p>
        </div>
        <Link to="/register"><Button>Crear cuenta</Button></Link>
      </div>
    );
  }

  const asesoresUrl = `/asesores?subject=${subject}${professorId ? `&professor=${professorId}` : ''}${result ? `&conversation=${result.conversation_id}` : ''}`;

  return (
    <section className="panel p-6 space-y-5">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><Camera className="w-5 h-5 text-primary" /> Me atoré</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Sube la foto de tu ejercicio tal cual lo tienes en el cuaderno. Te decimos en qué paso te equivocaste, sin darte la respuesta.
          La foto no se guarda.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Materia" value={subject} onChange={(e) => setSubject(e.target.value)} className="h-10 rounded-lg border border-border bg-card px-3 text-sm">
          {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        <Button onClick={() => input.current?.click()} disabled={state === 'uploading'} className="gap-2">
          {state === 'uploading' ? <><Loader2 className="w-4 h-4 animate-spin" /> Revisando tu ejercicio…</> : <><Camera className="w-4 h-4" /> {result ? 'Subir otra foto' : 'Tomar o subir foto'}</>}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {paywall && (
        <div className="rounded-xl border border-border p-4 space-y-3">
          <div className="font-semibold">¿Tu parcial es esta semana? No te quedes atorado hasta mañana.</div>
          <PlansPanel key={subject} subjectId={subject} compact />
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 space-y-2">
            {result.failed_step && <div className="text-xs font-mono uppercase tracking-widest text-primary">Revisa tu paso {result.failed_step}</div>}
            <p className="leading-relaxed">{result.hint}</p>
            <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
              ¿Te sirvió?
              <button aria-label="Sí me sirvió" onClick={() => rate(true)} className={`p-1.5 rounded-lg ${rated === true ? 'bg-verde-500/20 text-verde-400' : 'hover:bg-secondary'}`}><ThumbsUp className="w-4 h-4" /></button>
              <button aria-label="No me sirvió" onClick={() => rate(false)} className={`p-1.5 rounded-lg ${rated === false ? 'bg-destructive/20 text-destructive' : 'hover:bg-secondary'}`}><ThumbsDown className="w-4 h-4" /></button>
              {typeof result.remaining === 'number' && (
                <span className="ml-auto">Te quedan {result.remaining} fotos hoy · <Link to={`/planes?subject=${subject}`} className="underline">Planes</Link></span>
              )}
            </div>
          </div>

          {followUps.map((m, i) => (
            <div key={i} className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${m.role === 'user' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-secondary'}`}>{m.text}</div>
          ))}
          <form onSubmit={follow} className="flex gap-2">
            <input value={question} onChange={(e) => setQuestion(e.target.value)} disabled={asking} placeholder="¿Sigues atorado? Pregunta sobre ese paso…" aria-label="Pregunta de seguimiento"
              className="flex-1 rounded-lg bg-card border border-border px-3 py-2 text-sm focus:outline-none focus:border-primary" />
            <Button type="submit" size="icon" disabled={asking} aria-label="Enviar"><Send className="w-4 h-4" /></Button>
          </form>

          <Link to={asesoresUrl} className="flex items-center gap-3 rounded-xl border border-border p-4 hover:border-primary/50 transition-colors">
            <UserRound className="w-5 h-5 text-primary shrink-0" />
            <span className="text-sm">
              <span className="font-semibold block">¿No basta? Habla con un asesor</span>
              <span className="text-muted-foreground">Alguien que ya llevó esta materia{professorId ? ' con tu profe' : ''}.</span>
            </span>
          </Link>
        </div>
      )}
    </section>
  );
}
