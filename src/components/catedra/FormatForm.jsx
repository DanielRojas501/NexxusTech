import { useState } from 'react';
import { Send } from 'lucide-react';
import { api } from '@/api/apiClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { currentTerm } from '@/lib/launch';
import { CALCULATOR, EXAM_TYPES, FORMULA_SHEET, WEIGHTS, termLabel } from '@/lib/evalFormat';

const NEW_PROFESSOR = '__nuevo__';
const select = 'w-full h-10 rounded-lg border border-border bg-card px-3 text-sm';

/** Semestre actual y el siguiente, para no tener que escribir "2027-1" a mano. */
function termOptions() {
  const now = currentTerm();
  const [y, h] = now.split('-').map(Number);
  return [now, h === 1 ? `${y}-2` : `${y + 1}-1`];
}

/**
 * Captura de un formato de evaluación. Solo campos cerrados: no hay ningún campo de texto libre
 * salvo el nombre del profe cuando aún no está en la lista. Todo entra en revisión.
 */
export default function FormatForm({ subjectId, professors, onDone }) {
  const terms = termOptions();
  const [form, setForm] = useState({
    professor_id: professors[0]?.id ?? NEW_PROFESSOR,
    professor_name: '',
    term: terms[0],
    weight_exam: 70, weight_homework: 20, weight_project: 10, weight_other: 0,
    num_parciales: 3,
    exam_type: 'abierto',
    allows_formula_sheet: 'no',
    allows_calculator: 'cientifica',
    has_extraordinario: '',
    parcial_dates: [],
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const total = WEIGHTS.reduce((n, w) => n + Number(form[w.key] || 0), 0);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const isNew = form.professor_id === NEW_PROFESSOR;
      await api.catedra.createFormat({
        subject_id: subjectId,
        ...(isNew ? { professor_name: form.professor_name } : { professor_id: form.professor_id }),
        term: form.term,
        ...Object.fromEntries(WEIGHTS.map((w) => [w.key, Number(form[w.key] || 0)])),
        num_parciales: Number(form.num_parciales),
        exam_type: form.exam_type,
        allows_formula_sheet: form.allows_formula_sheet,
        allows_calculator: form.allows_calculator,
        has_extraordinario: form.has_extraordinario === '' ? null : form.has_extraordinario === 'si',
        // Cada fecha conserva su número de parcial; las que no se conocen van como null.
        parcial_dates: Array.from({ length: Number(form.num_parciales) }, (_, i) => form.parcial_dates[i] || null),
      });
      onDone();
    } catch (err) {
      setError(err.message || 'No se pudo guardar.');
    }
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="panel p-5 space-y-5">
      <div>
        <div className="font-semibold">Comparte el formato de evaluación de tu profe</div>
        <p className="text-xs text-muted-foreground mt-1">
          Solo datos de cómo evalúa, no opiniones. Lo revisamos antes de publicarlo y no se muestra quién lo capturó.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">Profe</span>
          <select className={select} value={form.professor_id} onChange={set('professor_id')}>
            {professors.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            <option value={NEW_PROFESSOR}>No está en la lista…</option>
          </select>
        </label>
        {form.professor_id === NEW_PROFESSOR && (
          <label className="space-y-1.5 text-sm">
            <span className="text-xs text-muted-foreground">Nombre del profe</span>
            <Input value={form.professor_name} onChange={set('professor_name')} placeholder="Ej. Ing. Ana López Ruiz" maxLength={80} required />
          </label>
        )}
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">Semestre</span>
          <select className={select} value={form.term} onChange={set('term')}>
            {terms.map((t) => <option key={t} value={t}>{termLabel(t)}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-xs text-muted-foreground">Ponderación (debe sumar 100 %)</legend>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {WEIGHTS.map((w) => (
            <label key={w.key} className="space-y-1 text-sm">
              <span className="text-xs">{w.label}</span>
              <Input type="number" min={0} max={100} step={1} value={form[w.key]} onChange={set(w.key)} required />
            </label>
          ))}
        </div>
        <p className={`text-xs ${total === 100 ? 'text-muted-foreground' : 'text-destructive'}`}>Suma: {total} %</p>
      </fieldset>

      <div className="grid sm:grid-cols-2 gap-4">
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">Número de parciales</span>
          <select className={select} value={form.num_parciales} onChange={set('num_parciales')}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">Tipo de examen</span>
          <select className={select} value={form.exam_type} onChange={set('exam_type')}>
            {Object.entries(EXAM_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">¿Permite formulario?</span>
          <select className={select} value={form.allows_formula_sheet} onChange={set('allows_formula_sheet')}>
            {Object.entries(FORMULA_SHEET).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">¿Permite calculadora?</span>
          <select className={select} value={form.allows_calculator} onChange={set('allows_calculator')}>
            {Object.entries(CALCULATOR).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="text-xs text-muted-foreground">¿Hay extraordinario?</span>
          <select className={select} value={form.has_extraordinario} onChange={set('has_extraordinario')}>
            <option value="">No sé</option>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-xs text-muted-foreground">Fechas de los parciales (opcional)</legend>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {Array.from({ length: Number(form.num_parciales) }, (_, i) => (
            <label key={i} className="space-y-1 text-sm">
              <span className="text-xs">Parcial {i + 1}</span>
              <Input
                type="date"
                value={form.parcial_dates[i] || ''}
                onChange={(e) => setForm((f) => {
                  const dates = [...f.parcial_dates];
                  dates[i] = e.target.value;
                  return { ...f, parcial_dates: dates };
                })}
              />
            </label>
          ))}
        </div>
      </fieldset>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || total !== 100}>
          <Send className="w-4 h-4 mr-1.5" /> {saving ? 'Enviando…' : 'Enviar a revisión'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(false)}>Cancelar</Button>
      </div>
    </form>
  );
}
