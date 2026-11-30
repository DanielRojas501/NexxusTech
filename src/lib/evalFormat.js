// Etiquetas de los campos cerrados del formato de evaluación (Fase 2). Los valores son los mismos
// que acepta el servidor (server/validation.ts → evalFormatCreateSchema).
export const EXAM_TYPES = {
  abierto: 'Preguntas abiertas',
  opcion_multiple: 'Opción múltiple',
  mixto: 'Mixto',
  oral: 'Oral',
  practico: 'Práctico',
};
export const FORMULA_SHEET = { no: 'Sin formulario', propio: 'Formulario propio', del_profe: 'Formulario del profe' };
export const CALCULATOR = { no: 'Sin calculadora', basica: 'Calculadora básica', cientifica: 'Calculadora científica', graficadora: 'Graficadora' };
export const WEIGHTS = [
  { key: 'weight_exam', label: 'Exámenes', color: 'bg-primary' },
  { key: 'weight_homework', label: 'Tareas', color: 'bg-cyan-400' },
  { key: 'weight_project', label: 'Proyecto', color: 'bg-amber-400' },
  { key: 'weight_other', label: 'Otro', color: 'bg-slate-400' },
];
export const REPORT_REASONS = {
  dato_falso: 'Un dato es falso',
  desactualizado: 'Ya cambió este semestre',
  opinion_personal: 'Contiene una opinión sobre la persona',
  datos_personales: 'Expone datos personales',
  error_contenido: 'Error en el contenido',
  otro: 'Otro motivo',
};

/** "2027-1" → "Ene–Jun 2027". */
export const termLabel = (term) => {
  const [year, half] = String(term).split('-');
  return `${half === '1' ? 'Ene–Jun' : 'Ago–Dic'} ${year}`;
};

/** Próxima fecha de parcial (hoy o después), su número y los días que faltan, o null. Los huecos son null. */
export function nextParcial(dates, today) {
  const index = (dates || []).findIndex((d) => d && d >= today);
  if (index < 0) return null;
  const date = dates[index];
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return { date, days, index: index + 1 };
}
