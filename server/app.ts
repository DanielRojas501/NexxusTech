import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type Stripe from 'stripe';
import { z } from 'zod';
import {
  createAccessToken,
  createPasswordResetToken,
  hashPassword,
  verifyAccessToken,
  verifyPasswordOrDummy,
} from './auth.js';
import { analyzeStuck, askProvider, getAnthropic, PROFE_BOT_SYSTEM, sniffImage, STUCK_MEDIA_TYPES, stripDataTags } from './ai.js';
import { config } from './config.js';
import { canSendMail, sendPasswordResetEmail, sendTutorRequestEmail, sendVerificationEmail } from './mailer.js';
import {
  MAX_HOURLY_RATE_MXN,
  MIN_HOURLY_RATE_MXN,
  XP_REWARDS,
  ALLOWED_BOOKING_HOURS,
} from './pricing.js';
import { createRateLimiters } from './rateLimits.js';
import { TERMS_VERSION } from '../src/lib/legal.js';
import { LAUNCH_SUBJECT_IDS, LAUNCH_SUBJECT_NAMES, TERM_PATTERN, currentTerm } from '../src/lib/launch.js';
import { getStripe, handleStripeEvent, fulfillCheckoutSession } from './stripeService.js';
import {
  appendConversation,
  attachCheckoutSession,
  awardXp,
  consumeAiCall,
  consumeEmailVerificationToken,
  consumePasswordResetToken,
  rateLimitIncrement,
  createBooking,
  createDiagnosticResult,
  createEvalFormat,
  createPhotoConversation,
  createReport,
  declineTutorBooking,
  createGuestFeedback,
  createRecord,
  createTutorProfile,
  createUser,
  findUserByEmail,
  findUserById,
  getEntity,
  getPayableBooking,
  httpError,
  listEntities,
  listEvalFormats,
  listMyCourses,
  listMyTutorCourses,
  listTutorBookings,
  listTutorsFor,
  listProfessors,
  moderate,
  moderationQueue,
  openConversation,
  pingDatabase,
  publicUser,
  rateConversation,
  refundAiCall,
  removeRecord,
  removeTutorCourse,
  saveMyCourse,
  saveTutorCourse,
  settleAiCost,
  tutorContactFor,
  saveEmailVerificationToken,
  savePasswordResetToken,
  toClientRecord,
  updateOwnProfile,
  updatePasswordHash,
  updateRecord,
  localToday,
  type ChatTurn,
  type UserRecord,
} from './store.js';
import {
  awardXpSchema,
  checkoutSchema,
  courseSchema,
  evalFormatCreateSchema,
  entityRules,
  feedbackSchema,
  firstIssueMessage,
  forgotPasswordSchema,
  isEntityName,
  loginSchema,
  moderationSchema,
  profileUpdateSchema,
  registerSchema,
  rateHintSchema,
  reportSchema,
  stuckQuerySchema,
  tutorCourseSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  verifySessionSchema,
  type EntityName,
} from './validation.js';

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

const frontendDist = fileURLToPath(new URL('../dist/', import.meta.url));

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown> | unknown) {
  return (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(handler(req, res)).catch(next);
}

function requestData(req: Request): Record<string, unknown> {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return req.body as Record<string, unknown>;
}

function parseBody<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) throw httpError(400, firstIssueMessage(result.error));
  return result.data;
}

function entityParam(req: Request): EntityName {
  const name = String(req.params.entity);
  if (!isEntityName(name)) throw httpError(404, 'Unknown entity');
  return name;
}

/** Devuelve el usuario solo si el token es válido Y su versión de credenciales sigue vigente. */
async function authenticate(req: Request): Promise<UserRecord | null> {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const claims = verifyAccessToken(header.slice(7));
  if (!claims) return null;
  const user = await findUserById(claims.userId);
  return user && user.token_version === claims.tokenVersion ? user : null;
}

async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  req.userId = (await authenticate(req))?.id;
  next();
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await authenticate(req);
  if (!user) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  req.userId = user.id;
  return next();
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = await authenticate(req);
  if (!user) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'No tienes permiso para esto.' });
  req.userId = user.id;
  return next();
}

function sendAuthResponse(res: Response, user: UserRecord) {
  return res.json({ token: createAccessToken(user.id, user.token_version), user: publicUser(user) });
}

