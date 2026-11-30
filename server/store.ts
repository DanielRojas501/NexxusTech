import { createHash } from 'node:crypto';
import { columns, db, type Query, type Row } from './db.js';
import { config } from './config.js';
import {
  AI_CALL_COST_CENTS,
  DAILY_XP_CAP,
  AI_PHOTO_COST_CENTS,
  MAX_HOURLY_RATE_MXN,
  MIN_HOURLY_RATE_MXN,
  FULL_REFUND_NOTICE_MS,
  LATE_CANCEL_REFUND_RATE,
  PAYOUT_HOLD_MS,
  levelFromXp,
  priceBooking,
} from './pricing.js';
import { passWindow, planFor, quotaFor, trialWindow, type Plan, type PlanPurchase } from './entitlements.js';
import { CONTENT } from '../src/lib/contentIds.js';
import { localDay, recordActivity, shiftDays, type StreakState } from '../src/lib/streakRules.js';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------
export interface RecordData {
  id: string;
  created_by_id?: string | null;
  created_by_name?: string | null;
  created_date?: string;
  updated_date?: string;
  [key: string]: unknown;
}

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: string;
  is_tutor: boolean;
  xp_points: number;
  level: number;
  streak_days: number;
  last_active_date: string | null;
  best_streak: number;
  streak_freezes: number;
  active_days: string[];
  frozen_days: string[];
  /** Último día (Saltillo) en que resolvió el reto diario. */
  daily_challenge_date: string | null;
  diagnostics_completed: boolean;
  diagnostic_result: unknown;
  terms_accepted_at: string | null;
  terms_version: string | null;
  /** Contadores internos de reglas de negocio (no editables por el cliente). */
  xp_today: number;
  xp_today_date: string | null;
  xp_diagnostic_awarded: boolean;
  /** Versión de credenciales: al cambiar la contraseña se incrementa y revoca todos los JWT previos. */
  token_version: number;
  stripe_customer_id: string | null;
  stripe_event_at: number | null;
  email_verified_at: string | null;
  ai_calls_today: number;
  ai_calls_date: string | null;
  ai_photos_today: number;
  ai_photos_date: string | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  created_date: string;
  updated_date: string;
}

export function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/** "Hoy" en Saltillo: XP diario, créditos 3D, racha y reto diario cambian a medianoche local. */
export const localToday = (): string => localDay();

