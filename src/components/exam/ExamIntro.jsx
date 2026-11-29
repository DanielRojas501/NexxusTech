import { useState } from 'react';
import { Timer, Calculator, BookMarked, ChartPie, Play } from 'lucide-react';
import Pills from '@/components/sims/Pills';
import { SUBJECTS } from '@/data/subjects';
import { CALCULATOR, EXAM_TYPES, FORMULA_SHEET } from '@/lib/evalFormat';

const FEATURES = [
  { icon: Timer, text: 'Cuenta regresiva real; se entrega sola al terminar el tiempo' },
  { icon: Calculator, text: 'Calculadora científica flotante y arrastrable' },
  { icon: BookMarked, text: 'Formulario desplegable siempre a la mano' },
  { icon: ChartPie, text: 'Revisión de cada reactivo al finalizar' },
];

export default function ExamIntro({ onStart, formatFor = () => null }) {
  const [minutes, setMinutes] = useState('25');
  const [count, setCount] = useState('8');
  const [subject, setSubject] = useState(SUBJECTS[0].name);
  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div className="text-center">
        <span className="text-xs uppercase tracking-widest text-primary">Modo examen</span>
        <h1 className="text-3xl sm:text-5xl font-bold mt-3">Simulacro de parcial</h1>
        <p className="text-muted-foreground mt-3">Elige tu materia. Los valores cambian en cada intento: nunca verás el mismo examen dos veces.</p>
      </div>
      <div className="panel p-6 sm:p-8 space-y-6">
        <div className="space-y-2"><div className="text-xs text-muted-foreground">Materia</div><Pills options={SUBJECTS.map((s) => ({ id: s.name, label: s.name }))} value={subject} onChange={setSubject} /></div>
        {formatFor(subject) && (
          <p className="rounded-lg bg-primary/10 px-3 py-2 text-sm">
            Con las condiciones de {formatFor(subject).professor_name}: {EXAM_TYPES[formatFor(subject).exam_type].toLowerCase()},{' '}
            {FORMULA_SHEET[formatFor(subject).allows_formula_sheet].toLowerCase()} y {CALCULATOR[formatFor(subject).allows_calculator].toLowerCase()}.
          </p>
        )}
        <div className="grid sm:grid-cols-2 gap-6">
          <div className="space-y-2"><div className="text-xs text-muted-foreground">Duración</div><Pills options={['15', '25', '40'].map((m) => ({ id: m, label: `${m} min` }))} value={minutes} onChange={setMinutes} /></div>
          <div className="space-y-2"><div className="text-xs text-muted-foreground">Reactivos</div><Pills options={['6', '8', '10'].map((m) => ({ id: m, label: m }))} value={count} onChange={setCount} /></div>
        </div>
        <ul className="grid sm:grid-cols-2 gap-3">
          {FEATURES.map((f) => <li key={f.text} className="flex gap-3 text-sm text-muted-foreground"><f.icon className="w-4 h-4 shrink-0 text-primary mt-0.5" />{f.text}</li>)}
        </ul>
        <button onClick={() => onStart(Number(minutes), Number(count), subject)} className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-gradient-to-r from-guinda-800 to-dorado-500 text-guinda-50 dark:text-guinda-950 font-semibold hover:brightness-110 transition">
          <Play className="w-4 h-4" /> Comenzar examen
        </button>
      </div>
    </div>
  );
}