/** Mismo origen (la app servida por este mismo Express) o uno de los orígenes permitidos. */
function isAllowedOrigin(req: Request, origin: string): boolean {
  if (config.corsOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === req.host;
  } catch {
    return false;
  }
}

const CHECKOUT_MIN_CENTS = MIN_HOURLY_RATE_MXN * Math.min(...ALLOWED_BOOKING_HOURS) * 100;
const CHECKOUT_MAX_CENTS = MAX_HOURLY_RATE_MXN * Math.max(...ALLOWED_BOOKING_HOURS) * 100;
const checkoutBucket = () => Math.floor(Date.now() / (10 * 60_000));
/** Vida de una sesión de Checkout de reserva. Stripe exige al menos 30 min; 31 evita el rechazo por desfase de reloj. */
const BOOKING_CHECKOUT_TTL_SEC = 31 * 60;

/** Envía (en segundo plano) el enlace para confirmar el correo. Sin proveedor de correo no hace nada. */
async function queueVerificationEmail(user: UserRecord): Promise<boolean> {
  if (!canSendMail()) return false;
  const token = createPasswordResetToken(); // mismo generador: 32 bytes aleatorios en base64url
  await saveEmailVerificationToken(token, user.id, Date.now() + 24 * 60 * 60 * 1000);
  const verifyUrl = `${config.appUrl}/verificar-correo?token=${encodeURIComponent(token)}`;
  void sendVerificationEmail(user.email, verifyUrl).catch((error: unknown) => {
    console.error('[auth] No se pudo enviar el correo de verificación:', error instanceof Error ? error.message : error);
  });
  return true;
}

