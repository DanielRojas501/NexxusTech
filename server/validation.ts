import { z } from 'zod';
import {
  ALLOWED_BOOKING_HOURS,
  MAX_HOURLY_RATE_MXN,
  MIN_HOURLY_RATE_MXN,
} from './pricing.js';
import { LAUNCH_SUBJECT_IDS, TERM_PATTERN } from '../src/lib/launch.js';

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const emailSchema = z
  .string({ error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Ingresa un correo electrónico válido.');

// Se conserva el trim() previo para no bloquear a usuarios ya registrados.
export const passwordSchema = z
  .string({ error: 'Password is required.' })
  .trim()
  .min(8, 'La contraseña debe tener entre 8 y 128 caracteres.')
  .max(128, 'La contraseña debe tener entre 8 y 128 caracteres.');

/** Identificador aleatorio del navegador para el embudo (localStorage); no es un dato personal. */
const anonId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'anon_id inválido.');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  accept_terms: z.literal(true, {
    error: 'Debes aceptar el aviso de privacidad y los términos para crear tu cuenta.',
  }),
  anon_id: anonId.optional(), // liga las visitas anónimas de este navegador a la cuenta (Fase 5)
});
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().trim().min(1).max(128),
});
export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20).max(200),
  password: passwordSchema,
});
export const verifyEmailSchema = z.object({ token: z.string().trim().min(20).max(200) });

/**
 * PATCH /api/auth/me — LISTA BLANCA ESTRICTA.
 * Solo datos de perfil. XP, nivel, racha, créditos, suscripción, rol y is_tutor
 * son atributos del servidor y se modifican únicamente mediante reglas de negocio
 * (ver /functions/awardXp, Stripe, TutorProfile).
 */
export const profileUpdateSchema = z
  .object({ full_name: z.string().trim().min(1).max(80) })
  .strict();

// ---------------------------------------------------------------------------
// Pagos: el cliente solo indica QUÉ quiere comprar; precios y montos los fija el servidor.
// ---------------------------------------------------------------------------
export const checkoutSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pass'), subject_id: z.enum(LAUNCH_SUBJECT_IDS) }),
  z.object({ kind: z.literal('semester') }),
  z.object({ kind: z.literal('booking'), booking_id: z.string().trim().min(1).max(64) }),
]);
export const verifySessionSchema = z.object({
  session_id: z.string().trim().min(1).max(200).regex(/^cs_[A-Za-z0-9_]+$/, 'Sesión de pago inválida.'),
});

// ---------------------------------------------------------------------------
// Funciones de progresión
// ---------------------------------------------------------------------------
export const awardXpSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('exercise') }),
  z.object({ kind: z.literal('diagnostic') }),
  z.object({ kind: z.literal('daily') }),
  z.object({
    kind: z.literal('exam'),
    correct: z.number().int().min(0).max(200),
    total: z.number().int().min(1).max(200),
  }),
]);

// ---------------------------------------------------------------------------
// Entidades: cada esquema es una LISTA BLANCA. Todo campo no declarado
// (status, total_amount, verified, created_by_id, …) se descarta (.strip()).
// ---------------------------------------------------------------------------
const shortId = z.string().trim().min(1).max(64);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'Fecha inválida.');

const MAX_JSON_BYTES = 16_000;
const boundedJson = z
  .record(z.string(), z.unknown())
  .refine((value) => JSON.stringify(value).length <= MAX_JSON_BYTES, 'El objeto es demasiado grande.');
const percent = z.number().min(0).max(100);

const hoursSchema = z
  .number()
  .refine((value) => (ALLOWED_BOOKING_HOURS as readonly number[]).includes(value), 'Duración no permitida.');

export const bookingCreateSchema = z.object({
  tutor_id: shortId,
  subject: z.string().trim().max(64).optional(),
  date: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM).').optional(), // obligatoria con pago
  hours: hoursSchema.default(1),
  conversation_id: z.string().uuid().optional(), // la pista de "Me atoré" de la que viene la solicitud
});
export const bookingUpdateSchema = z.object({ date: isoDate }).partial();

