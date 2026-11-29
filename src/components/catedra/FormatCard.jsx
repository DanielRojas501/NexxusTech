import { useState } from 'react';
import { CalendarDays, Calculator, Flag, FileText, ListChecks } from 'lucide-react';
import { api } from '@/api/apiClient';
import { CALCULATOR, EXAM_TYPES, FORMULA_SHEET, REPORT_REASONS, WEIGHTS, termLabel } from '@/lib/evalFormat';

/** Ficha de un formato de evaluación: solo hechos (ponderaciones, tipo de examen, fechas). */
export default function FormatCard({ format, canReport = false, showSubject = null }) {
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState('');

  const report = async (reason) => {
    try {
      await api.catedra.report({ target_type: 'eval_format', target_id: format.id, reason });
      setReported('Gracias: lo revisaremos.');
    } catch (e) {
      setReported(e.message || 'No se pudo enviar el reporte.');
    }
    setReporting(false);
  };

  return (
    <article className="panel p-5 space-y-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold leading-snug">{format.professor_name}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {showSubject ? `${showSubject} · ` : ''}{termLabel(format.term)} · {format.num_parciales} {format.num_parciales === 1 ? 'parcial' : 'parciales'}
          </p>
        </div>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          Actualizado {new Date(format.created_date).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}
        </span>
      </header>

      <div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
          {WEIGHTS.filter((w) => format[w.key] > 0).map((w) => (
            <div key={w.key} className={w.color} style={{ width: `${format[w.key]}%` }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {WEIGHTS.filter((w) => format[w.key] > 0).map((w) => (
            <li key={w.key} className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${w.color}`} /> {w.label} {format[w.key]} %
            </li>
          ))}
        </ul>
      </div>

      <ul className="grid grid-cols-2 gap-2 text-sm">
        <li className="flex items-center gap-2"><ListChecks className="w-4 h-4 text-primary shrink-0" />{EXAM_TYPES[format.exam_type]}</li>
        <li className="flex items-center gap-2"><FileText className="w-4 h-4 text-primary shrink-0" />{FORMULA_SHEET[format.allows_formula_sheet]}</li>
        <li className="flex items-center gap-2"><Calculator className="w-4 h-4 text-primary shrink-0" />{CALCULATOR[format.allows_calculator]}</li>
        <li className="flex items-center gap-2 text-muted-foreground">
          {format.has_extraordinario === null ? 'Extraordinario: sin dato' : format.has_extraordinario ? 'Hay extraordinario' : 'Sin extraordinario'}
        </li>
      </ul>

      {format.parcial_dates?.some(Boolean) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <CalendarDays className="w-4 h-4 text-muted-foreground" />
          {format.parcial_dates.map((d, i) => d && (
            <span key={i} className="rounded-full bg-secondary px-2 py-0.5 font-mono">
              P{i + 1}: {new Date(`${d}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}
            </span>
          ))}
        </div>
      )}

      {canReport && (
        <footer className="border-t border-border/60 pt-3 text-xs">
          {reported ? (
            <span className="text-muted-foreground">{reported}</span>
          ) : reporting ? (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(REPORT_REASONS).map(([id, label]) => (
                <button key={id} onClick={() => report(id)} className="rounded-full border border-border px-2.5 py-1 hover:border-destructive/60 hover:text-destructive">
                  {label}
                </button>
              ))}
              <button onClick={() => setReporting(false)} className="px-2 py-1 text-muted-foreground">Cancelar</button>
            </div>
          ) : (
            <button onClick={() => setReporting(true)} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-destructive">
              <Flag className="w-3.5 h-3.5" /> Reportar
            </button>
          )}
        </footer>
      )}
    </article>
  );
}