// ---------------------------------------------------------------------------
// Aplicación
// ---------------------------------------------------------------------------
export function createApp() {
  const app = express();
  const limits = createRateLimiters();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  // CSP desactivada por ahora: la SPA usa estilos en línea, Stripe y mapas. Activarla con
  // una política a medida es una tarea de la fase 2 (ver plan).
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

  // --- Webhook de Stripe: DEBE ir antes de express.json() (necesita el cuerpo crudo) ---
  app.post(
    '/api/stripe/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    asyncRoute(async (req, res) => {
      const stripe = getStripe();
      const secret = config.stripe.webhookSecret;
      if (!stripe || !secret) return res.status(503).json({ error: 'Webhook de Stripe no configurado.' });
      const signature = req.get('stripe-signature');
      if (!signature || !Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Firma ausente.' });
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body, signature, secret);
      } catch {
        return res.status(400).json({ error: 'Firma inválida.' });
      }
      await handleStripeEvent(event); // si lanza, responde 500 y Stripe reintenta
      return res.json({ received: true });
    }),
  );

  // --- CORS (solo /api) -------------------------------------------------------
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      if (!isAllowedOrigin(req, origin)) return res.status(403).json({ error: 'Origin is not allowed.' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });

  // Healthcheck para la plataforma (Railway/Render); va tras CORS y antes del rate limit.
  // /api/health comprueba la base (M-5): con Postgres caído responde 503 y la instancia sale de rotación.
  // /api/live solo dice que el proceso responde (liveness), sin tocar la base.
  app.get('/api/live', (_req, res) => res.json({ ok: true }));
  // Lo que el frontend necesita saber de la configuración (nada secreto).
  app.get('/api/config', (_req, res) => res.json({ booking_payments_enabled: config.bookingPaymentsEnabled }));
  app.get('/api/health', asyncRoute(async (_req, res) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        pingDatabase(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 2_000);
        }),
      ]);
      return res.json({ ok: true });
    } catch {
      return res.status(503).json({ ok: false, error: 'La base de datos no responde.' });
    } finally {
      clearTimeout(timer);
    }
  }));

  app.use('/api', express.json({ limit: '64kb' }));
  app.use('/api', limits.api);

  // ===========================================================================
  // Autenticación
  // ===========================================================================
  app.post('/api/auth/register', limits.register, asyncRoute(async (req, res) => {
    const { email, password } = parseBody(registerSchema, requestData(req));
    // registerSchema exige accept_terms: true; la versión aceptada la fija el servidor, no el cliente.
    const user = await createUser(email, await hashPassword(password), TERMS_VERSION);
    // La cuenta ya existe: si falla preparar el correo, se reenvía después desde Profe Bot.
    await queueVerificationEmail(user).catch((error: unknown) => {
      console.error('[auth] No se pudo preparar la verificación:', error instanceof Error ? error.message : error);
    });
    return sendAuthResponse(res.status(201), user);
  }));

  /** Reenvía el enlace de verificación (A-3: la IA exige correo verificado). */
  app.post('/api/auth/send-verification', requireAuth, limits.sendVerification, asyncRoute(async (req, res) => {
    const user = (await findUserById(req.userId!))!;
    if (user.email_verified_at) return res.json({ ok: true, verified: true });
    if (!(await queueVerificationEmail(user))) {
      return res.status(503).json({ error: 'El envío de correos no está disponible por ahora.' });
    }
    return res.json({ ok: true });
  }));

  /** Sin sesión a propósito: el enlace puede abrirse en otro navegador o en el celular. */
  app.post('/api/auth/verify-email', limits.verifyEmail, asyncRoute(async (req, res) => {
    const { token } = parseBody(verifyEmailSchema, requestData(req));
    if (!(await consumeEmailVerificationToken(token))) {
      return res.status(400).json({ error: 'El enlace venció o ya fue utilizado. Pide uno nuevo desde Profe Bot.' });
    }
    return res.json({ ok: true });
  }));

  app.post(
    '/api/auth/login',
    limits.loginByIp,
    limits.loginByIpAndEmail,
    limits.loginByEmail,
    asyncRoute(async (req, res) => {
      const { email, password } = parseBody(loginSchema, requestData(req));
      const user = await findUserByEmail(email);
      // Se ejecuta scrypt aunque la cuenta no exista (tiempo de respuesta uniforme).
      const valid = await verifyPasswordOrDummy(password, user?.password_hash);
      if (!user || !valid) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
      return sendAuthResponse(res, user);
    }),
  );

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    const user = await findUserById(req.userId!);
    return user ? res.json(publicUser(user)) : res.status(401).json({ error: 'Sesión no válida.' });
  });

  /**
   * PATCH /api/auth/me — solo datos de perfil (lista blanca estricta).
   * Intentar enviar xp_points, level, subscription_status, is_tutor, role… devuelve 400.
   */
  app.patch('/api/auth/me', requireAuth, limits.writes, async (req, res) => {
    const updates = parseBody(profileUpdateSchema, requestData(req));
    const user = await updateOwnProfile(req.userId!, updates);
    return user ? res.json(publicUser(user)) : res.status(401).json({ error: 'Sesión no válida.' });
  });

  /**
   * POST /api/auth/forgot-password
   * - JAMÁS devuelve el enlace ni el token: solo se envía por correo.
   * - Respuesta idéntica exista o no la cuenta (sin enumeración de usuarios).
   * - Sin proveedor de correo responde 503 para TODAS las solicitudes por igual.
   */
  app.post('/api/auth/forgot-password', limits.forgotByIp, limits.forgotByEmail, asyncRoute(async (req, res) => {
    const { email } = parseBody(forgotPasswordSchema, requestData(req));
    if (!canSendMail()) {
      return res.status(503).json({ error: 'El restablecimiento por correo no está disponible por ahora.' });
    }
    const user = await findUserByEmail(email);
    if (user) {
      const token = createPasswordResetToken();
      await savePasswordResetToken(token, user.id, Date.now() + 30 * 60 * 1000);
      // El enlace se arma con APP_URL (config), nunca con cabeceras de la petición (anti Host-header injection).
      const resetUrl = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
      void sendPasswordResetEmail(user.email, resetUrl).catch((error: unknown) => {
        console.error('[auth] No se pudo enviar el correo de restablecimiento:', error instanceof Error ? error.message : error);
      });
    }
    return res.json({ ok: true });
  }));

  app.post('/api/auth/reset-password', limits.resetPassword, asyncRoute(async (req, res) => {
    const { token, password } = parseBody(resetPasswordSchema, requestData(req));
    const user = await consumePasswordResetToken(token);
    if (!user) return res.status(400).json({ error: 'El enlace venció o ya fue utilizado.' });
    await updatePasswordHash(user.id, await hashPassword(password)); // además revoca las sesiones activas
    return res.json({ ok: true });
  }));

  // ===========================================================================
  // Reglas de negocio que posee el servidor (antes eran PATCH /me del cliente)
  // ===========================================================================
  app.post('/api/functions/awardXp', requireAuth, limits.writes, async (req, res) => {
    const input = parseBody(awardXpSchema, requestData(req));
    const user = (await findUserById(req.userId!))!;
    let amount: number;
    let once: 'diagnostic' | 'daily' | undefined;
    if (input.kind === 'exercise') {
      amount = XP_REWARDS.exercise;
    } else if (input.kind === 'daily') {
      // ponytail: como 'exercise', el servidor confía en que el cliente lo resolvió (tope diario de XP);
      // para validarlo aquí habría que generar el reto en el servidor con la misma semilla.
      amount = XP_REWARDS.daily;
      once = 'daily';
    } else if (input.kind === 'diagnostic') {
      if (!user.diagnostics_completed) {
        return res.status(409).json({ error: 'Completa el diagnóstico antes de reclamar su recompensa.' });
      }
      amount = XP_REWARDS.diagnostic;
      once = 'diagnostic';
    } else {
      if (input.correct > input.total) return res.status(400).json({ error: 'correct no puede exceder total.' });
      amount = input.correct * XP_REWARDS.examPerCorrectAnswer;
    }
    return res.json(await awardXp(user.id, amount, localToday(), once));
  });

  // ===========================================================================
  // Funciones públicas / IA
  // ===========================================================================
  app.post('/api/functions/submitGuestFeedback', limits.feedback, async (req, res) => {
    await createGuestFeedback(parseBody(feedbackSchema, requestData(req)));
    return res.json({ ok: true });
  });

  app.post('/api/functions/profeBot', requireAuth, limits.profeBot, asyncRoute(async (req, res) => {
    const body = requestData(req);
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 400) : '';
    const context = typeof body.context === 'string' ? stripDataTags(body.context).slice(0, 300) : '';
    const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : undefined;
    // `body.history` se ignora a propósito (A-4): el historial lo reconstruye el servidor desde ai_messages.
    if (question.length < 3) return res.status(400).json({ error: 'La pregunta debe tener al menos 3 caracteres.' });
    if (!config.ai.key) return res.status(503).json({ error: 'Configura AI_API_KEY para habilitar Profe Bot.' });

    const userId = req.userId!;
    const today = localToday();
    const quota = await consumeAiCall(userId, today);
    if (!quota.ok) {
      if (quota.reason === 'budget') return res.json({ fallback: true }); // el cliente usa el bot simulado
      if (quota.reason === 'unverified') {
        return res.status(403).json({ error: 'Confirma tu correo para usar Profe Bot. Revisa tu bandeja o pide otro enlace.', code: 'email_unverified' });
      }
      if (quota.reason === 'quota') {
        return res.status(429).json({ error: 'Ya usaste tus preguntas de Profe Bot de hoy. Vuelve mañana.', code: 'ai_quota' });
      }
      return res.status(401).json({ error: 'Sesión no válida.' });
    }

    // A partir de aquí, cualquier falla devuelve la llamada reservada: sin respuesta no se cobra cuota.
    let delivered = false;
    try {
      const conversation = await openConversation(userId, conversationId, context);
      // En una pista con foto, el ejercicio es la transcripción que guardó el servidor (Fase 3).
      const exercise = conversation.kind === 'photo' ? stripDataTags(conversation.context).slice(0, 1500) : context;
      const reply = await askProvider([
        { role: 'system', content: PROFE_BOT_SYSTEM },
        ...conversation.history,
        {
          role: 'user',
          content: [exercise && `<ejercicio>\n${exercise}\n</ejercicio>`, `Duda del alumno: ${question}`].filter(Boolean).join('\n\n'),
        },
      ]);
      if (reply === null) return res.status(502).json({ error: 'El servicio de tutoría no está disponible.' });
      await appendConversation(conversation.id, question, reply);
      delivered = true;
      return res.json({ reply, conversation_id: conversation.id, remaining: quota.remaining });
    } finally {
      if (!delivered) await refundAiCall(userId, today);
    }
  }));

  // ===========================================================================
  // Cátedra: formato de evaluación (Fase 2). Lectura pública, solo lo aprobado y sin autor.
  // ===========================================================================
  app.get('/api/catedra/professors', asyncRoute(async (_req, res) => res.json(await listProfessors())));

  app.get('/api/catedra/formats', asyncRoute(async (req, res) => {
    const subjectId = typeof req.query.subject_id === 'string' ? req.query.subject_id : '';
    const professorId = typeof req.query.professor_id === 'string' ? req.query.professor_id : undefined;
    if (!(LAUNCH_SUBJECT_IDS as readonly string[]).includes(subjectId)) {
      return res.status(400).json({ error: 'Materia no disponible.' });
    }
    if (professorId !== undefined && !z.string().uuid().safeParse(professorId).success) {
      return res.status(400).json({ error: 'Identificador inválido.' });
    }
    return res.json(await listEvalFormats(subjectId, professorId));
  }));

  app.post('/api/catedra/formats', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(evalFormatCreateSchema, requestData(req));
    return res.status(201).json(await createEvalFormat(req.userId!, input));
  }));

  app.post('/api/reports', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(reportSchema, requestData(req));
    await createReport(req.userId!, input);
    return res.status(201).json({ ok: true }); // no se dice si el objetivo se ocultó
  }));

  // "Mi parcial": la materia y el profe que lleva cada quien este semestre.
  app.get('/api/me/courses', requireAuth, asyncRoute(async (req, res) => {
    const term = typeof req.query.term === 'string' && TERM_PATTERN.test(req.query.term) ? req.query.term : currentTerm();
    return res.json(await listMyCourses(req.userId!, term));
  }));

  app.post('/api/me/courses', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(courseSchema, requestData(req));
    await saveMyCourse(req.userId!, input);
    return res.json(await listMyCourses(req.userId!, input.term));
  }));

  // Moderación: solo role = 'admin' (se asigna por SQL; no hay forma de autoascenderse).
  app.get('/api/admin/moderation', requireAdmin, asyncRoute(async (_req, res) => res.json(await moderationQueue())));

  app.post('/api/admin/moderation', requireAdmin, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(moderationSchema, requestData(req));
    return (await moderate(req.userId!, input)) ? res.json({ ok: true }) : res.status(404).json({ error: 'No existe.' });
  }));

  // ===========================================================================
  // "Me atoré" (Fase 3): foto del ejercicio → paso donde falló → pista. La imagen solo vive en
  // memoria durante la petición; se guarda la transcripción en texto, nunca los bytes.
  // ===========================================================================
  app.post(
    '/api/functions/stuck',
    requireAuth,
    limits.stuck,
    express.raw({ type: [...STUCK_MEDIA_TYPES], limit: '2mb' }),
    asyncRoute(async (req, res) => {
      const parsed = stuckQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: firstIssueMessage(parsed.error) });
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        return res.status(415).json({ error: 'Sube una foto JPG, PNG o WebP.' });
      }
      const mediaType = sniffImage(req.body);
      if (!mediaType) return res.status(415).json({ error: 'El archivo no es una imagen JPG, PNG o WebP.' });
      if (!getAnthropic()) return res.status(503).json({ error: 'El análisis de fotos no está disponible por ahora.' });

      const userId = req.userId!;
      const today = localToday();
      const quota = await consumeAiCall(userId, today, 'photo');
      if (!quota.ok) {
        if (quota.reason === 'budget') return res.status(503).json({ error: 'Profe Bot ya no puede ver fotos hoy. Vuelve mañana.', code: 'ai_budget' });
        if (quota.reason === 'unverified') {
          return res.status(403).json({ error: 'Confirma tu correo para subir fotos a Profe Bot.', code: 'email_unverified' });
        }
        if (quota.reason === 'quota') {
          return res.status(429).json({ error: 'Ya usaste tus fotos de hoy. Mañana tienes más.', code: 'ai_photo_quota' });
        }
        return res.status(401).json({ error: 'Sesión no válida.' });
      }

      const { subject_id: subjectId, professor_id: professorId } = parsed.data;
      let delivered = false;
      let settled = false;
      let billed = false;
      try {
        const { answer, costCents } = await analyzeStuck(req.body, mediaType, `Materia: ${subjectId}`);
        // Lo que Anthropic cobró cuenta para el tope diario aunque no haya pista (rechazo, JSON inválido).
        await settleAiCost(today, 'photo', costCents);
        settled = true;
        billed = costCents > 0;
        if (!answer) return res.status(502).json({ error: 'No pudimos leer tu foto. Intenta con otra más clara.' });
        const transcript = [
          ...answer.steps.map((step, i) => `${i + 1}. ${step}`),
          answer.failedStep ? `Paso con error: ${answer.failedStep}` : '',
        ].filter(Boolean).join('\n');
        const conversationId = await createPhotoConversation(userId, {
          subjectId, professorId: professorId ?? null, transcript, hint: answer.hint,
        });
        delivered = true;
        // Ni la transcripción ni el resultado salen al cliente: solo el paso y la pista.
        return res.json({ conversation_id: conversationId, failed_step: answer.failedStep, hint: answer.hint, remaining: quota.remaining });
      } finally {
        // Solo se devuelve la foto si no costó nada (red caída, timeout). Si el modelo corrió y se cobró
        // (un rechazo, una respuesta inservible), cuenta: si no, fotos que provocan rechazos serían gratis.
        if (!delivered && !billed) await refundAiCall(userId, today, 'photo', { budget: !settled });
      }
    }),
  );

  app.post('/api/functions/rateHint', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const { conversation_id: conversationId, helpful } = parseBody(rateHintSchema, requestData(req));
    return (await rateConversation(req.userId!, conversationId, helpful))
      ? res.json({ ok: true })
      : res.status(404).json({ error: 'No encontramos esa pista.' });
  }));

  // Asesores que llevaron la materia (primero con ese profe). Público, sin datos de la cuenta.
  app.get('/api/tutors', asyncRoute(async (req, res) => {
    const parsed = stuckQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: firstIssueMessage(parsed.error) });
    return res.json(await listTutorsFor(parsed.data.subject_id, parsed.data.professor_id ?? null));
  }));

  app.get('/api/tutor/courses', requireAuth, asyncRoute(async (req, res) => res.json(await listMyTutorCourses(req.userId!))));
  app.post('/api/tutor/courses', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    await saveTutorCourse(req.userId!, parseBody(tutorCourseSchema, requestData(req)));
    return res.json(await listMyTutorCourses(req.userId!));
  }));
  app.delete('/api/tutor/courses/:subjectId', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    await removeTutorCourse(req.userId!, String(req.params.subjectId));
    return res.json(await listMyTutorCourses(req.userId!));
  }));

  // El asesor ve las solicitudes que recibe (C-1, paso 3) y puede rechazarlas.
  app.get('/api/tutor/bookings', requireAuth, asyncRoute(async (req, res) => res.json(await listTutorBookings(req.userId!))));
  app.post('/api/tutor/bookings/:id/decline', requireAuth, limits.writes, asyncRoute(async (req, res) =>
    (await declineTutorBooking(req.userId!, String(req.params.id)))
      ? res.json({ ok: true })
      : res.status(404).json({ error: 'No encontramos esa solicitud.' })));

  // ===========================================================================
  // Entidades (CRUD genérico con lista blanca por entidad)
  // ===========================================================================
  app.use('/api/entities/:entity', optionalAuth);

  app.get('/api/entities/:entity', async (req, res) => {
    const entity = entityParam(req);
    let query: unknown = {};
    if (typeof req.query.query === 'string') {
      try {
        query = JSON.parse(req.query.query);
      } catch {
        throw httpError(400, 'El parámetro query no es JSON válido.');
      }
    }
    if (!query || typeof query !== 'object' || Array.isArray(query)) {
      throw httpError(400, 'Entity query must be an object.');
    }
    const sort = typeof req.query.sort === 'string' ? req.query.sort : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const skip = Math.max(Number(req.query.skip) || 0, 0);
    const records = await listEntities(entity, req.userId ?? null, query as Record<string, unknown>, sort, limit, skip);
    return res.json(records.map((record) => toClientRecord(record, entity)));
  });

  app.get('/api/entities/:entity/:id', async (req, res) => {
    const entity = entityParam(req);
    const record = await getEntity(entity, String(req.params.id), req.userId ?? null);
    return record ? res.json(toClientRecord(record, entity)) : res.status(404).json({ error: 'Record not found.' });
  });

  app.post('/api/entities/:entity', requireAuth, limits.writes, async (req, res) => {
    const entity = entityParam(req);
    const userId = req.userId!;
    const data = parseBody(entityRules[entity].create, requestData(req)) as Record<string, unknown>;
    let record;
    if (entity === 'Booking') {
      if (!config.bookingPaymentsEnabled) {
        // Cada solicitud manda un correo: máximo 5 al día por alumno (crear y borrar no lo reinicia).
        const { hits } = await rateLimitIncrement(`tutor_request|${userId}`, 24 * 60 * 60 * 1000);
        if (hits > 5) return res.status(429).json({ error: 'Ya enviaste varias solicitudes hoy. Intenta mañana.' });
      }
      // Precio, comisión y estado SIEMPRE los calcula el servidor a partir de la tarifa del asesor.
      record = await createBooking(userId, data as { tutor_id: string; subject?: string; date: string; hours: number; conversation_id?: string });
      if (record.status === 'requested') {
        // Sin cobro en la plataforma, la solicitud le llega al asesor por correo con el del alumno.
        // Se espera el envío para decirle al alumno la verdad (`notified`).
        const contact = canSendMail() ? await tutorContactFor(record.id) : null;
        const notified = contact
          ? await sendTutorRequestEmail(contact.email, {
            subject: LAUNCH_SUBJECT_NAMES[String(record.subject)] ?? String(record.subject ?? ''),
            date: String(record.date), hours: Number(record.hours),
            studentEmail: contact.student_email, link: `${config.appUrl}/asesores`,
          }).then(() => true, (error: unknown) => {
            console.error('[asesores] No se pudo avisar al asesor:', error instanceof Error ? error.message : error);
            return false;
          })
          : false;
        return res.status(201).json({ ...toClientRecord(record, entity), notified });
      }
    } else if (entity === 'TutorProfile') {
      record = await createTutorProfile(userId, data);
    } else if (entity === 'DiagnosticResult') {
      record = await createDiagnosticResult(userId, data);
    } else {
      record = await createRecord(entity, userId, data);
    }
    return res.status(201).json(toClientRecord(record, entity));
  });

  app.patch('/api/entities/:entity/:id', requireAuth, limits.writes, async (req, res) => {
    const entity = entityParam(req);
    const data = parseBody(entityRules[entity].update, requestData(req)) as Record<string, unknown>;
    const record = await updateRecord(entity, String(req.params.id), req.userId!, data);
    return record ? res.json(toClientRecord(record, entity)) : res.status(404).json({ error: 'Record not found.' });
  });

  app.delete('/api/entities/:entity/:id', requireAuth, limits.writes, async (req, res) => {
    const entity = entityParam(req);
    return (await removeRecord(entity, String(req.params.id), req.userId!))
      ? res.sendStatus(204)
      : res.status(404).json({ error: 'Record not found.' });
  });

  // ===========================================================================
  // Pagos (Stripe)
  // ===========================================================================
  app.post('/api/functions/createCheckoutSession', requireAuth, limits.checkout, asyncRoute(async (req, res) => {
    const body = parseBody(checkoutSchema, requestData(req));
    if (body.kind === 'booking' && !config.bookingPaymentsEnabled) {
      return res.status(503).json({ error: 'El pago de asesorías no está disponible por ahora.' });
    }
    const stripe = getStripe();
    if (!stripe) return res.status(503).json({ error: 'Los pagos no están configurados.' });
    const user = (await findUserById(req.userId!))!;
    const metadata = { kind: body.kind, user_id: user.id };
    let session: Stripe.Checkout.Session;

    if (body.kind === 'premium') {
      if (user.subscription_status === 'premium') {
        return res.status(409).json({ error: 'Ya tienes Premium activo.' });
      }
      const price = body.interval === 'annual' ? config.stripe.priceAnnual : config.stripe.priceMonthly;
      if (!price) return res.status(503).json({ error: 'Los precios de Premium no están configurados.' });
      session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        line_items: [{ price, quantity: 1 }],
        ...(user.stripe_customer_id ? { customer: user.stripe_customer_id } : { customer_email: user.email }),
        client_reference_id: user.id,
        metadata,
        subscription_data: { metadata },
        // El marcador {CHECKOUT_SESSION_ID} va literal: URLSearchParams lo codificaría y Stripe no lo sustituiría.
        success_url: `${config.appUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appUrl}/`,
      }, { idempotencyKey: `premium:${user.id}:${body.interval}:${checkoutBucket()}` });
    } else {
      // A-2: una reserva tiene a lo más una sesión abierta. Ninguna llamada a Stripe ocurre dentro
      // de una transacción: la exclusión la da el compare-and-set de attachCheckoutSession.
      const booking = await getPayableBooking(body.booking_id, user.id);
      if (!booking) return res.status(404).json({ error: 'Booking is unavailable.' });
      const previousId = (booking.stripe_session_id as string | null) ?? null;

      /** Expira una sesión; si ya no se puede porque se pagó, no se cobra otra vez. */
      const expireOrConflict = async (id: string) => {
        try {
          await stripe.checkout.sessions.expire(id);
        } catch {
          const current = await stripe.checkout.sessions.retrieve(id);
          if (current.status === 'complete') {
            throw httpError(409, 'Ya hay un pago registrado para esta reserva; espera su confirmación.');
          }
        }
      };

      if (booking.status === 'awaiting_payment' && previousId) {
        const previous = await stripe.checkout.sessions.retrieve(previousId);
        if (previous.status === 'complete') {
          return res.status(409).json({ error: 'Ya hay un pago registrado para esta reserva; espera su confirmación.' });
        }
        // Si le quedan más de 2 minutos, se reutiliza; si no, se expira antes de crear otra.
        if (previous.status === 'open' && previous.expires_at * 1000 > Date.now() + 2 * 60_000) {
          return res.json({ url: previous.url, id: previous.id });
        }
        if (previous.status === 'open') await expireOrConflict(previous.id);
      }

      // El monto sale del registro calculado por el servidor, no de lo que mande el cliente.
      const cents = Math.round(Number(booking.total_amount) * 100);
      if (!Number.isInteger(cents) || cents < CHECKOUT_MIN_CENTS || cents > CHECKOUT_MAX_CENTS) {
        return res.status(400).json({ error: 'Booking amount is invalid.' });
      }
      // Sin llave de idempotencia: el compare-and-set ya evita que queden dos sesiones ligadas, y
      // una llave repetida con otro expires_at haría fallar el reintento.
      const created = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          quantity: 1,
          price_data: {
            currency: 'mxn',
            unit_amount: cents,
            product_data: { name: `Asesoría de ingeniería · ${String(booking.tutor_name || 'Asesor').slice(0, 80)}` },
          },
        }],
        customer_email: user.email,
        client_reference_id: user.id,
        metadata: { ...metadata, booking_id: booking.id },
        expires_at: Math.floor(Date.now() / 1000) + BOOKING_CHECKOUT_TTL_SEC,
        success_url: `${config.appUrl}/asesores?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appUrl}/asesores`,
      });
      const attached = await attachCheckoutSession(booking.id, user.id, previousId, {
        id: created.id,
        expiresAt: created.expires_at * 1000,
      });
      if (attached.saved) {
        session = created;
      } else {
        // Otro clic ganó (o la reserva ya no se puede pagar): nuestra sesión sobra y se expira ya.
        await stripe.checkout.sessions.expire(created.id);
        const winner = attached.current ? await stripe.checkout.sessions.retrieve(attached.current) : null;
        if (!winner || winner.status !== 'open') return res.status(409).json({ error: 'La reserva cambió; vuelve a intentarlo.' });
        session = winner;
      }
    }
    return res.json({ url: session.url, id: session.id });
  }));

  /** Confirmación inmediata al volver de Stripe. El webhook sigue siendo la fuente de verdad. */
  app.post('/api/functions/verifyStripeSession', requireAuth, limits.checkout, asyncRoute(async (req, res) => {
    const { session_id: sessionId } = parseBody(verifySessionSchema, requestData(req));
    const stripe = getStripe();
    if (!stripe) return res.status(503).json({ error: 'Los pagos no están configurados.' });
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.retrieve(sessionId);
    } catch {
      return res.status(404).json({ error: 'Sesión de pago no encontrada.' });
    }
    if (session.metadata?.user_id !== req.userId) {
      return res.status(403).json({ error: 'La sesión no pertenece a este usuario.' });
    }
    const result = await fulfillCheckoutSession(session, Math.floor(Date.now() / 1000));
    return result.ok
      ? res.json({ ok: true, kind: result.kind })
      : res.json({ ok: false, status: session.payment_status });
  }));

  // ===========================================================================
  // Frontend estático + manejo de errores
  // ===========================================================================
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(express.static(frontendDist));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res, next) => {
    res.sendFile(join(frontendDist, 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const raw = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 500;
    const status = raw >= 400 && raw <= 599 ? raw : 500;
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'El cuerpo no es JSON válido.' });
    }
    if (status >= 500) {
      console.error('API request failed:', error);
      // Nunca filtramos mensajes internos (rutas, SDKs, stack) al cliente.
      return res.status(status).json({ error: 'Error interno del servidor.' });
    }
    return res.status(status).json({ error: error instanceof Error ? error.message : 'Solicitud inválida.' });
  });

  return app;
}