const tutorFields = {
  full_name: z.string().trim().min(2).max(80),
  bio: z.string().trim().max(1000).default(''),
  credential: z.string().trim().max(200).optional(),
  subjects_offered: z.array(shortId).min(1).max(20),
  hourly_rate: z.number().min(MIN_HOURLY_RATE_MXN).max(MAX_HOURLY_RATE_MXN),
  photo_url: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((value) => /^https:\/\//i.test(value), 'La foto debe ser una URL https.')
    .optional(),
};
export const tutorCreateSchema = z.object(tutorFields);
export const tutorUpdateSchema = z.object(tutorFields).partial();

// ---------------------------------------------------------------------------
// Cátedra: formato de evaluación (Fase 2). Todo es cerrado (enums, números, fechas); el único
// texto es el nombre del profe, y no admite enlaces ni más de 6 palabras. Nada de opiniones.
// ---------------------------------------------------------------------------
const uuid = z.string().uuid('Identificador inválido.');
const launchSubject = z.enum(LAUNCH_SUBJECT_IDS, { error: 'Materia no disponible.' });
const term = z.string().regex(TERM_PATTERN, 'Semestre inválido (p. ej. 2027-1).');
const weight = z.number().int().min(0).max(100);

export const professorNameSchema = z
  .string()
  .trim()
  .min(3, 'Escribe el nombre del profe.')
  .max(80)
  .transform((value) => value.replace(/\s+/g, ' '))
  .refine((value) => /^\p{L}[\p{L} .'-]*$/u.test(value), 'Escribe solo el nombre del profe (letras, puntos y guiones).')
  .refine((value) => value.split(' ').length <= 6, 'Escribe solo el nombre del profe.')
  // Nada que parezca un enlace o dominio ("www.algo", "algo.com"); los títulos con punto ("M.C.", "Dr.") sí pasan.
  .refine((value) => !/\p{L}{3,}\.\p{L}/u.test(value), 'Escribe solo el nombre del profe, sin enlaces.');

export const evalFormatCreateSchema = z
  .object({
    subject_id: launchSubject,
    professor_id: uuid.optional(),
    professor_name: professorNameSchema.optional(),
    term,
    weight_exam: weight,
    weight_homework: weight,
    weight_project: weight,
    weight_other: weight,
    num_parciales: z.number().int().min(1).max(6),
    exam_type: z.enum(['abierto', 'opcion_multiple', 'mixto', 'oral', 'practico']),
    allows_formula_sheet: z.enum(['no', 'propio', 'del_profe']),
    allows_calculator: z.enum(['no', 'basica', 'cientifica', 'graficadora']),
    has_extraordinario: z.boolean().nullable().default(null),
    // Posición = número de parcial (null si no se conoce esa fecha).
    parcial_dates: z.array(isoDate.nullable()).max(6).default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (Boolean(data.professor_id) === Boolean(data.professor_name)) {
      ctx.addIssue({ code: 'custom', message: 'Elige un profe de la lista o escribe su nombre (solo uno de los dos).' });
    }
    if (data.weight_exam + data.weight_homework + data.weight_project + data.weight_other !== 100) {
      ctx.addIssue({ code: 'custom', message: 'Las ponderaciones deben sumar 100 %.' });
    }
    if (data.parcial_dates.length > data.num_parciales) {
      ctx.addIssue({ code: 'custom', message: 'Hay más fechas que parciales.' });
    }
    const known = data.parcial_dates.filter((d): d is string => d !== null);
    if (known.some((d, i) => i > 0 && d < known[i - 1])) {
      ctx.addIssue({ code: 'custom', message: 'Las fechas de los parciales deben ir en orden.' });
    }
  });

export const reportSchema = z
  .object({
    target_type: z.enum(['eval_format', 'professor', 'exercise', 'tutor_profile']),
    target_id: z.string().trim().min(1).max(64),
    reason: z.enum(['dato_falso', 'desactualizado', 'opinion_personal', 'datos_personales', 'error_contenido', 'otro']),
  })
  .strict();

export const moderationSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('eval_format'), id: uuid, action: z.enum(['approve', 'reject', 'withdraw']) }).strict(),
  z.object({ target: z.literal('professor'), id: uuid, action: z.enum(['approve', 'reject']) }).strict(),
  z.object({
    target: z.literal('reports'),
    target_type: z.enum(['eval_format', 'professor', 'exercise', 'tutor_profile']),
    target_id: z.string().trim().min(1).max(64),
    action: z.enum(['resolve', 'dismiss']),
  }).strict(),
]);

export const tutorCourseSchema = z
  .object({
    subject_id: launchSubject,
    professor_id: uuid.nullable().default(null),
    term_taken: term.nullable().default(null),
    grade: z.number().int().min(70).max(100).nullable().default(null),
  })
  .strict();

export const stuckQuerySchema = z.object({ subject_id: launchSubject, professor_id: uuid.optional() });
export const rateHintSchema = z.object({ conversation_id: uuid, helpful: z.boolean() }).strict();

export const courseSchema = z
  .object({ subject_id: launchSubject, professor_id: uuid.nullable(), term })
  .strict();

