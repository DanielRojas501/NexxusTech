import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type ClientRateLimitInfo, type Options, type Store } from 'express-rate-limit';
import { purgeRateLimits, rateLimitDecrement, rateLimitIncrement, rateLimitReset } from './store.js';

const MINUTE = 60_000;

interface LimiterOptions {
  windowMs: number;
  limit: number;
  message: string;
  /** Clave de agrupación; por defecto, la IP (los IPv6 se agrupan por subred /56). */
  key?: (req: Request) => string;
  /** Solo cuentan las respuestas con error (p. ej. inicios de sesión fallidos). */
  failuresOnly?: boolean;
}

const clientIp = (req: Request) => ipKeyGenerator(req.ip ?? '0.0.0.0');
const bodyEmail = (req: Request) =>
  typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';

/**
 * Contadores en Postgres (tabla rate_limit_hits): todas las instancias comparten el mismo
 * cupo, así que escalar a N réplicas ya no multiplica los límites por N (M-6).
 */
class PostgresStore implements Store {
  windowMs = MINUTE;
  localKeys = false;
  constructor(readonly prefix: string) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const { hits, resetAt } = await rateLimitIncrement(this.prefix + key, this.windowMs);
    return { totalHits: hits, resetTime: resetAt };
  }

  async decrement(key: string) {
    await rateLimitDecrement(this.prefix + key);
  }

  async resetKey(key: string) {
    await rateLimitReset(this.prefix + key);
  }
}

setInterval(() => {
  purgeRateLimits().catch((error: unknown) =>
    console.error('[rate-limit] No se pudo limpiar la tabla:', error instanceof Error ? error.message : error));
}, 60 * MINUTE).unref();

function limiter(name: string, options: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new PostgresStore(`${name}|`),
    // Si la DB falla, la petición sigue (y fallará igual en su propia consulta) en vez de un 500 extra.
    passOnStoreError: true,
    skipSuccessfulRequests: options.failuresOnly ?? false,
    keyGenerator: options.key ?? clientIp,
    handler: (_req, res) => {
      res.status(429).json({ error: options.message });
    },
  });
}

/**
 * Cada limitador guarda sus contadores en Postgres con su propio prefijo, así que dos
 * instancias de la app sobre la misma base comparten el cupo.
 *
 * Nota sobre redes compartidas: en una escuela muchos alumnos salen por la misma
 * IP; por eso los topes por IP son holgados y el control fino va por cuenta.
 */
export function createRateLimiters() {
  return {
    /** Red de seguridad para toda la API. */
    api: limiter('api', { windowMs: 15 * MINUTE, limit: 3000, message: 'Demasiadas solicitudes. Intenta de nuevo en unos minutos.' }),

    // Inicio de sesión: tres capas, todas cuentan SOLO intentos fallidos.
    loginByIp: limiter('loginByIp', {
      windowMs: 15 * MINUTE, limit: 100, failuresOnly: true,
      message: 'Demasiados intentos fallidos desde tu red. Intenta de nuevo en 15 minutos.',
    }),
    loginByIpAndEmail: limiter('loginByIpAndEmail', {
      windowMs: 15 * MINUTE, limit: 8, failuresOnly: true,
      key: (req) => `${clientIp(req)}|${bodyEmail(req)}`,
      message: 'Demasiados intentos fallidos para esta cuenta. Intenta de nuevo en 15 minutos o restablece tu contraseña.',
    }),
    loginByEmail: limiter('loginByEmail', {
      windowMs: 60 * MINUTE, limit: 30, failuresOnly: true,
      key: (req) => `acct|${bodyEmail(req)}`,
      message: 'Esta cuenta recibió demasiados intentos fallidos. Restablece tu contraseña o inténtalo más tarde.',
    }),

    register: limiter('register', { windowMs: 60 * MINUTE, limit: 30, message: 'Demasiados registros desde tu red. Intenta más tarde.' }),
    forgotByIp: limiter('forgotByIp', { windowMs: 60 * MINUTE, limit: 30, message: 'Demasiadas solicitudes de restablecimiento. Intenta más tarde.' }),
    forgotByEmail: limiter('forgotByEmail', {
      windowMs: 60 * MINUTE, limit: 3,
      key: (req) => `forgot|${bodyEmail(req)}`,
      message: 'Ya solicitaste varios enlaces para este correo. Revisa tu bandeja o intenta más tarde.',
    }),
    sendVerification: limiter('sendVerification', {
      windowMs: 60 * MINUTE, limit: 3,
      key: (req) => `verify|${req.userId ?? clientIp(req)}`,
      message: 'Ya te enviamos varios correos de verificación. Revisa tu bandeja o intenta más tarde.',
    }),
    // Solo cuentan los enlaces inválidos: un salón entero verificando su correo detrás del mismo NAT no se bloquea.
    verifyEmail: limiter('verifyEmail', {
      windowMs: 15 * MINUTE, limit: 30, failuresOnly: true,
      message: 'Demasiados enlaces inválidos. Intenta de nuevo en unos minutos.',
    }),
    resetPassword: limiter('resetPassword', { windowMs: 15 * MINUTE, limit: 20, message: 'Demasiados intentos. Intenta de nuevo en unos minutos.' }),
    /** Eventos del embudo (sin sesión): una visita por página, no ráfagas. */
    events: limiter('events', { windowMs: 10 * MINUTE, limit: 60, message: 'Demasiados eventos.' }),
    feedback: limiter('feedback', { windowMs: 60 * MINUTE, limit: 30, message: 'Has enviado demasiados comentarios. Intenta más tarde.' }),

    /** Por usuario autenticado (cuida el costo del proveedor de IA y la escritura en disco). */
    profeBot: limiter('profeBot', {
      windowMs: 10 * MINUTE, limit: 30,
      key: (req) => `bot|${req.userId ?? clientIp(req)}`,
      message: 'Has hecho muchas preguntas seguidas. Espera unos minutos.',
    }),
    /** "Me atoré": cada foto cuesta; la cuota diaria vive en la DB, esto frena ráfagas. */
    stuck: limiter('stuck', {
      windowMs: 10 * MINUTE, limit: 10,
      key: (req) => `stuck|${req.userId ?? clientIp(req)}`,
      message: 'Subiste muchas fotos seguidas. Espera unos minutos.',
    }),
    writes: limiter('writes', {
      windowMs: 15 * MINUTE, limit: 600,
      key: (req) => `write|${req.userId ?? clientIp(req)}`,
      message: 'Demasiadas operaciones. Intenta de nuevo en unos minutos.',
    }),
    checkout: limiter('checkout', {
      windowMs: 15 * MINUTE, limit: 30,
      key: (req) => `pay|${req.userId ?? clientIp(req)}`,
      message: 'Demasiados intentos de pago. Intenta de nuevo en unos minutos.',
    }),
  };
}

export type RateLimiters = ReturnType<typeof createRateLimiters>;
