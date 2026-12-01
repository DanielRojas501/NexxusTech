import { randomUUID } from 'node:crypto';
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
  SERVICE_FEE_RATE,
  XP_REWARDS,
  ALLOWED_BOOKING_HOURS,
  priceBooking,
} from './pricing.js';
import { cancelBooking, connectStatus, payOut, retryLatePayout, startOnboarding } from './connect.js';
import { passWindow, planFor, quotaFor, semesterEnd } from './entitlements.js';
import { createRateLimiters } from './rateLimits.js';
import { TERMS_VERSION } from '../src/lib/legal.js';
import { LAUNCH_SUBJECT_IDS, LAUNCH_SUBJECT_NAMES, TERM_PATTERN, currentTerm } from '../src/lib/launch.js';
import { getStripe, handleStripeEvent, fulfillCheckoutSession, refundWentThrough, stripePrices } from './stripeService.js';
import {
  appendConversation,
  adminContent,
  adminTutors,
  publicReviews,
  reviewContent,
  bumpTokenVersion,
  releaseReported,
  reportNoShow,
  attachCheckoutSession,
  attachPurchaseSession,
  funnelReport,
  linkAnonEvents,
  logAdminAction,
  paymentsOverview,
  recentAdminActions,
  claimAdminRefund,
  revertAdminRefund,
  saveParcialSurvey,
  setTutorCourseVerified,
  setTutorFlags,
  trackEvent,
  awardXp,
  coveringPurchase,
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
  markBookingCompleted,
  openPurchase,
  planSummary,
  saveStripeCustomer,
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
  adminCourseSchema,
  contentReviewSchema,
  REF_SOURCES,
  adminPasswordSchema,
  adminRefundSchema,
  adminTutorSchema,
  eventSchema,
  surveySchema,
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

// Compilado, este archivo vive en dist-server/server/: el frontend sigue en dist/ de la raíz.
const frontendDist = fileURLToPath(new URL(import.meta.url.includes('/dist-server/') ? '../../dist/' : '../dist/', import.meta.url));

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

/**
 * Reautenticación para las acciones de admin que mueven dinero (reembolsar, liberar un pago, reintentar
 * una transferencia): una sesión robada de admin no basta para sacar dinero.
 */
async function adminPasswordOk(req: Request, password: string): Promise<boolean> {
  const admin = await findUserById(req.userId!);
  return verifyPasswordOrDummy(password, admin?.password_hash);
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

const CHECKOUT_MIN_CENTS = priceBooking(MIN_HOURLY_RATE_MXN, Math.min(...ALLOWED_BOOKING_HOURS)).totalCents;
const CHECKOUT_MAX_CENTS = priceBooking(MAX_HOURLY_RATE_MXN, Math.max(...ALLOWED_BOOKING_HOURS)).totalCents;
/** Vida de una sesión de Checkout. Stripe exige al menos 30 min; 31 evita el rechazo por desfase de reloj. */
const CHECKOUT_TTL_SEC = 31 * 60;
/** El checkout enlaza la política de cancelación y reembolso (criterio 9 de la Fase 4). */
const refundNotice = () => ({ submit: { message: `Al pagar aceptas la política de cancelación y reembolso: ${config.appUrl}/reembolsos` } });

/** Customer de Stripe creado ANTES del checkout (M-1): uno por usuario, también con dos clics a la vez. */
async function ensureCustomer(stripe: Stripe, user: UserRecord): Promise<string> {
  if (user.stripe_customer_id) return user.stripe_customer_id;
  const customer = await stripe.customers.create(
    { email: user.email, metadata: { user_id: user.id } },
    { idempotencyKey: `customer:${user.id}` },
  );
  return saveStripeCustomer(user.id, customer.id);
}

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

  // Una línea por petición (B-11): método, ruta sin query, status, ms e id. El id se respeta si lo manda
  // el proxy (Railway) y vuelve en la cabecera y en los errores 500, para poder buscarlo en los logs.
  app.use((req, res, next) => {
    const id = req.get('x-request-id')?.replace(/[^\w-]/g, '').slice(0, 64) || randomUUID();
    res.locals.requestId = id;
    res.setHeader('x-request-id', id);
    const started = performance.now();
    res.on('finish', () => {
      if (!config.isTest) console.log(`${req.method} ${req.path} ${res.statusCode} ${Math.round(performance.now() - started)}ms ${id}`);
    });
    next();
  });
  app.set('trust proxy', config.trustProxy);
  // CSP a medida (M-4). Mientras CSP_MODE no sea "enforce" va en Report-Only: las violaciones llegan a
  // /api/csp-report y se cuentan en `events`, así se ve qué rompería antes de bloquear.
  app.use(helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      useDefaults: false,
      reportOnly: !config.cspEnforce,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // estilos en línea de Radix y framer-motion
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", ...config.corsOrigins],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", 'https://checkout.stripe.com'],
        reportUri: ['/api/csp-report'],
      },
    },
  }));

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

  // Reportes de CSP del navegador (application/csp-report): solo se cuentan, sin guardar URLs completas.
  app.post('/api/csp-report', limits.events, express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
    asyncRoute(async (req, res) => {
      const body = (req.body?.['csp-report'] ?? (Array.isArray(req.body) ? req.body[0]?.body : req.body)) as Record<string, unknown> | undefined;
      const directive = String(body?.['violated-directive'] ?? body?.effectiveDirective ?? '').slice(0, 80);
      const blocked = String(body?.['blocked-uri'] ?? body?.blockedURL ?? '').split('?')[0].slice(0, 120);
      if (directive) await trackEvent('csp_violation', {}, { directive, blocked });
      return res.status(204).end();
    }));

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
  // Precios vigentes (B-13): salen de Stripe, así cambiarlos allá cambia la UI. null = no está a la venta.
  app.get('/api/pricing', asyncRoute(async (_req, res) => {
    const prices = await stripePrices().catch((error: unknown) => {
      console.error('[stripe] No se pudieron leer los precios:', error instanceof Error ? error.message : error);
      return { pass: null, semester: null };
    });
    const semesterEndsAt = semesterEnd(config.semesterEndDates);
    return res.json({
      pass_cents: prices.pass,
      semester_cents: semesterEndsAt ? prices.semester : null,
      semester_ends_at: semesterEndsAt?.toISOString() ?? null,
      service_fee_rate: SERVICE_FEE_RATE,
    });
  }));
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
    const { email, password, anon_id: anonId } = parseBody(registerSchema, requestData(req));
    // registerSchema exige accept_terms: true; la versión aceptada la fija el servidor, no el cliente.
    const user = await createUser(email, await hashPassword(password), TERMS_VERSION);
    if (anonId) await linkAnonEvents(anonId, user.id).catch(() => undefined);
    await trackEvent('signup', { userId: user.id, anonId });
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

  /** Renueva un token todavía vigente (la sesión dura 24 h y se extiende mientras se usa la app). */
  app.post('/api/auth/refresh', requireAuth, limits.writes, asyncRoute(async (req, res) =>
    sendAuthResponse(res, (await findUserById(req.userId!))!)));

  /** Cierra la sesión en todos los dispositivos (B-7). */
  app.post('/api/auth/logout-all', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    await bumpTokenVersion(req.userId!);
    return res.json({ ok: true });
  }));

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
    if (!getAnthropic()) return res.status(503).json({ error: 'Configura ANTHROPIC_API_KEY para habilitar Profe Bot.' });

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
    let settled = false;
    try {
      const conversation = await openConversation(userId, conversationId, context);
      // En una pista con foto, el ejercicio es la transcripción que guardó el servidor (Fase 3).
      const exercise = conversation.kind === 'photo' ? stripDataTags(conversation.context).slice(0, 1500) : context;
      const { reply, costCents } = await askProvider([
        { role: 'system', content: PROFE_BOT_SYSTEM },
        ...conversation.history,
        {
          role: 'user',
          content: [exercise && `<ejercicio>\n${exercise}\n</ejercicio>`, `Duda del alumno: ${question}`].filter(Boolean).join('\n\n'),
        },
      ]);
      // Lo que Anthropic cobró cuenta para el tope diario, haya respuesta o no.
      await settleAiCost(today, 'text', costCents);
      settled = true;
      if (reply === null) return res.status(502).json({ error: 'El servicio de tutoría no está disponible.' });
      await appendConversation(conversation.id, question, reply);
      delivered = true;
      return res.json({ reply, conversation_id: conversation.id, remaining: quota.remaining });
    } finally {
      if (!delivered) await refundAiCall(userId, today, 'text', { budget: !settled });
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

  // Plan de cada materia, trial y compras vigentes o en pago.
  app.get('/api/me/plan', requireAuth, asyncRoute(async (req, res) => {
    const summary = await planSummary(req.userId!);
    const active = summary.purchases.filter((p) => p.status === 'active') as Parameters<typeof planFor>[1];
    const plans = Object.fromEntries(LAUNCH_SUBJECT_IDS.map((id) => {
      const plan = planFor(summary, active, id);
      return [id, { plan, photos_per_day: quotaFor(plan).photos }];
    }));
    return res.json({ ...summary, plans });
  }));

  /** Embudo (Fase 5): el cliente solo registra la visita; con sesión se liga a la cuenta. */
  app.post('/api/events', limits.events, optionalAuth, asyncRoute(async (req, res) => {
    const { name, anon_id: anonId, ref } = parseBody(eventSchema, requestData(req));
    const source = (REF_SOURCES as readonly string[]).includes(ref ?? '') ? { ref } : {};
    await trackEvent(name, { userId: req.userId, anonId }, source);
    return res.status(204).end();
  }));

  /** "¿Pasaste el parcial?": una respuesta por materia y semestre. */
  app.post('/api/me/survey', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(surveySchema, requestData(req));
    if (await saveParcialSurvey(req.userId!, input)) {
      await trackEvent('parcial_survey', { userId: req.userId }, input);
    }
    return res.json({ ok: true });
  }));

  // Moderación: solo role = 'admin' (se asigna por SQL; no hay forma de autoascenderse).
  app.get('/api/admin/moderation', requireAdmin, asyncRoute(async (_req, res) => res.json(await moderationQueue())));

  app.post('/api/admin/moderation', requireAdmin, limits.writes, asyncRoute(async (req, res) => {
    const input = parseBody(moderationSchema, requestData(req));
    if (!(await moderate(req.userId!, input))) return res.status(404).json({ error: 'No existe.' });
    const target = input.target === 'reports' ? { type: `reports:${input.target_type}`, id: input.target_id } : { type: input.target, id: input.id };
    await logAdminAction(req.userId!, input.action, target);
    return res.json({ ok: true });
  }));

  // ---- Fase 5: panel de admin. Toda acción queda en admin_actions. ------------
  app.get('/api/admin/actions', requireAdmin, asyncRoute(async (_req, res) => res.json(await recentAdminActions())));
  app.get('/api/admin/tutors', requireAdmin, asyncRoute(async (_req, res) => res.json(await adminTutors())));
  /** Verificar (el distintivo que ve el alumno) o desactivar a un asesor. */
  app.post('/api/admin/tutors/:id', requireAdmin, limits.writes, asyncRoute(async (req, res) => {
    const flags = parseBody(adminTutorSchema, requestData(req));
    const id = String(req.params.id);
    if (!(await setTutorFlags(id, flags))) return res.status(404).json({ error: 'No existe.' });
    await logAdminAction(req.userId!, 'tutor_flags', { type: 'tutor_profile', id }, flags);
    return res.json({ ok: true });
  }));
  /** Kárdex revisado: la materia que dice haber llevado queda verificada. */
  app.post('/api/admin/tutors/:id/courses/:subjectId', requireAdmin, limits.writes, asyncRoute(async (req, res) => {
    const { verified } = parseBody(adminCourseSchema, requestData(req));
    const id = String(req.params.id);
    const subjectId = String(req.params.subjectId);
    if (!(await setTutorCourseVerified(id, subjectId, verified))) return res.status(404).json({ error: 'No existe.' });
    await logAdminAction(req.userId!, verified ? 'verify_course' : 'unverify_course', { type: 'tutor_course', id: `${id}:${subjectId}` });
    return res.json({ ok: true });
  }));

  app.get('/api/admin/payments', requireAdmin, asyncRoute(async (_req, res) => res.json(await paymentsOverview())));
  /** Compra o reserva atorada: consulta la sesión en Stripe y reintenta la entrega (mismo camino que el webhook). */
  app.post('/api/admin/payments/reconcile', requireAdmin, limits.checkout, asyncRoute(async (req, res) => {
    const { session_id: sessionId } = parseBody(verifySessionSchema, requestData(req));
    const stripe = getStripe();
    if (!stripe) return res.status(503).json({ error: 'Los pagos no están configurados.' });
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const result = await fulfillCheckoutSession(session);
    await logAdminAction(req.userId!, 'reconcile', { type: 'checkout_session', id: sessionId }, {
      result: result.ok ? 'ok' : result.reason, stripe_status: session.status, payment_status: session.payment_status,
    });
    return res.json({ ...result, stripe_status: session.status, payment_status: session.payment_status });
  }));
  /** Reembolso total manual. Exige la contraseña del admin: un panel con botón de reembolso es un blanco. */
  app.post('/api/admin/payments/refund', requireAdmin, limits.checkout, asyncRoute(async (req, res) => {
    const input = parseBody(adminRefundSchema, requestData(req));
    if (!(await adminPasswordOk(req, input.password))) return res.status(403).json({ error: 'Contraseña incorrecta.' });
    const admin = (await findUserById(req.userId!))!;
    const stripe = getStripe();
    if (!stripe) return res.status(503).json({ error: 'Los pagos no están configurados.' });
    // El estado se reclama primero (revoca el acceso y bloquea el pago al asesor); si Stripe falla, se regresa.
    const claim = await claimAdminRefund(input.type, input.id);
    if (!claim) return res.status(409).json({ error: 'Eso ya no se puede reembolsar desde aquí.' });
    let refund: Stripe.Refund;
    try {
      refund = await stripe.refunds.create(
        { payment_intent: claim.pi, metadata: { reason: 'admin', admin_id: admin.id, [`${input.type}_id`]: input.id } },
        { idempotencyKey: `admin-refund:${input.id}` },
      );
    } catch (error) {
      if (!(await refundWentThrough(stripe, claim.pi))) await revertAdminRefund(input.type, input.id, claim.previous);
      else console.error(`[admin] Reembolso de ${input.type} ${input.id} con error pero quizá emitido: queda 'refunded'; revisa Stripe.`);
      throw error;
    }
    await logAdminAction(admin.id, 'refund', { type: input.type, id: input.id }, { refund_id: refund.id, payment_intent: claim.pi });
    return res.json({ ok: true, refund_id: refund.id });
  }));

  /** "No se presentó" que el admin resuelve a favor del asesor: se le paga en seguida. */
  app.post('/api/admin/bookings/:id/release', requireAdmin, limits.checkout, asyncRoute(async (req, res) => {
    const { password } = parseBody(adminPasswordSchema, requestData(req));
    if (!(await adminPasswordOk(req, password))) return res.status(403).json({ error: 'Contraseña incorrecta.' });
    const id = String(req.params.id);
    if (!(await releaseReported(id))) return res.status(409).json({ error: 'Esta asesoría no está por resolver.' });
    await logAdminAction(req.userId!, 'release_payout', { type: 'booking', id });
    const paid = await payOut(id);
    return res.json({ ok: true, paid });
  }));
  app.post('/api/admin/bookings/:id/retry-transfer', requireAdmin, limits.checkout, asyncRoute(async (req, res) => {
    const { password } = parseBody(adminPasswordSchema, requestData(req));
    if (!(await adminPasswordOk(req, password))) return res.status(403).json({ error: 'Contraseña incorrecta.' });
    const id = String(req.params.id);
    if (!(await retryLatePayout(id))) return res.status(409).json({ error: 'No hay transferencia pendiente para esta asesoría.' });
    await logAdminAction(req.userId!, 'retry_transfer', { type: 'booking', id });
    return res.json({ ok: true });
  }));

  app.get('/api/admin/funnel', requireAdmin, asyncRoute(async (_req, res) => res.json(await funnelReport(currentTerm()))));

  // ---- Fase 7: revisión de contenido ------------------------------------------
  app.get('/api/admin/content', requireAdmin, asyncRoute(async (_req, res) => res.json(await adminContent())));
  app.post('/api/admin/content/:id/review', requireAdmin, limits.writes, asyncRoute(async (req, res) => {
    const { tutor_id: tutorId } = parseBody(contentReviewSchema, requestData(req));
    const id = String(req.params.id);
    const result = await reviewContent(req.userId!, id, tutorId);
    if (result === 'no_content') return res.status(404).json({ error: 'Ese contenido no existe.' });
    if (result === 'not_eligible') {
      return res.status(409).json({ error: 'El asesor debe estar verificado y tener esta materia con kárdex verificado.' });
    }
    await logAdminAction(req.userId!, 'review_content', { type: 'content', id }, { tutor_id: tutorId });
    return res.json({ ok: true });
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
      const quota = await consumeAiCall(userId, today, 'photo', parsed.data.subject_id);
      if (!quota.ok) {
        if (quota.reason === 'budget') return res.status(503).json({ error: 'Profe Bot ya no puede ver fotos hoy. Vuelve mañana.', code: 'ai_budget' });
        if (quota.reason === 'unverified') {
          return res.status(403).json({ error: 'Confirma tu correo para subir fotos a Profe Bot.', code: 'email_unverified' });
        }
        if (quota.reason === 'quota') {
          // El cliente muestra aquí el paywall: "Pase de Parcial de <materia>".
          return res.status(429).json({ error: 'Ya usaste tus fotos de hoy. Mañana tienes más.', code: 'ai_photo_quota', subject_id: parsed.data.subject_id });
        }
        return res.status(401).json({ error: 'Sesión no válida.' });
      }

      const { subject_id: subjectId, professor_id: professorId } = parsed.data;
      await trackEvent('photo_uploaded', { userId }, { subject_id: subjectId, plan: quota.plan });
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
        await trackEvent('hint_received', { userId }, { subject_id: subjectId, conversation_id: conversationId });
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
    if (!(await rateConversation(req.userId!, conversationId, helpful))) return res.status(404).json({ error: 'No encontramos esa pista.' });
    // "Primera duda resuelta" (decisión 4 de la Fase 5): una pista con 👍.
    if (helpful) await trackEvent('hint_helpful', { userId: req.userId }, { conversation_id: conversationId });
    return res.json({ ok: true });
  }));

  /** "Revisado por" vigente de una materia (Fase 7). Público: solo el nombre del perfil de asesor. */
  app.get('/api/content/reviews', asyncRoute(async (req, res) => {
    const subjectId = typeof req.query.subject_id === 'string' ? req.query.subject_id : '';
    if (!(LAUNCH_SUBJECT_IDS as readonly string[]).includes(subjectId)) return res.status(400).json({ error: 'Materia no disponible.' });
    return res.json(await publicReviews(subjectId));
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

  // Asesorías con pago (Fase 4): alta en Stripe Connect, impartida, confirmación y cancelación.
  app.post('/api/tutor/connect', requireAuth, limits.checkout, asyncRoute(async (req, res) => res.json(await startOnboarding(req.userId!))));
  app.get('/api/tutor/connect', requireAuth, asyncRoute(async (req, res) => res.json(await connectStatus(req.userId!))));
  app.post('/api/tutor/bookings/:id/complete', requireAuth, limits.writes, asyncRoute(async (req, res) =>
    (await markBookingCompleted(req.userId!, String(req.params.id)))
      ? res.json({ ok: true })
      : res.status(409).json({ error: 'Solo puedes marcar una asesoría pagada cuya hora ya llegó.' })));
  /** El alumno confirma que se impartió: el pago al asesor sale ya, sin esperar 24 h. */
  app.post('/api/bookings/:id/confirm', requireAuth, limits.writes, asyncRoute(async (req, res) =>
    (await payOut(String(req.params.id), req.userId!))
      ? res.json({ ok: true })
      : res.status(409).json({ error: 'Esta asesoría no está pendiente de confirmar.' })));
  /** "El asesor no se presentó": congela el pago hasta que un admin decida (Fase 6). */
  app.post('/api/bookings/:id/no-show', requireAuth, limits.writes, asyncRoute(async (req, res) =>
    (await reportNoShow(req.userId!, String(req.params.id)))
      ? res.json({ ok: true })
      : res.status(409).json({ error: 'Ya no se puede reportar esta asesoría. Si tuviste un problema, escríbenos.' })));
  /** Cancela el alumno o el asesor; el reembolso lo fija la política (/reembolsos). */
  app.post('/api/bookings/:id/cancel', requireAuth, limits.writes, asyncRoute(async (req, res) => {
    const result = await cancelBooking(String(req.params.id), req.userId!);
    return result ? res.json({ ok: true, ...result }) : res.status(404).json({ error: 'No encontramos esa asesoría.' });
  }));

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
      record = await createBooking(userId, data as Parameters<typeof createBooking>[1]);
      if (record.conversation_id) await trackEvent('escalated', { userId }, { conversation_id: record.conversation_id });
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

    /** Expira una sesión; si ya no se puede porque se pagó (o se eligió transferencia), no se cobra otra vez. */
    const expireOrConflict = async (id: string) => {
      try {
        await stripe.checkout.sessions.expire(id);
      } catch {
        const current = await stripe.checkout.sessions.retrieve(id);
        if (current.status === 'complete') throw httpError(409, 'Ya hay un pago registrado; espera su confirmación.');
      }
    };

    if (body.kind === 'pass' || body.kind === 'semester') {
      const subjectId = body.kind === 'pass' ? body.subject_id : null;
      if (await coveringPurchase(user.id, body.kind, subjectId)) {
        return res.status(409).json({ error: 'Ya tienes ese acceso activo.' });
      }
      const priceId = body.kind === 'pass' ? config.stripe.pricePass : config.stripe.priceSemester;
      const listed = (await stripePrices())[body.kind];
      const endsAt = body.kind === 'pass' ? passWindow().ends : semesterEnd(config.semesterEndDates);
      if (!priceId || !listed || !endsAt) return res.status(503).json({ error: 'Esta compra no está disponible por ahora.' });

      const purchase = await openPurchase(user.id, { kind: body.kind, subjectId, amountCents: listed, endsAt });
      const previousId = (purchase.stripe_session_id as string | null) ?? null;
      if (previousId) {
        const previous = await stripe.checkout.sessions.retrieve(previousId);
        if (previous.status === 'complete') {
          return res.status(409).json({ error: 'Tu pago está en proceso. Si elegiste transferencia, el acceso se activa en cuanto llegue.' });
        }
        if (previous.status === 'open' && previous.expires_at * 1000 > Date.now() + 2 * 60_000) {
          return res.json({ url: previous.url, id: previous.id });
        }
        if (previous.status === 'open') await expireOrConflict(previous.id);
      }

      const created = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer: await ensureCustomer(stripe, user),
        line_items: [{ price: priceId, quantity: 1 }],
        // SPEI (M-9): Stripe da una CLABE; el acceso llega con async_payment_succeeded, no al volver.
        allowed_payment_method_types: ['card', 'customer_balance'], // customer_balance debe estar activo en el Dashboard
        payment_method_options: { customer_balance: { funding_type: 'bank_transfer', bank_transfer: { type: 'mx_bank_transfer' } } },
        client_reference_id: user.id,
        metadata: { ...metadata, purchase_id: purchase.id, ...(subjectId && { subject_id: subjectId }) },
        payment_intent_data: { metadata: { purchase_id: purchase.id } },
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_SEC,
        custom_text: refundNotice(),
        success_url: `${config.appUrl}/planes?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appUrl}/planes`,
      });
      // Al acreditar se compara contra el monto de ESTA sesión (no contra el precio en caché).
      const attached = await attachPurchaseSession(purchase.id, previousId, {
        id: created.id, expiresAt: created.expires_at * 1000, amountCents: created.amount_total ?? listed, endsAt,
      });
      if (!attached) {
        await stripe.checkout.sessions.expire(created.id);
        return res.status(409).json({ error: 'La compra cambió; vuelve a intentarlo.' });
      }
      session = created;
    } else {
      // A-2: una reserva tiene a lo más una sesión abierta. Ninguna llamada a Stripe ocurre dentro
      // de una transacción: la exclusión la da el compare-and-set de attachCheckoutSession.
      const booking = await getPayableBooking(body.booking_id, user.id);
      if (!booking) return res.status(404).json({ error: 'Booking is unavailable.' });
      const previousId = (booking.stripe_session_id as string | null) ?? null;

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
        // El grupo liga el cobro con la transferencia al asesor (separate charges and transfers).
        payment_intent_data: { transfer_group: booking.id, metadata: { booking_id: booking.id } },
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_SEC,
        custom_text: refundNotice(),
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
    await trackEvent('checkout_started', { userId: user.id }, { kind: body.kind });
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
    const result = await fulfillCheckoutSession(session);
    // pending: eligió transferencia (SPEI) y el dinero todavía no llega.
    return result.ok
      ? res.json({ ok: true, kind: result.kind })
      : res.json({ ok: false, status: session.payment_status, pending: session.status === 'complete' && session.payment_status === 'unpaid' });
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
    const requestId = res.locals.requestId as string;
    const raw = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 500;
    const status = raw >= 400 && raw <= 599 ? raw : 500;
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'El cuerpo no es JSON válido.' });
    }
    if (status >= 500) {
      console.error(`API request failed (${requestId}):`, error);
      // Nunca filtramos mensajes internos (rutas, SDKs, stack) al cliente; el id sirve para buscarlo.
      return res.status(status).json({ error: 'Error interno del servidor.', request_id: requestId });
    }
    return res.status(status).json({ error: error instanceof Error ? error.message : 'Solicitud inválida.' });
  });

  return app;
}