export const evalConfigCreateSchema = z.object({
  subject_id: shortId,
  mode: z.enum(['examen', 'proyectos', 'tradicional']),
});
export const evalConfigUpdateSchema = z.object({ mode: z.enum(['examen', 'proyectos', 'tradicional']) });

const progressFields = {
  subject_id: shortId,
  topic_id: shortId,
  exercises_completed: z.number().int().min(0).max(1000).default(0),
  mastery_percentage: percent.default(0),
  unlocked: z.boolean().default(true),
};
export const progressCreateSchema = z.object(progressFields);
export const progressUpdateSchema = z.object(progressFields).partial();

const examFields = {
  score_pct: percent,
  correct: z.number().int().min(0).max(500),
  total: z.number().int().min(1).max(500),
  duration_sec: z.number().min(0).max(86_400).optional(),
  detail: boundedJson.optional(),
};
export const examCreateSchema = z.object(examFields).refine((v) => v.correct <= v.total, 'correct no puede exceder total.');
export const examUpdateSchema = z.object(examFields).partial();

const diagnosticFields = {
  score_algebra: percent,
  score_trig: percent,
  score_geometry: percent,
  score_calculus: percent,
  score_physics: percent,
  detected_gaps: boundedJson,
  recommended_roadmap: boundedJson,
  correct: z.number().int().min(0).max(200),
  total: z.number().int().min(1).max(200),
};
export const diagnosticCreateSchema = z.object(diagnosticFields);
export const diagnosticUpdateSchema = z.object(diagnosticFields).partial();

export const feedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(3).max(1000),
  screen_name: z.string().trim().max(120).default(''),
});

export type EntityName =
  | 'Booking'
  | 'DiagnosticResult'
  | 'ExamResult'
  | 'SubjectEvalConfig'
  | 'TutorProfile'
  | 'UserProgress';

export const entityRules: Record<EntityName, { create: z.ZodTypeAny; update: z.ZodTypeAny }> = {
  Booking: { create: bookingCreateSchema, update: bookingUpdateSchema },
  DiagnosticResult: { create: diagnosticCreateSchema, update: diagnosticUpdateSchema },
  ExamResult: { create: examCreateSchema, update: examUpdateSchema },
  SubjectEvalConfig: { create: evalConfigCreateSchema, update: evalConfigUpdateSchema },
  TutorProfile: { create: tutorCreateSchema, update: tutorUpdateSchema },
  UserProgress: { create: progressCreateSchema, update: progressUpdateSchema },
};

export const isEntityName = (value: string): value is EntityName =>
  Object.prototype.hasOwnProperty.call(entityRules, value);

/** Mensaje legible a partir de un ZodError (primer problema). */
export function firstIssueMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Solicitud inválida.';
  if (issue.code === 'unrecognized_keys') {
    return `Campos no permitidos: ${issue.keys.join(', ')}.`;
  }
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return `${where}${issue.message}`;
}

// ---------------------------------------------------------------------------
// Fase 5: eventos del cliente, encuesta del parcial y acciones de admin
// ---------------------------------------------------------------------------
/**
 * Lo único que el cliente puede registrar: la visita. El resto (registro, foto, pista, 👍, escalado,
 * checkout y pago) lo escribe el servidor cuando pasa, así nadie infla el embudo.
 */
export const eventSchema = z.object({
  name: z.enum(['landing_view'], { error: 'Evento no permitido.' }),
  anon_id: anonId.optional(),
  ref: z.string().max(500).optional(), // ?ref= de la URL; fuera de REF_SOURCES se ignora sin rechazar la visita
}).strict();
/** De dónde llega una visita (decisión 3 de la Fase 7). */
export const REF_SOURCES = ['fb', 'wa', 'reto'] as const;

export const contentReviewSchema = z.object({ tutor_id: uuid }).strict();

export const surveySchema = z.object({
  subject_id: z.enum(LAUNCH_SUBJECT_IDS),
  term: z.string().regex(TERM_PATTERN),
  passed: z.boolean(),
}).strict();

export const adminTutorSchema = z.object({ verified: z.boolean().optional(), active: z.boolean().optional() })
  .strict()
  .refine((v) => v.verified !== undefined || v.active !== undefined, 'Nada que cambiar.');
export const adminCourseSchema = z.object({ verified: z.boolean() }).strict();
/** Toda acción de admin que mueve dinero exige volver a escribir la contraseña. */
export const adminPasswordSchema = z.object({ password: z.string().min(1).max(128) }).strict();
export const adminRefundSchema = z.object({
  type: z.enum(['purchase', 'booking']),
  id: uuid,
  password: z.string().min(1).max(128),
}).strict();