// ---------------------------------------------------------------------------
// Persistencia (PostgreSQL; ver db.ts y migrations/)
//   Las reglas que leen y luego escriben (XP, créditos, reservas, pagos) corren en
//   una transacción con SELECT … FOR UPDATE: dos peticiones simultáneas no se pisan.
// ---------------------------------------------------------------------------
const TABLES: Record<string, string> = {
  Booking: 'bookings',
  DiagnosticResult: 'diagnostic_results',
  ExamResult: 'exam_results',
  SubjectEvalConfig: 'subject_eval_configs',
  TutorProfile: 'tutor_profiles',
  UserProgress: 'user_progress',
  GuestFeedback: 'guest_feedback',
};
const clientEntities = new Set(Object.keys(TABLES).filter((e) => e !== 'GuestFeedback'));
const publicReadEntities = new Set(['TutorProfile']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function tableOf(entity: string, allowed: Set<string> = clientEntities): string {
  if (!allowed.has(entity)) throw httpError(404, 'Unknown entity');
  return TABLES[entity];
}
const columnType = (table: string, column: string) => columns.get(table)?.get(column);
/** jsonb se manda como texto: así `pg` no convierte un arreglo JSON en arreglo de Postgres. */
const encode = (table: string, column: string, value: unknown) =>
  columnType(table, column) === 'jsonb' && value != null ? JSON.stringify(value) : value;

/** UPDATE con solo las columnas indicadas; los nombres vienen de listas blancas, nunca del cliente. */
async function updateColumns(q: Query, table: string, id: string, fields: Record<string, unknown>): Promise<Row> {
  const keys = Object.keys(fields);
  const sets = keys.map((key, i) => `"${key}" = $${i + 2}`);
  const [row] = await q(
    `UPDATE ${table} SET ${[...sets, 'updated_date = now()'].join(', ')} WHERE id = $1 RETURNING *`,
    [id, ...keys.map((key) => encode(table, key, fields[key]))],
  );
  return row;
}

async function lockUser(q: Query, userId: string): Promise<UserRecord | undefined> {
  if (!UUID.test(userId)) return undefined;
  const [user] = await q('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return user as UserRecord | undefined;
}

// ---------------------------------------------------------------------------
// Usuarios
// ---------------------------------------------------------------------------
export function publicUser(user: UserRecord) {
  const {
    password_hash: _passwordHash,
    xp_today: _xpToday,
    xp_today_date: _xpTodayDate,
    xp_diagnostic_awarded: _xpDiag,
    token_version: _tokenVersion,
    stripe_customer_id: _customer,
    stripe_event_at: _eventAt,
    ai_calls_today: _aiCalls,
    ai_calls_date: _aiDate,
    ai_photos_today: _aiPhotos,
    ai_photos_date: _aiPhotosDate,
    ...safeUser
  } = user;
  return safeUser;
}

const firstUser = async (sql: string, params: unknown[]) =>
  (await db.query(sql, params))[0] as UserRecord | undefined;

export const findUserByEmail = (email: string) => firstUser('SELECT * FROM users WHERE email = $1', [email]);
export const findUserById = async (id: string) =>
  UUID.test(id) ? firstUser('SELECT * FROM users WHERE id = $1', [id]) : undefined;
export const findUserByStripeCustomer = (customerId: string) =>
  firstUser('SELECT * FROM users WHERE stripe_customer_id = $1', [customerId]);

/** `termsVersion`: versión del aviso y los términos que la persona aceptó al registrarse. */
export async function createUser(email: string, passwordHash: string, termsVersion: string): Promise<UserRecord> {
  const user = await firstUser(
    // full_name vacío: la parte local del correo suele ser la matrícula y no debe publicarse.
    `INSERT INTO users (email, password_hash, full_name, terms_accepted_at, terms_version)
     VALUES ($1, $2, '', now(), $3)
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [email, passwordHash, termsVersion],
  );
  if (!user) throw httpError(409, 'Ya existe una cuenta con ese correo.');
  return user;
}

/** Único camino del cliente para editar su perfil: solo datos cosméticos. */
export const updateOwnProfile = (id: string, updates: { full_name: string }) =>
  UUID.test(id)
    ? firstUser('UPDATE users SET full_name = $2, updated_date = now() WHERE id = $1 RETURNING *', [id, updates.full_name])
    : Promise.resolve(undefined);

export async function updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
  // token_version + 1 revoca todas las sesiones emitidas antes del cambio.
  const user = await firstUser(
    'UPDATE users SET password_hash = $2, token_version = token_version + 1, updated_date = now() WHERE id = $1 RETURNING id',
    [userId, passwordHash],
  );
  if (!user) throw new Error('User not found');
}

// ---- Reglas de negocio que el servidor posee (XP y racha) ------------------
/**
 * Otorga XP y registra el día de estudio en la racha. Es el único lugar donde se
 * mueve la racha: abrir la app no cuenta, resolver algo sí (aunque ya se llegó al tope de XP).
 */
export function awardXp(
  userId: string,
  amount: number,
  today: string,
  once?: 'diagnostic' | 'daily',
): Promise<{ xp_points: number; level: number; awarded: number; streak_days: number } | null> {
  return db.tx(async (q) => {
    const user = await lockUser(q, userId);
    if (!user) return null;

    // Solo los campos de racha: recordActivity puede devolver el mismo objeto que recibe.
    const { streak_days, best_streak, streak_freezes, last_active_date, active_days, frozen_days } =
      recordActivity(user as StreakState, today);
    const streak = { streak_days, best_streak, streak_freezes, last_active_date, active_days, frozen_days };
    const alreadyClaimed =
      (once === 'diagnostic' && user.xp_diagnostic_awarded) || (once === 'daily' && user.daily_challenge_date === today);
    const xpToday = user.xp_today_date === today ? user.xp_today : 0;
    const awarded = alreadyClaimed ? 0 : Math.max(0, Math.min(Math.floor(amount), DAILY_XP_CAP - xpToday));
    const xp = user.xp_points + awarded;
    const saved = await updateColumns(q, 'users', user.id, {
      ...streak,
      xp_today: xpToday + awarded,
      xp_today_date: today,
      xp_points: xp,
      level: levelFromXp(xp),
      ...(once === 'diagnostic' && { xp_diagnostic_awarded: true }),
      ...(once === 'daily' && { daily_challenge_date: today }),
    });
    return { xp_points: saved.xp_points, level: saved.level, awarded, streak_days: saved.streak_days };
  });
}

// ---- Webhook de Stripe: idempotencia por event.id (B-3) --------------------
/**
 * Reclama el evento con un INSERT atómico: de dos entregas simultáneas solo una lo procesa. Si el
 * proceso falla, releaseStripeEvent borra el reclamo para que el reintento de Stripe lo vuelva a hacer.
 */
export async function claimStripeEvent(eventId: string): Promise<boolean> {
  return (await db.query('INSERT INTO stripe_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id', [eventId])).length > 0;
}
export async function releaseStripeEvent(eventId: string): Promise<void> {
  await db.query('DELETE FROM stripe_events WHERE event_id = $1', [eventId]);
}
/** Guarda el Customer solo si no había uno; devuelve el que quedó. */
export async function saveStripeCustomer(userId: string, customerId: string): Promise<string> {
  const [row] = await db.query(
    'UPDATE users SET stripe_customer_id = coalesce(stripe_customer_id, $2), updated_date = now() WHERE id = $1 RETURNING stripe_customer_id',
    [userId, customerId],
  );
  return row.stripe_customer_id;
}
// ---- Tokens de restablecimiento -------------------------------------------
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function savePasswordResetToken(token: string, userId: string, expiresAt: number): Promise<void> {
  return db.tx(async (q) => {
    await q('DELETE FROM password_reset_tokens WHERE user_id = $1 OR expires_at < now()', [userId]);
    await q('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
      hashToken(token),
      userId,
      new Date(expiresAt).toISOString(),
    ]);
  });
}

export async function consumePasswordResetToken(token: string): Promise<UserRecord | null> {
  const [record] = await db.query('DELETE FROM password_reset_tokens WHERE token_hash = $1 RETURNING *', [
    hashToken(token),
  ]);
  if (!record || Date.parse(record.expires_at) < Date.now()) return null;
  return (await findUserById(record.user_id)) ?? null;
}

// ---- Verificación de correo ------------------------------------------------
export function saveEmailVerificationToken(token: string, userId: string, expiresAt: number): Promise<void> {
  return db.tx(async (q) => {
    await q('DELETE FROM email_verification_tokens WHERE user_id = $1 OR expires_at < now()', [userId]);
    await q('INSERT INTO email_verification_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
      hashToken(token),
      userId,
      new Date(expiresAt).toISOString(),
    ]);
  });
}

/** Marca el correo como verificado. Devuelve false si el token no existe o venció. */
export function consumeEmailVerificationToken(token: string): Promise<boolean> {
  return db.tx(async (q) => {
    const [record] = await q('DELETE FROM email_verification_tokens WHERE token_hash = $1 RETURNING *', [hashToken(token)]);
    if (!record || Date.parse(record.expires_at) < Date.now()) return false;
    await q('UPDATE users SET email_verified_at = coalesce(email_verified_at, now()), updated_date = now() WHERE id = $1', [
      record.user_id,
    ]);
    return true;
  });
}

// ---- Profe Bot: cuota diaria por usuario y tope global de gasto (A-3) ------
export type AiCallResult =
  | { ok: true; remaining: number; plan: Plan }
  | { ok: false; reason: 'no_user' | 'unverified' | 'quota' | 'budget' };

/**
 * Reserva una llamada a la IA ANTES de llamar al proveedor. Bloquea la fila del usuario
 * (igual que awardXp), así que la cuota se respeta entre peticiones simultáneas
 * y entre instancias. El tope global se cuenta en ai_usage_daily.
 */
export type AiKind = 'text' | 'photo';
const AI_KINDS = {
  text: { today: 'ai_calls_today', date: 'ai_calls_date', quota: 'texts', cost: AI_CALL_COST_CENTS },
  photo: { today: 'ai_photos_today', date: 'ai_photos_date', quota: 'photos', cost: AI_PHOTO_COST_CENTS },
} as const;

const activePurchases = async (q: Query, userId: string) =>
  (await q("SELECT kind, subject_id, status, starts_at, ends_at FROM purchases WHERE user_id = $1 AND status = 'active' AND ends_at > now()", [
    userId,
  ])) as PlanPurchase[];

/**
 * `subjectId`: la materia de la foto (el Pase vale solo en la suya). La primera foto de una cuenta
 * verificada sin plan de pago arranca el trial de 14 días, una sola vez.
 */
export function consumeAiCall(userId: string, today: string, kind: AiKind = 'text', subjectId: string | null = null): Promise<AiCallResult> {
  const k = AI_KINDS[kind];
  return db.tx(async (q) => {
    let user = await lockUser(q, userId);
    if (!user) return { ok: false, reason: 'no_user' };
    if (!user.email_verified_at) return { ok: false, reason: 'unverified' };
    const purchases = await activePurchases(q, user.id);
    let plan = planFor(user, purchases, subjectId);
    if (kind === 'photo' && plan === 'free' && !user.trial_started_at) {
      const trial = trialWindow();
      user = { ...user, trial_started_at: trial.starts.toISOString(), trial_ends_at: trial.ends.toISOString() };
      await updateColumns(q, 'users', user.id, { trial_started_at: user.trial_started_at, trial_ends_at: user.trial_ends_at });
      plan = planFor(user, purchases, subjectId);
    }
    // ponytail: un solo contador de fotos al día; el límite cambia según el plan de la materia de cada foto.
    const limit = quotaFor(plan)[k.quota];
    const used = user[k.date] === today ? user[k.today] : 0;
    if (used >= limit) return { ok: false, reason: 'quota' };
    // El UPSERT también bloquea la fila del día: el tope global no se rebasa con usuarios en paralelo.
    const [day] = await q(
      'INSERT INTO ai_usage_daily (day) VALUES ($1) ON CONFLICT (day) DO UPDATE SET day = EXCLUDED.day RETURNING cost_cents',
      [today],
    );
    if (day.cost_cents + k.cost > config.ai.dailyBudgetCents) return { ok: false, reason: 'budget' };
    await q('UPDATE ai_usage_daily SET calls = calls + 1, cost_cents = cost_cents + $2 WHERE day = $1', [today, k.cost]);
    await updateColumns(q, 'users', user.id, { [k.today]: used + 1, [k.date]: today });
    return { ok: true, remaining: limit - used - 1, plan };
  });
}

/** Devuelve la llamada reservada si el proveedor falló: una caída suya no le cuesta cuota al alumno. */
export async function refundAiCall(
  userId: string,
  today: string,
  kind: AiKind = 'text',
  { budget = true }: { budget?: boolean } = {},
): Promise<void> {
  const k = AI_KINDS[kind];
  await db.tx(async (q) => {
    await q(
      `UPDATE users SET ${k.today} = greatest(${k.today} - 1, 0) WHERE id = $1 AND ${k.date} = $2`,
      [userId, today],
    );
    // budget: false cuando el costo real ya se registró (settleAiCost): lo que se cobró, cuenta.
    if (!budget) return;
    await q(
      'UPDATE ai_usage_daily SET calls = greatest(calls - 1, 0), cost_cents = greatest(cost_cents - $2, 0) WHERE day = $1',
      [today, k.cost],
    );
  });
}

/** Cambia el costo estimado reservado por el real (del `usage` de la respuesta). */
export async function settleAiCost(today: string, kind: AiKind, actualCents: number): Promise<void> {
  await db.query('UPDATE ai_usage_daily SET cost_cents = greatest(cost_cents + $2, 0) WHERE day = $1', [
    today,
    actualCents - AI_KINDS[kind].cost,
  ]);
}

// ---- Profe Bot: la conversación la guarda el servidor (A-4) ---------------
const HISTORY_MESSAGES = 6;
export type ChatTurn = { role: 'user' | 'assistant'; content: string };

/**
 * Devuelve la conversación del usuario (o crea una) y sus últimos mensajes en orden.
 * Un id ajeno o inexistente abre una conversación nueva: nunca se mezclan historiales.
 */
export async function openConversation(
  userId: string,
  conversationId: string | undefined,
  context: string,
): Promise<{ id: string; history: ChatTurn[]; kind: 'text' | 'photo'; context: string }> {
  if (conversationId && UUID.test(conversationId)) {
    const [own] = await db.query('SELECT id, kind, context FROM ai_conversations WHERE id = $1 AND user_id = $2', [conversationId, userId]);
    if (own) {
      const rows = await db.query(
        'SELECT role, content FROM ai_messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2',
        [own.id, HISTORY_MESSAGES],
      );
      return { id: own.id, history: rows.reverse() as ChatTurn[], kind: own.kind, context: own.context };
    }
  }
  const [created] = await db.query('INSERT INTO ai_conversations (user_id, context) VALUES ($1, $2) RETURNING id', [
    userId,
    context,
  ]);
  return { id: created.id, history: [], kind: 'text', context };
}

/** Conversación de "Me atoré": el contexto es la transcripción de la foto (la imagen no se guarda). */
export async function createPhotoConversation(
  userId: string,
  input: { subjectId: string; professorId: string | null; transcript: string; hint: string },
): Promise<string> {
  return db.tx(async (q) => {
    const [created] = await q(
      `INSERT INTO ai_conversations (user_id, context, kind, subject_id, professor_id)
       VALUES ($1, $2, 'photo', $3, $4) RETURNING id`,
      [userId, input.transcript, input.subjectId, input.professorId],
    );
    await q(
      "INSERT INTO ai_messages (conversation_id, role, content) VALUES ($1, 'user', $2), ($1, 'assistant', $3)",
      [created.id, 'Subí la foto de mi ejercicio. ¿En qué paso me equivoqué?', input.hint],
    );
    return created.id;
  });
}

/** 👍 / 👎 de una pista; solo sobre una conversación propia. */
export async function rateConversation(userId: string, conversationId: string, helpful: boolean): Promise<boolean> {
  if (!UUID.test(conversationId)) return false;
  const rows = await db.query('UPDATE ai_conversations SET helpful = $3 WHERE id = $1 AND user_id = $2 RETURNING id', [
    conversationId, userId, helpful,
  ]);
  return rows.length > 0;
}

export async function appendConversation(conversationId: string, question: string, reply: string): Promise<void> {
  await db.query(
    "INSERT INTO ai_messages (conversation_id, role, content) VALUES ($1, 'user', $2), ($1, 'assistant', $3)",
    [conversationId, question, reply],
  );
}

// ---- Infraestructura: rate limit compartido (M-6) y healthcheck (M-5) -----
/** Suma un golpe a `key` en una sola sentencia atómica; si la ventana venció, la reinicia. */
export async function rateLimitIncrement(key: string, windowMs: number): Promise<{ hits: number; resetAt: Date }> {
  const [row] = await db.query(
    `INSERT INTO rate_limit_hits (key, hits, reset_at)
     VALUES ($1, 1, now() + $2 * interval '1 millisecond')
     ON CONFLICT (key) DO UPDATE SET
       hits     = CASE WHEN rate_limit_hits.reset_at <= now() THEN 1 ELSE rate_limit_hits.hits + 1 END,
       reset_at = CASE WHEN rate_limit_hits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_hits.reset_at END
     RETURNING hits, reset_at`,
    [key, windowMs],
  );
  return { hits: row.hits, resetAt: new Date(row.reset_at) };
}
export async function rateLimitDecrement(key: string): Promise<void> {
  await db.query('UPDATE rate_limit_hits SET hits = greatest(hits - 1, 0) WHERE key = $1', [key]);
}
export async function rateLimitReset(key: string): Promise<void> {
  await db.query('DELETE FROM rate_limit_hits WHERE key = $1', [key]);
}
/** Borra ventanas vencidas: las IP de un solo uso se acumularían para siempre. */
export async function purgeRateLimits(): Promise<void> {
  await db.query("DELETE FROM rate_limit_hits WHERE reset_at < now() - interval '1 hour'");
}
export async function pingDatabase(): Promise<void> {
  await db.query('SELECT 1');
}

// ---------------------------------------------------------------------------
// Cátedra: formato de evaluación (Fase 2)
//   Todo lo capturado entra `pending` y solo se publica lo que un admin aprueba. Las respuestas
//   públicas son proyecciones explícitas: nunca llevan created_by_* ni reviewed_by_*.
// ---------------------------------------------------------------------------
const FORMAT_COLUMNS = `f.id, f.professor_id, p.full_name AS professor_name, f.subject_id, f.term,
  f.weight_exam, f.weight_homework, f.weight_project, f.weight_other, f.num_parciales, f.exam_type,
  f.allows_formula_sheet, f.allows_calculator, f.has_extraordinario,
  f.parcial_dates::text[] AS parcial_dates, f.created_date`; // text[]: con pg, date[] llegaría como objetos Date en UTC
/** Un formato visible: aprobado y de un profe aprobado. */
const PUBLIC_FORMAT = "f.status = 'approved' AND p.status = 'approved'";
/**
 * Reportes abiertos de cuentas con correo verificado con los que un formato vuelve a revisión hasta
 * que un admin decida. Solo cuentan las verificadas: crear tres cuentas desechables no basta para
 * ocultar algo. Los profes nunca se ocultan solos (arrastrarían todos sus formatos): solo se marcan.
 */
export const REPORTS_TO_HIDE = 3;
/** Tope de reportes abiertos por persona: nadie puede inundar la cola de moderación. */
const MAX_OPEN_REPORTS_PER_USER = 20;
/** Tope de capturas sin revisar por persona: evita que alguien llene la cola de moderación. */
const MAX_PENDING_PER_USER = 10;

export type EvalFormatInput = {
  subject_id: string;
  professor_id?: string;
  professor_name?: string;
  term: string;
  weight_exam: number;
  weight_homework: number;
  weight_project: number;
  weight_other: number;
  num_parciales: number;
  exam_type: string;
  allows_formula_sheet: string;
  allows_calculator: string;
  has_extraordinario: boolean | null;
  /** Posición = número de parcial; null si esa fecha no se conoce. */
  parcial_dates: Array<string | null>;
};

export const listProfessors = () =>
  db.query("SELECT id, full_name FROM professors WHERE status = 'approved' ORDER BY full_name");

export function listEvalFormats(subjectId: string, professorId?: string): Promise<Row[]> {
  const params: unknown[] = [subjectId];
  if (professorId) params.push(professorId);
  return db.query(
    `SELECT ${FORMAT_COLUMNS} FROM eval_formats f JOIN professors p ON p.id = f.professor_id
     WHERE ${PUBLIC_FORMAT} AND f.subject_id = $1 ${professorId ? 'AND f.professor_id = $2' : ''}
     ORDER BY f.term DESC, f.created_date DESC LIMIT 100`,
    params,
  );
}

/** Guarda una captura en revisión. Un profe que no existe se da de alta también en revisión. */
export function createEvalFormat(userId: string, input: EvalFormatInput): Promise<{ id: string; status: 'pending' }> {
  return db.tx(async (q) => {
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    const [{ pending }] = await q(
      "SELECT count(*)::int AS pending FROM eval_formats WHERE created_by_id = $1 AND status = 'pending'",
      [userId],
    );
    if (pending >= MAX_PENDING_PER_USER) throw httpError(429, 'Ya tienes varias capturas en revisión. Espera a que las aprueben.');

    let professorId = input.professor_id;
    if (professorId) {
      const [prof] = await q("SELECT id FROM professors WHERE id = $1 AND status = 'approved'", [professorId]);
      if (!prof) throw httpError(404, 'Ese profe no está en la lista.');
    } else {
      const name = input.professor_name!.trim().replace(/\s+/g, ' ');
      // La comparación usa el mismo lower() que el índice único, en SQL de los dos lados: así un
      // "Ángel" ya registrado se reutiliza aunque el locale de la base no baje las mayúsculas acentuadas.
      // ON CONFLICT DO NOTHING cubre a dos personas dando de alta al mismo profe a la vez.
      await q('INSERT INTO professors (full_name, created_by_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [name, userId]);
      const [existing] = await q(
        "SELECT id, status FROM professors WHERE lower(regexp_replace(full_name, '\\s+', ' ', 'g')) = lower(regexp_replace($1, '\\s+', ' ', 'g'))",
        [name],
      );
      if (existing.status === 'rejected') throw httpError(409, 'Ese nombre no se puede agregar. Si es un error, repórtalo.');
      professorId = existing.id;
    }

    const [created] = await q(
      `INSERT INTO eval_formats (professor_id, subject_id, term, weight_exam, weight_homework, weight_project,
         weight_other, num_parciales, exam_type, allows_formula_sheet, allows_calculator, has_extraordinario,
         parcial_dates, created_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date[], $14) RETURNING id`,
      [
        professorId, input.subject_id, input.term, input.weight_exam, input.weight_homework, input.weight_project,
        input.weight_other, input.num_parciales, input.exam_type, input.allows_formula_sheet, input.allows_calculator,
        input.has_extraordinario, input.parcial_dates, userId,
      ],
    );
    return { id: created.id, status: 'pending' as const };
  });
}

/**
 * Un reporte por persona y objetivo. Al juntar REPORTS_TO_HIDE reportes abiertos, un formato o un
 * profe aprobado vuelve a `pending` (deja de verse) hasta que un admin decida.
 */
export function createReport(
  userId: string,
  input: { target_type: string; target_id: string; reason: string },
): Promise<{ hidden: boolean }> {
  // Minúsculas: un UUID en mayúsculas no debe contar como otro objetivo (ni saltarse "uno por persona").
  const targetId = input.target_id.toLowerCase();
  const notFound = () => httpError(404, 'No encontramos lo que quieres reportar.');
  return db.tx(async (q) => {
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    const [{ mine }] = await q(
      "SELECT count(*)::int AS mine FROM content_reports WHERE created_by_id = $1 AND status = 'open'",
      [userId],
    );
    if (mine >= MAX_OPEN_REPORTS_PER_USER) throw httpError(429, 'Tienes muchos reportes en revisión. Espera a que los atendamos.');

    // Solo se reporta lo que existe y está publicado: todo lo `pending` con reportes abiertos fue ocultado por ellos.
    const table = ({ eval_format: 'eval_formats', professor: 'professors', tutor_profile: 'tutor_profiles' } as Record<string, string>)[input.target_type];
    if (table) {
      if (!UUID.test(targetId)) throw notFound();
      const status = table === 'tutor_profiles' ? '' : "AND status = 'approved'";
      const [target] = await q(`SELECT id FROM ${table} WHERE id = $1 ${status} FOR UPDATE`, [targetId]);
      if (!target) throw notFound();
    } else if (!CONTENT.has(targetId)) {
      // Ejercicio, simulador o problema en vivo: solo ids que existen en src/data (Fase 7).
      throw notFound();
    }
    await q(
      `INSERT INTO content_reports (target_type, target_id, reason, created_by_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (target_type, target_id, created_by_id) DO NOTHING`,
      [input.target_type, targetId, input.reason, userId],
    );
    if (input.target_type !== 'eval_format') return { hidden: false };
    const [{ open }] = await q(
      `SELECT count(*)::int AS open FROM content_reports r JOIN users u ON u.id = r.created_by_id
       WHERE r.target_type = 'eval_format' AND r.target_id = $1 AND r.status = 'open' AND u.email_verified_at IS NOT NULL`,
      [targetId],
    );
    if (open < REPORTS_TO_HIDE) return { hidden: false };
    const hidden = await q("UPDATE eval_formats SET status = 'pending' WHERE id = $1 AND status = 'approved' RETURNING id", [
      targetId,
    ]);
    return { hidden: hidden.length > 0 };
  });
}

/** Cola de moderación: capturas y profes por revisar, y reportes abiertos agrupados por objetivo. */
export async function moderationQueue() {
  const [formats, professors, reports] = await Promise.all([
    db.query(
      `SELECT ${FORMAT_COLUMNS}, p.status AS professor_status,
         (SELECT count(*)::int FROM content_reports r WHERE r.target_type = 'eval_format' AND r.target_id = f.id::text AND r.status = 'open') AS open_reports
       FROM eval_formats f JOIN professors p ON p.id = f.professor_id
       WHERE f.status = 'pending' ORDER BY f.created_date LIMIT 200`,
    ),
    db.query("SELECT id, full_name, created_date FROM professors WHERE status = 'pending' ORDER BY created_date LIMIT 200"),
    db.query(
      `SELECT target_type, target_id, count(*)::int AS count, array_agg(DISTINCT reason) AS reasons, min(created_date) AS first_at
       FROM content_reports WHERE status = 'open' GROUP BY target_type, target_id ORDER BY count DESC, first_at LIMIT 200`,
    ),
  ]);
  // Reportes de contenido (Fase 7): con lo que dice el ejercicio, para corregirlo sin buscarlo.
  const withContent = reports.map((r) => {
    const entry = r.target_type === 'exercise' ? CONTENT.get(r.target_id) : undefined;
    return entry ? { ...r, content: { label: entry.label, subject_id: entry.subjectId, kind: entry.kind, text: entry.text } } : r;
  });
  return { formats, professors, reports: withContent };
}

const FORMAT_ACTIONS = { approve: 'approved', reject: 'rejected', withdraw: 'withdrawn' } as const;
const PROFESSOR_ACTIONS = { approve: 'approved', reject: 'rejected' } as const;

export type ModerationInput =
  | { target: 'eval_format'; id: string; action: keyof typeof FORMAT_ACTIONS }
  | { target: 'professor'; id: string; action: keyof typeof PROFESSOR_ACTIONS }
  | { target: 'reports'; target_type: string; target_id: string; action: 'resolve' | 'dismiss' };

/**
 * Decisión de un admin. Decidir sobre un formato o un profe cierra sus reportes abiertos.
 * Aprobar un formato aprueba también a su profe (si alguien lo dio de alta con esa captura).
 */
export function moderate(adminId: string, input: ModerationInput): Promise<boolean> {
  return db.tx(async (q) => {
    if (input.target === 'reports') {
      const targetId = input.target_id.toLowerCase();
      const rows = await q(
        `UPDATE content_reports SET status = $3 WHERE target_type = $1 AND target_id = $2 AND status = 'open' RETURNING id`,
        [input.target_type, targetId, input.action === 'resolve' ? 'resolved' : 'dismissed'],
      );
      // Reportes infundados: lo que ocultaron vuelve a publicarse (solo se reporta lo aprobado).
      if (rows.length && input.action === 'dismiss' && input.target_type === 'eval_format' && UUID.test(targetId)) {
        await q("UPDATE eval_formats SET status = 'approved' WHERE id = $1 AND status = 'pending'", [targetId]);
      }
      return rows.length > 0;
    }
    if (input.target === 'eval_format') {
      const status = FORMAT_ACTIONS[input.action];
      const [current] = await q(
        'SELECT p.status AS professor_status FROM eval_formats f JOIN professors p ON p.id = f.professor_id WHERE f.id = $1 FOR UPDATE OF f',
        [input.id],
      );
      if (!current) return false;
      // Un formato de un profe rechazado nunca se vería: aprobarlo sería un "ok" falso.
      if (status === 'approved' && current.professor_status === 'rejected') {
        throw httpError(409, 'El profe de este formato fue rechazado. Apruébalo primero o rechaza el formato.');
      }
      const [format] = await q('UPDATE eval_formats SET status = $2, reviewed_by_id = $3 WHERE id = $1 RETURNING professor_id', [
        input.id, status, adminId,
      ]);
      if (status === 'approved') {
        await q("UPDATE professors SET status = 'approved' WHERE id = $1 AND status = 'pending'", [format.professor_id]);
      }
    } else {
      const [prof] = await q('UPDATE professors SET status = $2 WHERE id = $1 RETURNING id', [input.id, PROFESSOR_ACTIONS[input.action]]);
      if (!prof) return false;
      // Sus capturas pendientes ya no tienen a quién publicarse.
      if (input.action === 'reject') {
        await q("UPDATE eval_formats SET status = 'rejected', reviewed_by_id = $2 WHERE professor_id = $1 AND status = 'pending'", [
          input.id, adminId,
        ]);
      }
    }
    await q(
      "UPDATE content_reports SET status = 'resolved' WHERE target_type = $1 AND target_id = $2 AND status = 'open'",
      [input.target, input.id],
    );
    return true;
  });
}

// ---- Asesores por materia y profe (Fase 3) ---------------------------------
/** Columnas públicas de un asesor: nunca su usuario ni su correo. */
const TUTOR_PUBLIC = `t.id, t.full_name, t.bio, t.credential, t.subjects_offered, t.hourly_rate,
  CASE WHEN t.photo_url LIKE 'https://%' THEN t.photo_url END AS photo_url,
  t.verified, t.sponsored, t.total_sessions, t.rating, t.payouts_enabled`;

/**
 * Asesores para una materia, primero quien la llevó con ese profe, luego quien la llevó con otro.
 * `match`: 'professor' | 'subject'.
 */
export function listTutorsFor(subjectId: string, professorId: string | null): Promise<Row[]> {
  return db.query(
    `SELECT ${TUTOR_PUBLIC}, c.term_taken, c.grade, c.verified AS course_verified, p.full_name AS professor_name,
       CASE WHEN $2::uuid IS NOT NULL AND c.professor_id = $2::uuid THEN 'professor'
            WHEN c.tutor_id IS NOT NULL THEN 'subject' END AS match
     FROM tutor_profiles t
     JOIN users u ON u.id = t.created_by_id AND u.email_verified_at IS NOT NULL -- solo asesores con correo propio
     LEFT JOIN tutor_courses c ON c.tutor_id = t.id AND c.subject_id = $1
     LEFT JOIN professors p ON p.id = c.professor_id AND p.status = 'approved'
     WHERE t.active AND (c.tutor_id IS NOT NULL OR $1 = ANY(t.subjects_offered))
     ORDER BY (c.professor_id IS NOT DISTINCT FROM $2::uuid AND $2::uuid IS NOT NULL) DESC,
              (c.tutor_id IS NOT NULL) DESC, c.verified DESC NULLS LAST, t.total_sessions DESC
     LIMIT 50`,
    [subjectId, professorId],
  );
}

async function ownTutorProfile(q: Query, userId: string) {
  const [profile] = await q('SELECT id FROM tutor_profiles WHERE created_by_id = $1', [userId]);
  if (!profile) throw httpError(403, 'Primero crea tu perfil de asesor.');
  return profile.id as string;
}

export async function listMyTutorCourses(userId: string): Promise<Row[]> {
  return db.query(
    `SELECT c.subject_id, c.professor_id, p.full_name AS professor_name, c.term_taken, c.grade, c.verified
     FROM tutor_courses c JOIN tutor_profiles t ON t.id = c.tutor_id
     LEFT JOIN professors p ON p.id = c.professor_id
     WHERE t.created_by_id = $1 ORDER BY c.subject_id`,
    [userId],
  );
}

export function saveTutorCourse(
  userId: string,
  input: { subject_id: string; professor_id: string | null; term_taken: string | null; grade: number | null },
): Promise<void> {
  return db.tx(async (q) => {
    const tutorId = await ownTutorProfile(q, userId);
    if (input.professor_id) {
      const [prof] = await q("SELECT id FROM professors WHERE id = $1 AND status = 'approved'", [input.professor_id]);
      if (!prof) throw httpError(404, 'Ese profe no está en la lista.');
    }
    // Cambiar los datos de una materia quita la verificación: el admin la revisa de nuevo (Fase 5).
    await q(
      `INSERT INTO tutor_courses (tutor_id, subject_id, professor_id, term_taken, grade) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tutor_id, subject_id) DO UPDATE SET professor_id = EXCLUDED.professor_id,
         term_taken = EXCLUDED.term_taken, grade = EXCLUDED.grade, verified = false`,
      [tutorId, input.subject_id, input.professor_id, input.term_taken, input.grade],
    );
  });
}

export function removeTutorCourse(userId: string, subjectId: string): Promise<void> {
  return db.tx(async (q) => {
    const tutorId = await ownTutorProfile(q, userId);
    await q('DELETE FROM tutor_courses WHERE tutor_id = $1 AND subject_id = $2', [tutorId, subjectId]);
  });
}

/**
 * Solicitudes y reservas que recibe el asesor (C-1, paso 3). Incluye el correo del alumno solo en
 * las que el alumno le mandó, para que se pongan de acuerdo.
 */
export async function listTutorBookings(userId: string): Promise<Row[]> {
  return db.query(
    `SELECT b.id, b.subject, b.date, b.hours, b.total_amount, b.tutor_payout_cents, b.scheduled_at, b.status, b.created_date,
       u.email AS student_email
     FROM bookings b JOIN tutor_profiles t ON t.id = b.tutor_id JOIN users u ON u.id = b.created_by_id
     WHERE t.created_by_id = $1 AND b.status IN ('requested', 'confirmed', 'completed', 'reported', 'paid_out')
     ORDER BY b.date, b.created_date LIMIT 200`,
    [userId],
  );
}

export async function declineTutorBooking(userId: string, bookingId: string): Promise<boolean> {
  if (!UUID.test(bookingId)) return false;
  const rows = await db.query(
    `UPDATE bookings b SET status = 'declined', responded_at = coalesce(b.responded_at, now()), updated_date = now() FROM tutor_profiles t
     WHERE b.id = $1 AND b.tutor_id = t.id AND t.created_by_id = $2 AND b.status = 'requested' RETURNING b.id`,
    [bookingId, userId],
  );
  return rows.length > 0;
}

/** Correo del asesor de una reserva, para avisarle (C-1, paso 4). */
export async function tutorContactFor(bookingId: string): Promise<{ email: string; student_email: string } | null> {
  const [row] = await db.query(
    `SELECT tu.email, su.email AS student_email FROM bookings b
     JOIN tutor_profiles t ON t.id = b.tutor_id JOIN users tu ON tu.id = t.created_by_id
     JOIN users su ON su.id = b.created_by_id WHERE b.id = $1`,
    [bookingId],
  );
  return (row as { email: string; student_email: string } | undefined) ?? null;
}

// ---- "Mi parcial": materia + profe que lleva cada quien este semestre --------
/** Materias del usuario en `term`, con el formato aprobado más reciente de su profe (si existe). */
export async function listMyCourses(userId: string, term: string): Promise<Row[]> {
  const courses = await db.query(
    `SELECT c.subject_id, c.professor_id, c.term, p.full_name AS professor_name,
       EXISTS (SELECT 1 FROM parcial_surveys s WHERE s.user_id = c.user_id AND s.subject_id = c.subject_id AND s.term = c.term) AS surveyed
     FROM user_courses c LEFT JOIN professors p ON p.id = c.professor_id AND p.status = 'approved'
     WHERE c.user_id = $1 AND c.term = $2 ORDER BY c.subject_id`,
    [userId, term],
  );
  return Promise.all(courses.map(async (course) => {
    if (!course.professor_name) return { ...course, professor_id: null, format: null };
    const [format] = await db.query(
      `SELECT ${FORMAT_COLUMNS} FROM eval_formats f JOIN professors p ON p.id = f.professor_id
       WHERE ${PUBLIC_FORMAT} AND f.subject_id = $1 AND f.professor_id = $2
       ORDER BY (f.term = $3) DESC, f.term DESC, f.created_date DESC LIMIT 1`,
      [course.subject_id, course.professor_id, term],
    );
    return { ...course, format: format ?? null };
  }));
}

export async function saveMyCourse(userId: string, input: { subject_id: string; professor_id: string | null; term: string }) {
  if (input.professor_id) {
    const [prof] = await db.query("SELECT id FROM professors WHERE id = $1 AND status = 'approved'", [input.professor_id]);
    if (!prof) throw httpError(404, 'Ese profe no está en la lista.');
  }
  await db.query(
    `INSERT INTO user_courses (user_id, subject_id, professor_id, term) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, subject_id, term) DO UPDATE SET professor_id = EXCLUDED.professor_id`,
    [userId, input.subject_id, input.professor_id, input.term],
  );
}

// ---------------------------------------------------------------------------
// Entidades genéricas
// ---------------------------------------------------------------------------
/** Columnas de autoría que nunca salen en las entidades de lectura pública. */
const AUTHOR_FIELDS = new Set(['created_by', 'created_by_id', 'created_by_name']);
const PUBLIC_HIDDEN = new Set([...AUTHOR_FIELDS, 'stripe_account_id']);

/**
 * Columnas vacías (NULL) se omiten, como en el JSON anterior; el correo del autor ni se guarda.
 * En las entidades públicas (Cátedra, Asesores) tampoco sale quién es el autor.
 */
export function toClientRecord(record: RecordData, entity: string) {
  const hidden = publicReadEntities.has(entity) ? PUBLIC_HIDDEN : new Set(['created_by']);
  return Object.fromEntries(Object.entries(record).filter(([key, value]) =>
    value !== null && !hidden.has(key) && !(key === 'photo_url' && !isHttpsUrl(value))));
}
/** Las fotos de asesor viejas con http:// no se muestran (contenido mixto, pixel de rastreo; B-8). */
const isHttpsUrl = (value: unknown) => typeof value === 'string' && value.startsWith('https://');

const BLOCKED_FILTER_KEYS = new Set(['created_by', '__proto__', 'constructor', 'prototype']);
const SORT_FIELD = /^-?[a-z][a-z0-9_]{0,39}$/;
const NUMERIC_TYPES = new Set(['integer', 'numeric', 'double precision', 'bigint']);

export async function listEntities(
  entity: string,
  userId: string | null,
  query: Record<string, unknown>,
  sort: string | undefined,
  limit: number,
  skip: number,
): Promise<RecordData[]> {
  const table = tableOf(entity);
  const filters = Object.entries(query);
  for (const [key, value] of filters) {
    if (
      BLOCKED_FILTER_KEYS.has(key) ||
      (publicReadEntities.has(entity) && PUBLIC_HIDDEN.has(key)) ||
      !['string', 'number', 'boolean'].includes(typeof value)
    ) {
      throw httpError(400, 'Filtro de consulta no permitido.');
    }
  }
  const sortField = sort?.replace(/^-/, '') ?? '';
  if (sort && (!SORT_FIELD.test(sort) || sortField === 'created_by' || (publicReadEntities.has(entity) && PUBLIC_HIDDEN.has(sortField)))) {
    throw httpError(400, 'Orden no permitido.');
  }

  const where: string[] = entity === 'TutorProfile' ? ['active'] : []; // un asesor desactivado no aparece
  const params: unknown[] = [];
  if (!publicReadEntities.has(entity)) {
    if (!userId) return [];
    params.push(userId);
    where.push(`created_by_id = $${params.length}`);
  }
  for (const [key, value] of filters) {
    const type = columnType(table, key);
    // Campo inexistente o de otro tipo: no coincide nada (igual que antes con el JSON).
    if (!type || (NUMERIC_TYPES.has(type) && typeof value !== 'number') || (type === 'boolean' && typeof value !== 'boolean')) {
      return [];
    }
    if (type === 'ARRAY') {
      params.push(String(value));
      where.push(`$${params.length} = ANY("${key}")`);
    } else if (NUMERIC_TYPES.has(type) || type === 'boolean') {
      params.push(value);
      where.push(`"${key}" = $${params.length}`);
    } else {
      params.push(String(value));
      where.push(`"${key}"::text = $${params.length}`);
    }
  }

  const field = sort?.replace(/^-/, '');
  const order = field && columnType(table, field) ? `"${field}" ${sort!.startsWith('-') ? 'DESC' : 'ASC'} NULLS LAST, ` : '';
  params.push(limit, skip);
  return (await db.query(
    `SELECT * FROM ${table} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${order}created_date, id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  )) as RecordData[];
}

