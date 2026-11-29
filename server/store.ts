import { createHash } from 'node:crypto';
import { columns, db, type Query, type Row } from './db.js';
import { config } from './config.js';
import {
  AI_CALL_COST_CENTS,
  DAILY_XP_CAP,
  FREE_DAILY_3D_CREDITS,
  FREE_DAILY_AI_CALLS,
  PREMIUM_DAILY_AI_CALLS,
  MAX_HOURLY_RATE_MXN,
  MIN_HOURLY_RATE_MXN,
  levelFromXp,
  priceBooking,
} from './pricing.js';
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
  subscription_status: 'free' | 'premium';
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
  daily_3d_credits: number;
  daily_reset_date: string | null;
  /** Contadores internos de reglas de negocio (no editables por el cliente). */
  xp_today: number;
  xp_today_date: string | null;
  xp_diagnostic_awarded: boolean;
  /** Versión de credenciales: al cambiar la contraseña se incrementa y revoca todos los JWT previos. */
  token_version: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_event_at: number | null;
  email_verified_at: string | null;
  ai_calls_today: number;
  ai_calls_date: string | null;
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
  ProfInsight: 'prof_insights',
  SubjectEvalConfig: 'subject_eval_configs',
  TutorProfile: 'tutor_profiles',
  UserProgress: 'user_progress',
  GuestFeedback: 'guest_feedback',
};
const clientEntities = new Set(Object.keys(TABLES).filter((e) => e !== 'GuestFeedback'));
const publicReadEntities = new Set(['TutorProfile', 'ProfInsight']);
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
    stripe_subscription_id: _subscription,
    stripe_event_at: _eventAt,
    ai_calls_today: _aiCalls,
    ai_calls_date: _aiDate,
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