export async function getEntity(entity: string, id: string, userId: string | null): Promise<RecordData | null> {
  const table = tableOf(entity);
  if (!UUID.test(id)) return null;
  const [record] = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  if (!record) return null;
  if (!publicReadEntities.has(entity) && record.created_by_id !== userId) return null;
  return record as RecordData;
}

/** Inserta solo columnas que existen en la tabla; `data` YA pasó por la lista blanca de zod. */
async function insertRecord(q: Query, entity: string, userId: string | null, data: Record<string, unknown>) {
  const table = TABLES[entity];
  const owner = userId ? (await q('SELECT full_name FROM users WHERE id = $1', [userId]))[0] : undefined;
  const fields: Record<string, unknown> = {
    ...data,
    ...(userId ? { created_by_id: userId, created_by_name: owner?.full_name || null } : {}),
  };
  const keys = Object.keys(fields).filter((key) => columnType(table, key) && fields[key] !== undefined);
  const [record] = await q(
    `INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(', ')})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    keys.map((key) => encode(table, key, fields[key])),
  );
  return record as RecordData;
}

export function createRecord(entity: string, userId: string, data: Record<string, unknown>): Promise<RecordData> {
  tableOf(entity);
  return insertRecord(db.query, entity, userId, data);
}

export const createGuestFeedback = (data: Record<string, unknown>) => insertRecord(db.query, 'GuestFeedback', null, data);

export function createTutorProfile(userId: string, data: Record<string, unknown>): Promise<RecordData> {
  return db.tx(async (q) => {
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    if ((await q('SELECT 1 FROM tutor_profiles WHERE created_by_id = $1', [userId])).length) {
      throw httpError(409, 'Ya tienes un perfil de asesor.');
    }
    // Distintivos y métricas los fija SIEMPRE el servidor.
    const record = await insertRecord(q, 'TutorProfile', userId, {
      ...data,
      verified: false,
      sponsored: false,
      total_sessions: 0,
      rating: 0,
    });
    await updateColumns(q, 'users', userId, { is_tutor: true });
    return record;
  });
}

export function createDiagnosticResult(userId: string, data: Record<string, unknown>): Promise<RecordData> {
  return db.tx(async (q) => {
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    const record = await insertRecord(q, 'DiagnosticResult', userId, data);
    const gaps = data.detected_gaps as { critical?: unknown } | undefined;
    await updateColumns(q, 'users', userId, {
      diagnostics_completed: true,
      diagnostic_result: {
        correct: data.correct,
        total: data.total,
        critical: Array.isArray(gaps?.critical) ? gaps.critical.filter((s) => typeof s === 'string') : [],
      },
    });
    return record;
  });
}

/** Reserva: el precio, la comisión y el estado los calcula el servidor. */
export function createBooking(
  userId: string,
  input: { tutor_id: string; subject?: string; date: string; time?: string; hours: number; conversation_id?: string },
): Promise<RecordData> {
  return db.tx(async (q) => {
    // El bloqueo del alumno serializa sus reservas: el tope de pendientes no se puede rebasar en paralelo.
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    const [tutor] = UUID.test(input.tutor_id)
      ? await q('SELECT * FROM tutor_profiles WHERE id = $1', [input.tutor_id])
      : [];
    if (!tutor || !tutor.active) throw httpError(404, 'El asesor no existe.');
    if (tutor.created_by_id === userId) throw httpError(400, 'No puedes agendar una asesoría contigo mismo.');

    const offered: string[] = Array.isArray(tutor.subjects_offered) ? tutor.subjects_offered : [];
    const subject = input.subject || offered[0] || '';
    // Vale una materia de sus etiquetas o una que declaró haber llevado (tutor_courses, Fase 3).
    const [tookIt] = await q('SELECT 1 FROM tutor_courses WHERE tutor_id = $1 AND subject_id = $2', [tutor.id, subject]);
    if (offered.length && !offered.includes(subject) && !tookIt) throw httpError(400, 'El asesor no ofrece esa materia.');

    const rate = Number(tutor.hourly_rate);
    if (!Number.isFinite(rate) || rate < MIN_HOURLY_RATE_MXN || rate > MAX_HOURLY_RATE_MXN) {
      throw httpError(409, 'La tarifa del asesor no es válida.');
    }

    // Tolerancia de un día por la diferencia horaria con UTC (México está en UTC-6).
    const today = localToday();
    if (input.date < shiftDays(today, -1) || input.date > shiftDays(today, 365)) {
      throw httpError(400, 'La fecha debe estar dentro del próximo año y no puede estar en el pasado.');
    }
    const [{ pending }] = await q(
      "SELECT count(*)::int AS pending FROM bookings WHERE created_by_id = $1 AND status IN ('requested', 'pending', 'awaiting_payment')",
      [userId],
    );
    if (pending >= 10) throw httpError(429, 'Tienes demasiadas reservas pendientes. Págalas o elimínalas primero.');

    // La pista de la que viene la solicitud (debe ser del mismo alumno); queda marcada como escalada.
    let conversationId: string | null = null;
    if (input.conversation_id) {
      const [conv] = UUID.test(input.conversation_id)
        ? await q('UPDATE ai_conversations SET escalated_at = now() WHERE id = $1 AND user_id = $2 RETURNING id', [input.conversation_id, userId])
        : [];
      conversationId = conv?.id ?? null;
    }

    if (!config.bookingPaymentsEnabled) {
      // Una solicitud manda un correo al asesor con el del alumno: exige correo verificado y una sola abierta por asesor.
      const [me] = await q('SELECT email_verified_at FROM users WHERE id = $1', [userId]);
      if (!me.email_verified_at) throw httpError(403, 'Confirma tu correo para pedir una asesoría.');
      // Tampoco se le manda un correo a un asesor que no ha verificado el suyo (podría ser el de otra persona).
      const [owner] = await q('SELECT email_verified_at FROM users WHERE id = $1', [tutor.created_by_id]);
      if (!owner?.email_verified_at) throw httpError(409, 'Este asesor todavía no confirma su correo. Intenta con otro.');
      const [open] = await q("SELECT 1 FROM bookings WHERE created_by_id = $1 AND tutor_id = $2 AND status = 'requested'", [userId, tutor.id]);
      if (open) throw httpError(409, 'Ya le enviaste una solicitud a este asesor. Espera su respuesta.');
    }

    let scheduledAt: string | null = null;
    if (config.bookingPaymentsEnabled) {
      // Sin cuenta de Connect lista, el cobro no tendría a dónde transferirse.
      if (!tutor.stripe_account_id || !tutor.payouts_enabled) {
        throw httpError(409, 'Este asesor todavía no puede recibir pagos en línea. Intenta con otro.');
      }
      if (!input.time) throw httpError(400, 'Elige la hora de la sesión.');
      scheduledAt = sessionStart(input.date, input.time).toISOString();
      if (Date.parse(scheduledAt) <= Date.now()) throw httpError(400, 'La sesión debe ser en el futuro.');
    }

    const price = priceBooking(rate, input.hours);
    return insertRecord(q, 'Booking', userId, {
      tutor_id: input.tutor_id,
      tutor_name: String(tutor.full_name ?? 'Asesor'),
      subject,
      date: input.date,
      hours: input.hours,
      total_amount: price.totalAmount,
      platform_commission: price.platformCommission,
      service_fee_cents: price.serviceFeeCents,
      tutor_payout_cents: price.tutorPayoutCents,
      scheduled_at: scheduledAt,
      // Sin cobro en la plataforma (Fase 3), la reserva es una solicitud: el asesor la recibe por correo.
      status: config.bookingPaymentsEnabled ? 'pending' : 'requested',
      conversation_id: conversationId,
    });
  });
}

const PROTECTED_FIELDS = new Set([
  'id', 'created_by_id', 'created_by', 'created_by_name', 'created_date', 'updated_date',
  'status', 'stripe_session_id', 'checkout_expires_at', 'verified', 'sponsored', 'rating', 'total_sessions',
  'total_amount', 'platform_commission', 'tutor_id', 'tutor_name', 'conversation_id',
  'scheduled_at', 'service_fee_cents', 'tutor_payout_cents', 'refund_cents', 'stripe_payment_intent_id',
  'stripe_transfer_id', 'completed_at', 'cancelled_at', 'stripe_account_id', 'payouts_enabled',
]);

async function lockOwned(q: Query, table: string, id: string, userId: string) {
  if (!UUID.test(id)) return undefined;
  const [record] = await q(`SELECT * FROM ${table} WHERE id = $1 AND created_by_id = $2 FOR UPDATE`, [id, userId]);
  return record;
}

export function updateRecord(
  entity: string,
  id: string,
  userId: string,
  data: Record<string, unknown>,
): Promise<RecordData | null> {
  const table = tableOf(entity);
  return db.tx(async (q) => {
    const record = await lockOwned(q, table, id, userId);
    if (!record) return null;
    if (entity === 'Booking' && !['pending', 'requested'].includes(record.status)) {
      throw httpError(409, record.status === 'awaiting_payment'
        ? 'Hay un pago en curso para esta reserva; espera a que termine o venza.'
        : 'Solo puedes modificar reservas pendientes.');
    }
    const safe = Object.fromEntries(
      Object.entries(data).filter(([field, value]) => !PROTECTED_FIELDS.has(field) && columnType(table, field) && value !== undefined),
    );
    if (entity === 'Booking' && typeof safe.date === 'string' && record.scheduled_at) {
      // Cambiar el día conserva la hora de la sesión.
      // Solo llega aquí sin pago (pending/requested: el chequeo de arriba bloquea lo pagado o en pago).
      safe.scheduled_at = new Date(Date.parse(record.scheduled_at) + (Date.parse(safe.date) - Date.parse(record.date))).toISOString();
      if (Date.parse(safe.scheduled_at as string) <= Date.now()) throw httpError(400, 'La sesión debe ser en el futuro.');
    }
    return (await updateColumns(q, table, id, safe)) as RecordData;
  });
}

/**
 * Checkout de una reserva (A-2), en dos pasos cortos para no tener una transacción abierta
 * mientras se habla con Stripe:
 *   1. getPayableBooking lee la reserva (solo si aún se puede pagar).
 *   2. attachCheckoutSession guarda la sesión nueva con un compare-and-set sobre
 *      stripe_session_id: si otro clic ya ligó una sesión, no se pisa y devuelve cuál ganó.
 * Desde ese momento la reserva queda `awaiting_payment` y no se puede editar ni borrar.
 */
export async function getPayableBooking(id: string, userId: string): Promise<RecordData | null> {
  if (!UUID.test(id)) return null;
  const [record] = await db.query(
    // Con un asesor desactivado ya no se abre un cobro nuevo.
    `SELECT b.* FROM bookings b JOIN tutor_profiles t ON t.id = b.tutor_id
     WHERE b.id = $1 AND b.created_by_id = $2 AND b.status IN ('pending', 'awaiting_payment') AND t.active`,
    [id, userId],
  );
  return (record as RecordData | undefined) ?? null;
}

export async function attachCheckoutSession(
  id: string,
  userId: string,
  expectedSessionId: string | null,
  session: { id: string; expiresAt: number },
): Promise<{ saved: true } | { saved: false; current: string | null }> {
  const saved = await db.query(
    `UPDATE bookings SET status = 'awaiting_payment', stripe_session_id = $4, checkout_expires_at = $5, updated_date = now()
     WHERE id = $1 AND created_by_id = $2 AND status IN ('pending', 'awaiting_payment')
       AND stripe_session_id IS NOT DISTINCT FROM $3::text
     RETURNING id`,
    [id, userId, expectedSessionId, session.id, new Date(session.expiresAt).toISOString()],
  );
  if (saved.length) return { saved: true };
  const current = await getPayableBooking(id, userId);
  return { saved: false, current: current ? ((current.stripe_session_id as string | null) ?? null) : null };
}

/** La sesión venció o el pago asíncrono falló: la reserva vuelve a `pending` y se puede editar. */
export async function releaseBookingCheckout(stripeSessionId: string): Promise<boolean> {
  const rows = await db.query(
    `UPDATE bookings SET status = 'pending', stripe_session_id = NULL, checkout_expires_at = NULL, updated_date = now()
     WHERE stripe_session_id = $1 AND status = 'awaiting_payment' RETURNING id`,
    [stripeSessionId],
  );
  return rows.length > 0;
}

export type BookingPaymentResult = 'confirmed' | 'already_confirmed' | 'not_found' | 'amount_mismatch';

export function confirmBookingPayment(
  id: string,
  userId: string,
  stripeSessionId: string,
  paidCents: number,
  paymentIntentId: string | null,
): Promise<BookingPaymentResult> {
  return db.tx(async (q) => {
    const record = await lockOwned(q, 'bookings', id, userId);
    if (!record) return 'not_found';
    if (record.status === 'confirmed') {
      return record.stripe_session_id === stripeSessionId ? 'already_confirmed' : 'not_found';
    }
    // Un pago de una sesión que no es la vigente (otra pestaña, una sesión vieja) no confirma: se reembolsa.
    if (record.stripe_session_id && record.stripe_session_id !== stripeSessionId) return 'not_found';
    if (paidCents !== Math.round(Number(record.total_amount) * 100)) return 'amount_mismatch';
    await updateColumns(q, 'bookings', id, { status: 'confirmed', stripe_session_id: stripeSessionId, stripe_payment_intent_id: paymentIntentId });
    return 'confirmed';
  });
}
// ---------------------------------------------------------------------------
// Asesorías con pago (Fase 4): Connect, impartida → pago al asesor, cancelación con reembolso
//   Cada paso que mueve dinero primero "reclama" el cambio de estado con un UPDATE condicional
//   (solo una petición gana) y después habla con Stripe con una llave de idempotencia. Si Stripe
//   falla, el estado se revierte y el siguiente intento repite la misma llave.
// ---------------------------------------------------------------------------
/** Inicio de la sesión: día y hora en Saltillo. */
export function sessionStart(date: string, time: string): Date {
  // ponytail: UTC-6 fijo (México quitó el horario de verano en 2022); usa Intl si cambia.
  return new Date(`${date}T${time}:00-06:00`);
}

type ConnectInfo = { id: string; stripe_account_id: string | null; payouts_enabled: boolean; email: string };
export async function tutorConnectInfo(userId: string): Promise<ConnectInfo | null> {
  const [row] = await db.query(
    `SELECT t.id, t.stripe_account_id, t.payouts_enabled, u.email FROM tutor_profiles t JOIN users u ON u.id = t.created_by_id
     WHERE t.created_by_id = $1`,
    [userId],
  );
  return (row as ConnectInfo | undefined) ?? null;
}
/** Guarda la cuenta de Connect solo si el perfil no tenía una (dos clics no dejan dos). */
export async function saveTutorAccount(tutorId: string, accountId: string): Promise<string> {
  const [row] = await db.query(
    'UPDATE tutor_profiles SET stripe_account_id = coalesce(stripe_account_id, $2), updated_date = now() WHERE id = $1 RETURNING stripe_account_id',
    [tutorId, accountId],
  );
  return row.stripe_account_id;
}
export async function setTutorPayouts(accountId: string, enabled: boolean): Promise<void> {
  await db.query('UPDATE tutor_profiles SET payouts_enabled = $2, updated_date = now() WHERE stripe_account_id = $1', [accountId, enabled]);
}

/** El asesor marca la sesión como impartida; solo una vez empezada. */
export async function markBookingCompleted(tutorUserId: string, bookingId: string): Promise<boolean> {
  if (!UUID.test(bookingId)) return false;
  const rows = await db.query(
    `UPDATE bookings b SET status = 'completed', completed_at = now(), responded_at = coalesce(b.responded_at, now()), updated_date = now() FROM tutor_profiles t
     WHERE b.id = $1 AND b.tutor_id = t.id AND t.created_by_id = $2 AND b.status = 'confirmed' AND b.scheduled_at <= now()
     RETURNING b.id`,
    [bookingId, tutorUserId],
  );
  return rows.length > 0;
}

export type PayoutClaim = { id: string; amountCents: number; paymentIntentId: string; accountId: string };

/**
 * Reclama el pago al asesor: lo confirma el alumno (`studentId`) o pasaron 24 h desde "impartida".
 * El estado pasa a `paid_out` ANTES de transferir; si la transferencia falla, revertPayout lo regresa.
 */
export async function claimPayout(bookingId: string, studentId?: string): Promise<PayoutClaim | null> {
  if (!UUID.test(bookingId)) return null;
  const [row] = await db.query(
    `UPDATE bookings b SET status = 'paid_out', updated_date = now() FROM tutor_profiles t
     WHERE b.id = $1 AND t.id = b.tutor_id AND b.status = 'completed' AND t.stripe_account_id IS NOT NULL
       AND b.stripe_payment_intent_id IS NOT NULL
       AND (b.created_by_id = $2::uuid OR b.completed_at <= now() - $3 * interval '1 millisecond')
     RETURNING b.id, b.tutor_payout_cents, b.stripe_payment_intent_id, t.stripe_account_id`,
    [bookingId, studentId ?? null, PAYOUT_HOLD_MS],
  );
  return row
    ? { id: row.id, amountCents: row.tutor_payout_cents, paymentIntentId: row.stripe_payment_intent_id, accountId: row.stripe_account_id }
    : null;
}
export async function savePayoutTransfer(bookingId: string, transferId: string): Promise<void> {
  await db.query('UPDATE bookings SET stripe_transfer_id = $2, updated_date = now() WHERE id = $1', [bookingId, transferId]);
}
export async function revertPayout(bookingId: string): Promise<void> {
  await db.query(
    "UPDATE bookings SET status = 'completed', updated_date = now() WHERE id = $1 AND status = 'paid_out' AND stripe_transfer_id IS NULL",
    [bookingId],
  );
}
/** Sesiones impartidas cuyo plazo de 24 h ya pasó. */
export async function duePayouts(): Promise<string[]> {
  const rows = await db.query(
    "SELECT id FROM bookings WHERE status = 'completed' AND completed_at <= now() - $1 * interval '1 millisecond' LIMIT 100",
    [PAYOUT_HOLD_MS],
  );
  return rows.map((r) => r.id as string);
}

export type CancelClaim = { id: string; refundCents: number; payoutCents: number; paymentIntentId: string; accountId: string | null };

/**
 * Cancela una asesoría pagada antes de que empiece (decisión 8). Si cancela el asesor: reembolso
 * completo. El alumno con ≥ 12 h: completo; con menos: 50 %, y el asesor recibe la mitad de su tarifa.
 */
export function claimCancellation(bookingId: string, userId: string): Promise<CancelClaim | null> {
  if (!UUID.test(bookingId)) return Promise.resolve(null);
  return db.tx(async (q) => {
    const [b] = await q(
      `SELECT b.*, t.created_by_id AS tutor_user_id, t.stripe_account_id FROM bookings b JOIN tutor_profiles t ON t.id = b.tutor_id
       WHERE b.id = $1 FOR UPDATE OF b`,
      [bookingId],
    );
    const byStudent = b?.created_by_id === userId;
    if (!b || (!byStudent && b.tutor_user_id !== userId)) return null;
    if (b.status !== 'confirmed' || !b.stripe_payment_intent_id) {
      throw httpError(409, 'Solo se puede cancelar una asesoría pagada que aún no se imparte.');
    }
    const startsIn = Date.parse(b.scheduled_at) - Date.now();
    if (startsIn <= 0) throw httpError(409, 'La sesión ya empezó; si hubo un problema, escríbenos.');
    const totalCents = Math.round(Number(b.total_amount) * 100);
    const full = !byStudent || startsIn >= FULL_REFUND_NOTICE_MS;
    const refundCents = full ? totalCents : Math.round(totalCents * LATE_CANCEL_REFUND_RATE);
    const payoutCents = full ? 0 : Math.round(b.tutor_payout_cents * LATE_CANCEL_REFUND_RATE);
    await updateColumns(q, 'bookings', b.id, {
      status: 'cancelled', cancelled_at: new Date().toISOString(), refund_cents: refundCents,
      // Que el asesor cancele también es responder (decisión 4 de la Fase 7).
      ...(!byStudent && !b.responded_at && { responded_at: new Date().toISOString() }),
    });
    return { id: b.id, refundCents, payoutCents, paymentIntentId: b.stripe_payment_intent_id, accountId: b.stripe_account_id };
  });
}
export async function revertCancellation(bookingId: string): Promise<void> {
  await db.query(
    "UPDATE bookings SET status = 'confirmed', cancelled_at = NULL, refund_cents = NULL, updated_date = now() WHERE id = $1 AND status = 'cancelled'",
    [bookingId],
  );
}

// ---------------------------------------------------------------------------
// Pase de Parcial y Premium semestral (Fase 4): pagos únicos, sin suscripción
// ---------------------------------------------------------------------------
export type PurchaseKind = 'pass' | 'semester';

/** ¿Ya tiene ese acceso? Un semestral vigente cubre todo; un pase, su materia. */
export async function coveringPurchase(userId: string, kind: PurchaseKind, subjectId: string | null): Promise<boolean> {
  const rows = await db.query(
    `SELECT 1 FROM purchases WHERE user_id = $1 AND status = 'active' AND ends_at > now()
       AND (kind = 'semester' OR ($2 = 'pass' AND subject_id = $3))`,
    [userId, kind, subjectId],
  );
  return rows.length > 0;
}

/** La compra en pago de ese producto (crea una si no hay). Hay a lo más una, por el índice único. */
export async function openPurchase(
  userId: string,
  input: { kind: PurchaseKind; subjectId: string | null; amountCents: number; endsAt: Date },
): Promise<Row> {
  const [created] = await db.query(
    `INSERT INTO purchases (user_id, kind, subject_id, starts_at, ends_at, amount_cents) VALUES ($1, $2, $3, now(), $4, $5)
     ON CONFLICT (user_id, kind, coalesce(subject_id, '')) WHERE status = 'awaiting_payment' DO NOTHING RETURNING *`,
    [userId, input.kind, input.subjectId, input.endsAt.toISOString(), input.amountCents],
  );
  if (created) return created;
  const [open] = await db.query(
    "SELECT * FROM purchases WHERE user_id = $1 AND kind = $2 AND subject_id IS NOT DISTINCT FROM $3 AND status = 'awaiting_payment'",
    [userId, input.kind, input.subjectId],
  );
  return open;
}

/** Compare-and-set de la sesión, como attachCheckoutSession: si otro clic ya ligó una, no se pisa. */
export async function attachPurchaseSession(
  purchaseId: string,
  expectedSessionId: string | null,
  session: { id: string; expiresAt: number; amountCents: number; endsAt: Date },
): Promise<boolean> {
  const rows = await db.query(
    `UPDATE purchases SET stripe_session_id = $3, checkout_expires_at = $4, amount_cents = $5, ends_at = $6
     WHERE id = $1 AND status = 'awaiting_payment' AND stripe_session_id IS NOT DISTINCT FROM $2::text RETURNING id`,
    [purchaseId, expectedSessionId, session.id, new Date(session.expiresAt).toISOString(), session.amountCents, session.endsAt.toISOString()],
  );
  return rows.length > 0;
}

export type PurchaseResult = 'activated' | 'already_active' | 'not_found' | 'amount_mismatch' | 'expired';

/** Acredita el pago. Solo se llama con el dinero recibido (`paid`), nunca con un SPEI pendiente. */
export function activatePurchase(
  purchaseId: string,
  userId: string,
  stripeSessionId: string,
  paidCents: number,
  paymentIntentId: string | null,
): Promise<PurchaseResult> {
  if (!UUID.test(purchaseId) || !UUID.test(userId)) return Promise.resolve('not_found');
  return db.tx(async (q) => {
    const [p] = await q('SELECT * FROM purchases WHERE id = $1 AND user_id = $2 FOR UPDATE', [purchaseId, userId]);
    if (!p || p.stripe_session_id !== stripeSessionId) return 'not_found';
    if (p.status === 'active') return 'already_active';
    // `failed` también: una transferencia que llega después de darse por perdida se respeta.
    if (!['awaiting_payment', 'failed'].includes(p.status)) return 'not_found';
    if (paidCents !== p.amount_cents) return 'amount_mismatch';
    const span = p.kind === 'pass' ? passWindow() : { starts: new Date(), ends: new Date(p.ends_at) };
    if (span.ends.getTime() <= span.starts.getTime()) return 'expired';
    await q("UPDATE purchases SET status = 'active', starts_at = $2, ends_at = $3, stripe_payment_intent_id = $4 WHERE id = $1", [
      p.id, span.starts.toISOString(), span.ends.toISOString(), paymentIntentId,
    ]);
    return 'activated';
  });
}

/** La sesión venció o la transferencia falló: la compra queda `failed` y se puede volver a intentar. */
export async function failPurchaseCheckout(stripeSessionId: string): Promise<void> {
  await db.query("UPDATE purchases SET status = 'failed' WHERE stripe_session_id = $1 AND status = 'awaiting_payment'", [stripeSessionId]);
}

/** Reembolso completo o contracargo: se revoca el acceso o se congela el pago al asesor. */
export async function revokeByPaymentIntent(paymentIntentId: string, status: 'refunded' | 'disputed'): Promise<void> {
  const bookingFrom = status === 'disputed'
    ? "'confirmed', 'completed', 'reported', 'paid_out', 'cancelled'"
    : "'confirmed', 'completed', 'reported'";
  await db.tx(async (q) => {
    await q("UPDATE purchases SET status = $2 WHERE stripe_payment_intent_id = $1 AND status IN ('active', 'expired')", [paymentIntentId, status]);
    await q(`UPDATE bookings SET status = $2, updated_date = now() WHERE stripe_payment_intent_id = $1 AND status IN (${bookingFrom})`, [
      paymentIntentId, status,
    ]);
  });
}

/** Lo que ve el alumno de su plan: el trial y las compras vigentes o en pago. */
export async function planSummary(userId: string): Promise<{ trial_ends_at: string | null; purchases: Row[] }> {
  const [user] = await db.query('SELECT trial_ends_at FROM users WHERE id = $1', [userId]);
  const purchases = await db.query(
    `SELECT id, kind, subject_id, status, starts_at, ends_at, amount_cents FROM purchases
     WHERE user_id = $1 AND status IN ('active', 'awaiting_payment') AND ends_at > now() ORDER BY ends_at`,
    [userId],
  );
  return { trial_ends_at: user?.trial_ends_at ?? null, purchases };
}

export function removeRecord(entity: string, id: string, userId: string): Promise<boolean> {
  const table = tableOf(entity);
  return db.tx(async (q) => {
    const record = await lockOwned(q, table, id, userId);
    if (!record) return false;
    // Una reserva pagada es un registro contable: no se puede borrar.
    if (entity === 'Booking' && !['pending', 'requested', 'declined'].includes(record.status)) {
      throw httpError(409, record.status === 'awaiting_payment'
        ? 'Hay un pago en curso para esta reserva; espera a que termine o venza.'
        : 'Solo puedes eliminar reservas pendientes.');
    }
    if (entity === 'TutorProfile') {
      // Con reservas pagadas o en pago, borrar el perfil dejaría al alumno sin a quién reclamar (C-1, M-8).
      const [{ active }] = await q(
        "SELECT count(*)::int AS active FROM bookings WHERE tutor_id = $1 AND status NOT IN ('pending', 'requested', 'declined')",
        [id],
      );
      // ponytail: con historial de cobros el perfil no se borra (la FK es RESTRICT); borrado lógico si hace falta.
      if (active > 0) throw httpError(409, 'Tu perfil tiene asesorías cobradas o en pago; escríbenos para darlo de baja.');
      // Lo que no tiene dinero de por medio (solicitudes, rechazadas, sin pagar) se va con el perfil (la FK es RESTRICT).
      await q("DELETE FROM bookings WHERE tutor_id = $1 AND status IN ('pending', 'requested', 'declined')", [id]);
    }
    await q(`DELETE FROM ${table} WHERE id = $1`, [id]);
    if (entity === 'TutorProfile') await updateColumns(q, 'users', userId, { is_tutor: false });
    return true;
  });
}

// ---------------------------------------------------------------------------
// Fase 5: embudo (eventos propios), auditoría de admin, asesores, pagos y encuesta del parcial
// ---------------------------------------------------------------------------
export const EVENT_NAMES = [
  'landing_view', 'signup', 'photo_uploaded', 'hint_received', 'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey', 'csp_violation',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** Registra un evento del embudo. Nunca lanza: la analítica no puede tumbar una petición. */
export async function trackEvent(name: EventName, who: { userId?: string | null; anonId?: string | null }, props: Record<string, unknown> = {}): Promise<void> {
  try {
    await db.query('INSERT INTO events (name, user_id, anon_id, props) VALUES ($1, $2, $3, $4)', [
      name, who.userId && UUID.test(who.userId) ? who.userId : null, who.anonId ?? null, JSON.stringify(props),
    ]);
  } catch (error) {
    console.error(`[events] No se pudo guardar ${name}:`, error instanceof Error ? error.message : error);
  }
}

/** Al registrarse, las visitas anónimas de ese navegador quedan ligadas a la cuenta. */
export async function linkAnonEvents(anonId: string, userId: string): Promise<void> {
  await db.query('UPDATE events SET user_id = $2 WHERE anon_id = $1 AND user_id IS NULL', [anonId, userId]);
}

export async function logAdminAction(
  adminId: string,
  action: string,
  target: { type: string; id: string },
  detail: Record<string, unknown> | null = null,
): Promise<void> {
  await db.query('INSERT INTO admin_actions (admin_id, action, target_type, target_id, detail) VALUES ($1, $2, $3, $4, $5)', [
    adminId, action, target.type, target.id, detail && JSON.stringify(detail),
  ]);
}

export const recentAdminActions = () =>
  db.query(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, u.email AS admin_email
     FROM admin_actions a JOIN users u ON u.id = a.admin_id ORDER BY a.created_at DESC LIMIT 100`,
  );

/** Todos los asesores con su correo y las materias que declararon, para revisarlos. */
export async function adminTutors(): Promise<Row[]> {
  return db.query(
    `SELECT t.id, t.full_name, t.hourly_rate, t.verified, t.active, t.payouts_enabled, t.total_sessions, t.created_date,
       u.email, u.email_verified_at IS NOT NULL AS email_verified,
       coalesce((SELECT json_agg(json_build_object('subject_id', c.subject_id, 'professor_name', p.full_name,
                   'term_taken', c.term_taken, 'grade', c.grade, 'verified', c.verified) ORDER BY c.subject_id)
                 FROM tutor_courses c LEFT JOIN professors p ON p.id = c.professor_id WHERE c.tutor_id = t.id), '[]') AS courses
     FROM tutor_profiles t JOIN users u ON u.id = t.created_by_id
     ORDER BY t.verified, t.created_date DESC LIMIT 500`,
  );
}

export function setTutorFlags(tutorId: string, flags: { verified?: boolean; active?: boolean }): Promise<boolean> {
  if (!UUID.test(tutorId)) return Promise.resolve(false);
  return db.tx(async (q) => {
    const rows = await q(
      `UPDATE tutor_profiles SET verified = coalesce($2, verified), active = coalesce($3, active), updated_date = now()
       WHERE id = $1 RETURNING id`,
      [tutorId, flags.verified ?? null, flags.active ?? null],
    );
    // Desactivar cierra lo que no tiene dinero de por medio; lo pagado se atiende desde "Pagos".
    if (rows.length && flags.active === false) {
      await q("UPDATE bookings SET status = 'declined', updated_date = now() WHERE tutor_id = $1 AND status IN ('requested', 'pending')", [tutorId]);
    }
    return rows.length > 0;
  });
}

export async function setTutorCourseVerified(tutorId: string, subjectId: string, verified: boolean): Promise<boolean> {
  if (!UUID.test(tutorId)) return false;
  const rows = await db.query('UPDATE tutor_courses SET verified = $3 WHERE tutor_id = $1 AND subject_id = $2 RETURNING tutor_id', [
    tutorId, subjectId, verified,
  ]);
  return rows.length > 0;
}

/** Lo que pide atención en pagos: compras atoradas, disputas, transferencias pendientes y lo reembolsable. */
export async function paymentsOverview() {
  const [stuck, disputed, payouts, refundable, reported] = await Promise.all([
    db.query(
      `SELECT p.id, p.kind, p.subject_id, p.amount_cents, p.stripe_session_id, p.created_date, u.email
       FROM purchases p JOIN users u ON u.id = p.user_id
       WHERE p.status = 'awaiting_payment' AND p.stripe_session_id IS NOT NULL AND p.created_date < now() - interval '1 hour'
       ORDER BY p.created_date LIMIT 200`,
    ),
    db.query(
      `SELECT b.id, b.tutor_name, b.total_amount, b.status, b.stripe_payment_intent_id, b.updated_date, u.email
       FROM bookings b JOIN users u ON u.id = b.created_by_id WHERE b.status = 'disputed' ORDER BY b.updated_date DESC LIMIT 200`,
    ),
    // Impartidas sin pagar todavía, y cancelaciones tardías cuya mitad para el asesor no salió.
    db.query(
      `SELECT b.id, b.tutor_name, b.status, b.tutor_payout_cents, b.completed_at, b.cancelled_at, t.payouts_enabled
       FROM bookings b JOIN tutor_profiles t ON t.id = b.tutor_id
       WHERE b.status = 'completed'
          OR (b.status = 'cancelled' AND b.stripe_transfer_id IS NULL AND b.refund_cents < round(b.total_amount * 100))
       ORDER BY coalesce(b.completed_at, b.cancelled_at) LIMIT 200`,
    ),
    db.query(
      `SELECT 'purchase' AS type, p.id, p.kind AS label, p.amount_cents, p.created_date, u.email FROM purchases p
         JOIN users u ON u.id = p.user_id WHERE p.status = 'active' AND p.stripe_payment_intent_id IS NOT NULL
       UNION ALL
       SELECT 'booking', b.id, b.tutor_name, round(b.total_amount * 100)::int, b.created_date, u.email FROM bookings b
         JOIN users u ON u.id = b.created_by_id WHERE b.status IN ('confirmed', 'completed') AND b.stripe_payment_intent_id IS NOT NULL
       ORDER BY created_date DESC LIMIT 100`,
    ),
    // "El asesor no se presentó": pago congelado hasta que un admin decida.
    db.query(
      `SELECT b.id, b.tutor_name, b.total_amount, b.tutor_payout_cents, b.scheduled_at, b.completed_at, b.no_show_reported_at,
         u.email, tu.email AS tutor_email
       FROM bookings b JOIN users u ON u.id = b.created_by_id
       JOIN tutor_profiles t ON t.id = b.tutor_id JOIN users tu ON tu.id = t.created_by_id
       WHERE b.status = 'reported' ORDER BY b.no_show_reported_at LIMIT 200`,
    ),
  ]);
  return { stuck, disputed, payouts, refundable, reported };
}

/**
 * Reclama un reembolso manual ANTES de llamar a Stripe: el estado pasa a `refunded` con un UPDATE
 * condicional. claimPayout exige `completed`, así que el reembolso y el pago al asesor se excluyen.
 */
export async function claimAdminRefund(type: 'purchase' | 'booking', id: string): Promise<{ pi: string; previous: string } | null> {
  if (!UUID.test(id)) return null;
  const table = type === 'purchase' ? 'purchases' : 'bookings';
  const from = type === 'purchase' ? "('active')" : "('confirmed', 'completed', 'reported')";
  const [row] = await db.query(
    `UPDATE ${table} x SET status = 'refunded' FROM (SELECT id, status FROM ${table} WHERE id = $1 FOR UPDATE) old
     WHERE x.id = old.id AND old.status IN ${from} AND x.stripe_payment_intent_id IS NOT NULL
     RETURNING x.stripe_payment_intent_id AS pi, old.status AS previous`,
    [id],
  );
  return row ? { pi: row.pi, previous: row.previous } : null;
}
export async function revertAdminRefund(type: 'purchase' | 'booking', id: string, previous: string): Promise<void> {
  await db.query(`UPDATE ${type === 'purchase' ? 'purchases' : 'bookings'} SET status = $2 WHERE id = $1 AND status = 'refunded'`, [id, previous]);
}

/** Embudo por semana (últimas 12) y la encuesta "¿pasaste el parcial?". */
export async function funnelReport(term: string) {
  const [weeks, surveys, firstHint, trials, passBySubject, coverage, tutorSupply, responseTime, parcialRetention, refs] = await Promise.all([
    db.query('SELECT week, visitas, registros, primera_duda_resuelta, pagos FROM funnel_weekly ORDER BY week DESC LIMIT 12'),
    db.query(
      `SELECT subject_id, term, count(*)::int AS answers, count(*) FILTER (WHERE passed)::int AS passed
       FROM parcial_surveys GROUP BY subject_id, term ORDER BY term DESC, subject_id`,
    ),
    // Fase 6: tiempo (mediana, minutos) entre el registro y la primera pista con 👍, por semana de registro.
    db.query(
      `WITH s AS (SELECT user_id, min(created_at) AS at FROM events WHERE name = 'signup' AND user_id IS NOT NULL GROUP BY user_id),
            h AS (SELECT user_id, min(created_at) AS at FROM events WHERE name = 'hint_helpful' AND user_id IS NOT NULL GROUP BY user_id)
       SELECT date_trunc('week', s.at) AS week, count(*)::int AS users,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM h.at - s.at)) / 60)::numeric, 1) AS median_minutes
       FROM s JOIN h USING (user_id) WHERE h.at >= s.at GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
    ),
    // Trial → pago: de quienes empezaron el trial esa semana, cuántos pagaron en los 30 días siguientes.
    db.query(
      `SELECT date_trunc('week', u.trial_started_at) AS week, count(*)::int AS trials,
         count(*) FILTER (WHERE EXISTS (SELECT 1 FROM events e WHERE e.user_id = u.id AND e.name = 'paid'
           AND e.created_at BETWEEN u.trial_started_at AND u.trial_started_at + interval '30 days'))::int AS paid
       FROM users u WHERE u.trial_started_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
    ),
    // Conversión a Pase por materia: quienes subieron foto de esa materia contra quienes compraron su Pase.
    db.query(
      `SELECT p.subject_id, count(DISTINCT p.user_id)::int AS photo_users, count(DISTINCT e.user_id)::int AS pass_buyers
       FROM (SELECT DISTINCT user_id, props->>'subject_id' AS subject_id FROM events
             WHERE name = 'photo_uploaded' AND user_id IS NOT NULL) p
       LEFT JOIN events e ON e.user_id = p.user_id AND e.name = 'paid' AND e.props->>'kind' = 'pass'
         AND e.props->>'subject_id' = p.subject_id
       GROUP BY 1 ORDER BY 1`,
    ),
    // Fase 7. Cobertura de Cátedra: de los pares materia × profe que declararon los alumnos este semestre,
    // cuántos tienen un formato aprobado.
    db.query(
      `SELECT c.subject_id, count(*)::int AS pairs,
         count(*) FILTER (WHERE EXISTS (SELECT 1 FROM eval_formats f WHERE f.subject_id = c.subject_id
           AND f.professor_id = c.professor_id AND f.status = 'approved'))::int AS covered
       FROM (SELECT DISTINCT subject_id, professor_id FROM user_courses WHERE term = $1 AND professor_id IS NOT NULL) c
       JOIN professors p ON p.id = c.professor_id AND p.status = 'approved'
       GROUP BY 1 ORDER BY 1`,
      [term],
    ),
    // Asesores activos (con correo verificado) por materia y profe con que la llevaron.
    db.query(
      `SELECT c.subject_id, coalesce(p.full_name, '(sin profe)') AS professor_name, count(*)::int AS tutors,
         count(*) FILTER (WHERE c.verified)::int AS verified
       FROM tutor_courses c JOIN tutor_profiles t ON t.id = c.tutor_id AND t.active
       JOIN users u ON u.id = t.created_by_id AND u.email_verified_at IS NOT NULL
       LEFT JOIN professors p ON p.id = c.professor_id
       GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
    ),
    // Tiempo de respuesta del asesor: mediana en horas desde la solicitud, por semana.
    db.query(
      `SELECT date_trunc('week', created_date) AS week, count(*)::int AS requests, count(responded_at)::int AS answered,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM responded_at - created_date))
           FILTER (WHERE responded_at IS NOT NULL) / 3600)::numeric, 1) AS median_hours
       FROM bookings WHERE status <> 'pending' AND status <> 'awaiting_payment'
       GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
    ),
    // Retención por semana de parciales: alumno × parcial ya pasado de su profe (mi parcial), y si subió
    // una foto de esa materia en los 7 días previos.
    db.query(
      `WITH p AS (
         SELECT c.user_id, c.subject_id, d AS parcial
         FROM user_courses c
         JOIN LATERAL (SELECT f.parcial_dates FROM eval_formats f
                       WHERE f.professor_id = c.professor_id AND f.subject_id = c.subject_id AND f.status = 'approved'
                       ORDER BY (f.term = c.term) DESC, f.created_date DESC LIMIT 1) f ON true
         CROSS JOIN LATERAL unnest(f.parcial_dates) AS d
         WHERE c.term = $1 AND d IS NOT NULL AND d < current_date)
       SELECT subject_id, count(*)::int AS student_parciales,
         count(*) FILTER (WHERE EXISTS (SELECT 1 FROM events e WHERE e.user_id = p.user_id AND e.name = 'photo_uploaded'
           AND e.props->>'subject_id' = p.subject_id AND e.created_at >= p.parcial - 7 AND e.created_at < p.parcial))::int AS active_before
       FROM p GROUP BY 1 ORDER BY 1`,
      [term],
    ),
    // De dónde llegan: visitas y registros por ?ref= (la visita queda ligada a la cuenta al registrarse).
    db.query(
      `SELECT v.props->>'ref' AS ref, count(DISTINCT coalesce(v.user_id::text, v.anon_id))::int AS visitors,
         count(DISTINCT s.user_id)::int AS signups
       FROM events v LEFT JOIN events s ON s.user_id = v.user_id AND s.name = 'signup'
       WHERE v.name = 'landing_view' AND v.props ? 'ref'
       GROUP BY 1 ORDER BY 3 DESC`,
    ),
  ]);
  return { weeks, surveys, firstHint, trials, passBySubject, coverage, tutorSupply, responseTime, parcialRetention, refs };
}