export async function createUser(email: string, passwordHash: string): Promise<UserRecord> {
  const user = await firstUser(
    // full_name vacío: la parte local del correo suele ser la matrícula y no debe publicarse.
    `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, '')
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [email, passwordHash],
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

// ---- Reglas de negocio que el servidor posee (XP, racha, créditos 3D) ------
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

export function consume3DCredit(
  userId: string,
  today: string,
): Promise<{ allowed: boolean; used: number; remaining: number; premium: boolean } | null> {
  return db.tx(async (q) => {
    const user = await lockUser(q, userId);
    if (!user) return null;
    if (user.subscription_status === 'premium') {
      return { allowed: true, used: 0, remaining: FREE_DAILY_3D_CREDITS, premium: true };
    }
    const used = user.daily_reset_date === today ? user.daily_3d_credits : 0;
    if (used >= FREE_DAILY_3D_CREDITS) return { allowed: false, used, remaining: 0, premium: false };
    await updateColumns(q, 'users', user.id, { daily_3d_credits: used + 1, daily_reset_date: today });
    return { allowed: true, used: used + 1, remaining: FREE_DAILY_3D_CREDITS - used - 1, premium: false };
  });
}

// ---- Suscripciones (alimentado por el webhook de Stripe) -------------------
export function applySubscriptionState(
  userId: string,
  state: { entitled: boolean; customerId?: string; subscriptionId?: string; eventAt: number },
): Promise<'applied' | 'stale' | 'ignored' | 'no_user'> {
  return db.tx(async (q) => {
    const user = await lockUser(q, userId);
    if (!user) return 'no_user';
    // Eventos fuera de orden: ignora los más antiguos que el último aplicado.
    if (user.stripe_event_at != null && state.eventAt < user.stripe_event_at) return 'stale';
    // Un evento de cancelación de una suscripción antigua no debe quitar la vigente.
    if (
      !state.entitled &&
      state.subscriptionId &&
      user.stripe_subscription_id &&
      user.stripe_subscription_id !== state.subscriptionId
    ) {
      return 'ignored';
    }
    await updateColumns(q, 'users', user.id, {
      subscription_status: state.entitled ? 'premium' : 'free',
      stripe_event_at: state.eventAt,
      ...(state.customerId && { stripe_customer_id: state.customerId }),
      ...(state.subscriptionId &&
        (state.entitled || !user.stripe_subscription_id) && { stripe_subscription_id: state.subscriptionId }),
    });
    return 'applied';
  });
}

export const hasProcessedStripeEvent = async (eventId: string) =>
  (await db.query('SELECT 1 FROM stripe_events WHERE event_id = $1', [eventId])).length > 0;
export async function markStripeEventProcessed(eventId: string): Promise<void> {
  await db.query('INSERT INTO stripe_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [eventId]);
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
  | { ok: true; remaining: number }
  | { ok: false; reason: 'no_user' | 'unverified' | 'quota' | 'budget' };

/**
 * Reserva una llamada a la IA ANTES de llamar al proveedor. Bloquea la fila del usuario
 * (igual que consume3DCredit), así que la cuota se respeta entre peticiones simultáneas
 * y entre instancias. El tope global se cuenta en ai_usage_daily.
 */
export function consumeAiCall(userId: string, today: string): Promise<AiCallResult> {
  return db.tx(async (q) => {
    const user = await lockUser(q, userId);
    if (!user) return { ok: false, reason: 'no_user' };
    if (!user.email_verified_at) return { ok: false, reason: 'unverified' };
    const limit = user.subscription_status === 'premium' ? PREMIUM_DAILY_AI_CALLS : FREE_DAILY_AI_CALLS;
    const used = user.ai_calls_date === today ? user.ai_calls_today : 0;
    if (used >= limit) return { ok: false, reason: 'quota' };
    // El UPSERT también bloquea la fila del día: el tope global no se rebasa con usuarios en paralelo.
    const [day] = await q(
      'INSERT INTO ai_usage_daily (day) VALUES ($1) ON CONFLICT (day) DO UPDATE SET day = EXCLUDED.day RETURNING cost_cents',
      [today],
    );
    if (day.cost_cents + AI_CALL_COST_CENTS > config.ai.dailyBudgetCents) return { ok: false, reason: 'budget' };
    await q('UPDATE ai_usage_daily SET calls = calls + 1, cost_cents = cost_cents + $2 WHERE day = $1', [
      today,
      AI_CALL_COST_CENTS,
    ]);
    await updateColumns(q, 'users', user.id, { ai_calls_today: used + 1, ai_calls_date: today });
    return { ok: true, remaining: limit - used - 1 };
  });
}

/** Devuelve la llamada reservada si el proveedor falló: una caída suya no le cuesta cuota al alumno. */
export async function refundAiCall(userId: string, today: string): Promise<void> {
  await db.tx(async (q) => {
    await q(
      'UPDATE users SET ai_calls_today = greatest(ai_calls_today - 1, 0) WHERE id = $1 AND ai_calls_date = $2',
      [userId, today],
    );
    await q(
      'UPDATE ai_usage_daily SET calls = greatest(calls - 1, 0), cost_cents = greatest(cost_cents - $2, 0) WHERE day = $1',
      [today, AI_CALL_COST_CENTS],
    );
  });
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
): Promise<{ id: string; history: ChatTurn[] }> {
  if (conversationId && UUID.test(conversationId)) {
    const [own] = await db.query('SELECT id FROM ai_conversations WHERE id = $1 AND user_id = $2', [conversationId, userId]);
    if (own) {
      const rows = await db.query(
        'SELECT role, content FROM ai_messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2',
        [own.id, HISTORY_MESSAGES],
      );
      return { id: own.id, history: rows.reverse() as ChatTurn[] };
    }
  }
  const [created] = await db.query('INSERT INTO ai_conversations (user_id, context) VALUES ($1, $2) RETURNING id', [
    userId,
    context,
  ]);
  return { id: created.id, history: [] };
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
// Entidades genéricas
// ---------------------------------------------------------------------------
/** Columnas de autoría que nunca salen en las entidades de lectura pública. */
const AUTHOR_FIELDS = new Set(['created_by', 'created_by_id', 'created_by_name']);

/**
 * Columnas vacías (NULL) se omiten, como en el JSON anterior; el correo del autor ni se guarda.
 * En las entidades públicas (Cátedra, Asesores) tampoco sale quién es el autor.
 */
export function toClientRecord(record: RecordData, entity: string) {
  const hidden = publicReadEntities.has(entity) ? AUTHOR_FIELDS : new Set(['created_by']);
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => value !== null && !hidden.has(key)));
}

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
      (publicReadEntities.has(entity) && AUTHOR_FIELDS.has(key)) ||
      !['string', 'number', 'boolean'].includes(typeof value)
    ) {
      throw httpError(400, 'Filtro de consulta no permitido.');
    }
  }
  const sortField = sort?.replace(/^-/, '') ?? '';
  if (sort && (!SORT_FIELD.test(sort) || sortField === 'created_by' || (publicReadEntities.has(entity) && AUTHOR_FIELDS.has(sortField)))) {
    throw httpError(400, 'Orden no permitido.');
  }

  const where: string[] = [];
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
  input: { tutor_id: string; subject?: string; date: string; hours: number },
): Promise<RecordData> {
  return db.tx(async (q) => {
    // El bloqueo del alumno serializa sus reservas: el tope de pendientes no se puede rebasar en paralelo.
    if (!(await lockUser(q, userId))) throw httpError(401, 'Sesión no válida.');
    const [tutor] = UUID.test(input.tutor_id)
      ? await q('SELECT * FROM tutor_profiles WHERE id = $1', [input.tutor_id])
      : [];
    if (!tutor) throw httpError(404, 'El asesor no existe.');
    if (tutor.created_by_id === userId) throw httpError(400, 'No puedes agendar una asesoría contigo mismo.');

    const offered: string[] = Array.isArray(tutor.subjects_offered) ? tutor.subjects_offered : [];
    const subject = input.subject || offered[0] || '';
    if (offered.length && !offered.includes(subject)) throw httpError(400, 'El asesor no ofrece esa materia.');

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
      "SELECT count(*)::int AS pending FROM bookings WHERE created_by_id = $1 AND status IN ('pending', 'awaiting_payment')",
      [userId],
    );
    if (pending >= 10) throw httpError(429, 'Tienes demasiadas reservas pendientes. Págalas o elimínalas primero.');

    const price = priceBooking(rate, input.hours);
    return insertRecord(q, 'Booking', userId, {
      tutor_id: input.tutor_id,
      tutor_name: String(tutor.full_name ?? 'Asesor'),
      subject,
      date: input.date,
      hours: input.hours,
      total_amount: price.totalAmount,
      platform_commission: price.platformCommission,
      status: 'pending',
    });
  });
}

const PROTECTED_FIELDS = new Set([
  'id', 'created_by_id', 'created_by', 'created_by_name', 'created_date', 'updated_date',
  'status', 'stripe_session_id', 'checkout_expires_at', 'verified', 'sponsored', 'rating', 'total_sessions',
  'total_amount', 'platform_commission', 'tutor_id', 'tutor_name',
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
    if (entity === 'Booking' && record.status !== 'pending') {
      throw httpError(409, record.status === 'awaiting_payment'
        ? 'Hay un pago en curso para esta reserva; espera a que termine o venza.'
        : 'Solo puedes modificar reservas pendientes.');
    }
    const safe = Object.fromEntries(
      Object.entries(data).filter(([field, value]) => !PROTECTED_FIELDS.has(field) && columnType(table, field) && value !== undefined),
    );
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
    "SELECT * FROM bookings WHERE id = $1 AND created_by_id = $2 AND status IN ('pending', 'awaiting_payment')",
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
    await updateColumns(q, 'bookings', id, { status: 'confirmed', stripe_session_id: stripeSessionId });
    return 'confirmed';
  });
}

export function removeRecord(entity: string, id: string, userId: string): Promise<boolean> {
  const table = tableOf(entity);
  return db.tx(async (q) => {
    const record = await lockOwned(q, table, id, userId);
    if (!record) return false;
    // Una reserva pagada es un registro contable: no se puede borrar.
    if (entity === 'Booking' && record.status !== 'pending') {
      throw httpError(409, record.status === 'awaiting_payment'
        ? 'Hay un pago en curso para esta reserva; espera a que termine o venza.'
        : 'Solo puedes eliminar reservas pendientes.');
    }
    if (entity === 'TutorProfile') {
      // Con reservas pagadas o en pago, borrar el perfil dejaría al alumno sin a quién reclamar (C-1, M-8).
      const [{ active }] = await q(
        "SELECT count(*)::int AS active FROM bookings WHERE tutor_id = $1 AND status IN ('confirmed', 'awaiting_payment')",
        [id],
      );
      if (active > 0) throw httpError(409, 'Tienes asesorías pagadas o en pago; no puedes borrar tu perfil todavía.');
      // Las solicitudes sin pagar no tienen dinero de por medio: se van con el perfil (la FK es RESTRICT).
      await q("DELETE FROM bookings WHERE tutor_id = $1 AND status = 'pending'", [id]);
    }
    await q(`DELETE FROM ${table} WHERE id = $1`, [id]);
    if (entity === 'TutorProfile') await updateColumns(q, 'users', userId, { is_tutor: false });
    return true;
  });
}