/** Una respuesta por materia y semestre; la segunda no cambia nada. */
export async function saveParcialSurvey(userId: string, input: { subject_id: string; term: string; passed: boolean }): Promise<boolean> {
  const rows = await db.query(
    `INSERT INTO parcial_surveys (user_id, subject_id, term, passed) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [userId, input.subject_id, input.term, input.passed],
  );
  return rows.length > 0;
}

// ---- Fase 6: "el asesor no se presentó" -----------------------------------
/**
 * El alumno reporta que el asesor no llegó: la reserva pasa a `reported` y el pago queda congelado
 * (claimPayout exige `completed`). Plazo: 24 h desde la hora de la sesión o, si el asesor ya la marcó
 * como impartida, mientras corran las 24 h antes del pago.
 */
export async function reportNoShow(studentId: string, bookingId: string): Promise<boolean> {
  if (!UUID.test(bookingId)) return false;
  const rows = await db.query(
    `UPDATE bookings SET status = 'reported', no_show_reported_at = now(), updated_date = now()
     WHERE id = $1 AND created_by_id = $2 AND stripe_payment_intent_id IS NOT NULL AND (
       (status = 'confirmed' AND scheduled_at <= now() AND now() < scheduled_at + $3 * interval '1 millisecond')
       OR (status = 'completed' AND completed_at > now() - $3 * interval '1 millisecond'))
     RETURNING id`,
    [bookingId, studentId, PAYOUT_HOLD_MS],
  );
  return rows.length > 0;
}

/** El admin decide que sí se impartió: vuelve a `completed` con el plazo ya vencido, para pagar en seguida. */
export async function releaseReported(bookingId: string): Promise<boolean> {
  if (!UUID.test(bookingId)) return false;
  const rows = await db.query(
    `UPDATE bookings SET status = 'completed', completed_at = now() - $2 * interval '1 millisecond', updated_date = now()
     WHERE id = $1 AND status = 'reported' RETURNING id`,
    [bookingId, PAYOUT_HOLD_MS + 1000],
  );
  return rows.length > 0;
}

/** Mitad de una cancelación tardía cuya transferencia falló: lo necesario para reintentarla. */
export async function latePayoutRetry(bookingId: string): Promise<PayoutClaim | null> {
  if (!UUID.test(bookingId)) return null;
  const [row] = await db.query(
    `SELECT b.id, b.tutor_payout_cents, b.stripe_payment_intent_id, t.stripe_account_id FROM bookings b
     JOIN tutor_profiles t ON t.id = b.tutor_id
     WHERE b.id = $1 AND b.status = 'cancelled' AND b.stripe_transfer_id IS NULL AND t.stripe_account_id IS NOT NULL
       AND b.refund_cents < round(b.total_amount * 100)`,
    [bookingId],
  );
  return row
    ? { id: row.id, amountCents: Math.round(row.tutor_payout_cents * LATE_CANCEL_REFUND_RATE), paymentIntentId: row.stripe_payment_intent_id, accountId: row.stripe_account_id }
    : null;
}

/** Cierra todas las sesiones de la cuenta (B-7): los tokens llevan la versión y dejan de valer. */
export async function bumpTokenVersion(userId: string): Promise<void> {
  await db.query('UPDATE users SET token_version = token_version + 1, updated_date = now() WHERE id = $1', [userId]);
}

/** Retención de `events` (decisión 4 de la Fase 6): 13 meses. */
export async function purgeOldEvents(): Promise<number> {
  return (await db.query("DELETE FROM events WHERE created_at < now() - interval '13 months' RETURNING id")).length;
}

// ---- Fase 7: "revisado por" ------------------------------------------------
export const contentHash = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Un admin registra que un asesor revisó un ejercicio o la ficha de un simulador. El asesor debe estar
 * verificado, activo y tener ESA materia con kárdex verificado: el distintivo no dice nada que no se comprobó.
 */
export async function reviewContent(adminId: string, contentId: string, tutorId: string): Promise<'ok' | 'no_content' | 'not_eligible'> {
  const entry = CONTENT.get(contentId);
  if (!entry || entry.kind === 'live') return 'no_content';
  if (!UUID.test(tutorId)) return 'not_eligible';
  const [eligible] = await db.query(
    `SELECT 1 FROM tutor_profiles t JOIN tutor_courses c ON c.tutor_id = t.id AND c.subject_id = $2 AND c.verified
     WHERE t.id = $1 AND t.verified AND t.active`,
    [tutorId, entry.subjectId],
  );
  if (!eligible) return 'not_eligible';
  await db.query(
    `INSERT INTO content_reviews (content_id, subject_id, content_hash, tutor_id, reviewed_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (content_id) DO UPDATE SET content_hash = EXCLUDED.content_hash, tutor_id = EXCLUDED.tutor_id,
       reviewed_by = EXCLUDED.reviewed_by, reviewed_at = now()`,
    [contentId, entry.subjectId, contentHash(entry.text), tutorId, adminId],
  );
  return 'ok';
}

/** Revisiones vigentes de una materia (el contenido no cambió desde que se revisó). Sin correos. */
export async function publicReviews(subjectId: string): Promise<Array<{ content_id: string; tutor_name: string; reviewed_at: string }>> {
  const rows = await db.query(
    `SELECT r.content_id, r.content_hash, r.reviewed_at, t.full_name AS tutor_name
     FROM content_reviews r JOIN tutor_profiles t ON t.id = r.tutor_id WHERE r.subject_id = $1`,
    [subjectId],
  );
  return rows
    .filter((r) => CONTENT.has(r.content_id) && contentHash(CONTENT.get(r.content_id)!.text) === r.content_hash)
    .map(({ content_id, tutor_name, reviewed_at }) => ({ content_id, tutor_name, reviewed_at }));
}

/** Panel: cada ejercicio y simulador con su estado de revisión, y quién puede revisar cada materia. */
export async function adminContent() {
  const [reviews, reviewers] = await Promise.all([
    db.query(
      `SELECT r.content_id, r.content_hash, r.reviewed_at, t.full_name AS tutor_name, t.active AS tutor_active
       FROM content_reviews r JOIN tutor_profiles t ON t.id = r.tutor_id`,
    ),
    db.query(
      `SELECT c.subject_id, t.id, t.full_name FROM tutor_courses c JOIN tutor_profiles t ON t.id = c.tutor_id
       WHERE c.verified AND t.verified AND t.active ORDER BY t.full_name`,
    ),
  ]);
  const byId = new Map(reviews.map((r) => [r.content_id as string, r]));
  const items = [...CONTENT.values()].filter((e) => e.kind !== 'live').map((e) => {
    const r = byId.get(e.id);
    const status = !r ? 'none' : r.content_hash === contentHash(e.text) ? 'ok' : 'stale';
    return { id: e.id, subject_id: e.subjectId, kind: e.kind, label: e.label, status, tutor_name: r?.tutor_name ?? null, tutor_active: r?.tutor_active ?? null, reviewed_at: r?.reviewed_at ?? null };
  });
  return { items, reviewers };
}
