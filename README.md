# ApoyandoTec

**Pasa el parcial de esta semana.** Plataforma de estudio para estudiantes del Instituto Tecnológico de Saltillo (ITS): ejercicios con pista, simulacros por materia y simuladores interactivos de Física General / Dinámica, Química General y Ecuaciones Diferenciales.

> Proyecto estudiantil independiente; no es un sitio oficial del TecNM.

## Qué hace

| Módulo | Ruta | Para qué sirve |
|---|---|---|
| Landing / Inicio | `/` | Sin sesión: landing pública. Con sesión o como invitado: las 3 materias, reto del día y accesos directos. |
| Materias | `/materia/:id` | Temario, teoría, ejemplos resueltos y ejercicios con revisión paso a paso. |
| Laboratorio | `/laboratorio` | Simuladores de las materias de lanzamiento (rotación, oscilador) y problemas en vivo, gratis y sin límite. |
| Examen | `/examen` | Simulacro de parcial de una materia, cronometrado, con calculadora y formulario. |
| Cátedra | `/catedra` | Formato de evaluación por profe y materia: ponderaciones, tipo de examen, formulario, calculadora y fechas de parciales. Solo campos cerrados, moderados antes de publicarse y con botón de reporte. |
| Moderación | `/admin/moderacion` | Solo `role = 'admin'` (se asigna por SQL): aprobar o rechazar formatos y profes, y atender reportes. |
| Me atoré / Profe Bot | `/tutor` | Foto del ejercicio → Claude ubica el paso donde fallaste y da una pista (sin el resultado) → seguimientos de texto con Profe Bot → "hablar con un asesor que llevó esta materia con tu profe". La foto no se guarda. |
| Asesores | `/asesores` | Asesores que llevaron cada materia (primero con tu profe). Con el cobro apagado, reservar envía una solicitud por correo al asesor; él ve sus solicitudes y registra las materias que llevó. |
| Aviso de privacidad / Términos | `/privacidad`, `/terminos` | Públicas. **Borrador** pendiente de revisión legal (`src/lib/legal.ts`). |

**Materias de lanzamiento:** Física General / Dinámica, Química General y Ecuaciones Diferenciales (`LAUNCH_SUBJECT_IDS` en `src/data/subjects.js`). El contenido de las otras 15 materias sigue en `src/data/` pero sin catálogo ni ruta; para reactivar una basta con agregar su id.

**Progreso:** XP y nivel, racha con protectores y reto del día. Se puede **explorar sin cuenta** (el avance se guarda en el navegador) o entrar con la **cuenta demo**.

## Arquitectura

```mermaid
flowchart LR
  subgraph Navegador
    UI[React + Vite<br/>páginas lazy por ruta]
    API_C[src/api/apiClient.js]
    Guest[(localStorage<br/>modo invitado / demo)]
    UI --> API_C
    UI --> Guest
  end

  subgraph Servidor[Express + TypeScript · mismo dominio]
    APP[server/app.ts<br/>rutas /api]
    AUTH[auth.ts<br/>JWT HS256]
    VAL[validation.ts<br/>listas blancas zod]
    RL[rateLimits.ts]
    STORE[store.ts<br/>única capa de datos]
    APP --> AUTH & VAL & RL --> STORE
  end

  DB[(PostgreSQL<br/>Railway · PGlite en local)]
  Stripe[[Stripe<br/>checkout + webhook]]
  Resend[[Resend<br/>correo de reset]]
  AI[[API de IA<br/>Profe Bot]]

  API_C -- HTTPS /api --> APP
  STORE --> DB
  APP <--> Stripe
  APP --> Resend
  APP --> AI
```

- **Frontend** (`src/`): React 18, React Router, TanStack Query, Tailwind + shadcn/ui, Three.js para los simuladores 3D y KaTeX para las fórmulas. Cada página se descarga cuando se visita.
- **Contenido** (`src/data/`): materias, bancos de exámenes y diagnóstico, y fórmulas están en el código, sin base de datos. El reto del día sale de una semilla por fecha, así que es el mismo para todo el ITS.
- **API** (`server/`): Express sirve `/api` y el frontend compilado. El cliente solo pide acciones; XP, precios, suscripción y estados los decide el servidor.
- **Datos**: PostgreSQL. `server/migrations/NNN_*.sql` definen las tablas: al arrancar, `server/db.ts` aplica en orden las que falten (bajo un *advisory lock*, así que varias instancias pueden arrancar a la vez) y las registra en `schema_migrations`. Un cambio de esquema es **siempre un archivo nuevo**; nunca se edita uno ya desplegado. `server/db.ts` conecta con `pg` si hay `DATABASE_URL` o con **PGlite** (Postgres embebido, sin instalar nada) en desarrollo y pruebas, y `server/store.ts` es la única puerta a los datos. Las reglas que leen y escriben (XP, créditos, reservas, pagos) corren en transacciones con `SELECT … FOR UPDATE`.
- **Reglas compartidas**: `src/lib/streakRules.ts` se usa en el navegador (modo invitado) y en el servidor, para que la racha se calcule igual en los dos lados.

### Estructura
```
NexxusTech/
├─ server/            API Express + TypeScript
│  ├─ app.ts          rutas (auth, functions/*, entities/*, Stripe)
│  ├─ config.ts       variables de entorno validadas con zod
│  ├─ auth.ts · rateLimits.ts · validation.ts
│  ├─ migrations/     esquema de PostgreSQL en archivos numerados (001_base.sql, 002_…)
│  ├─ db.ts           conexión (pg en producción, PGlite en local)
│  ├─ store.ts        acceso a datos y reglas de negocio
│  ├─ stripeService.ts · mailer.ts · pricing.ts
│  └─ tests/          pruebas de seguridad, pagos, Profe Bot, migraciones y racha (node:test)
├─ src/               Frontend React
│  ├─ api/apiClient.js   único punto de contacto con la API
│  ├─ pages/          una por ruta
│  ├─ components/     ui/ (shadcn), sims/, exam/, subject/, dashboard/, monetization/…
│  ├─ data/           contenido académico
│  └─ lib/ · hooks/
├─ public/            manifest, íconos PWA
└─ vite.config.js     alias "@" → src/
```

## Requisitos
- Node.js 20 o superior · npm

## Desarrollo local
1. `cp .env.example .env` y define `JWT_SECRET` (mín. 32 caracteres):
   `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
   (en desarrollo, si falta, se usa un secreto aleatorio temporal y las sesiones se pierden al reiniciar).
2. `npm install`
3. `npm run dev:server` (API en :3000) y, en otra terminal, `npm run dev` (Vite en :5173).
4. Los datos locales viven en `./data/pg` (PGlite). Para usar un Postgres real, define `DATABASE_URL`.
5. En desarrollo los enlaces de "Olvidé mi contraseña" y de verificación de correo se imprimen en la **consola del servidor** (nunca en la respuesta HTTP). Profe Bot exige correo verificado: abre ese enlace para probarlo.

## Pruebas y verificación
```bash
npm run test:launch       # 7 pruebas: solo las 3 materias en catálogo, búsqueda, examen y Laboratorio
npm run test:server       # 100 pruebas (JWT, mass-assignment, reservas y pagos, cuota de IA, migraciones, rate limit, racha…)
npm run typecheck:server  # tipos del backend
npm run typecheck         # frontend (checkJs por archivo con // @ts-check)
npm run check             # todo lo anterior + lint + build
```

## Despliegue (Railway / Render / Fly)
El servidor Express sirve el frontend compilado y la API en el **mismo dominio**; no hace falta `VITE_API_BASE_URL`.

1. **Base de datos**: agrega un servicio PostgreSQL al proyecto (en Railway: *New → Database → PostgreSQL*).
2. Variables de entorno (ver `.env.example`):
   | Variable | Obligatoria | Nota |
   |---|---|---|
   | `JWT_SECRET` | ✅ | ≥ 32 caracteres aleatorios. Sin ella el servidor **no arranca**. |
   | `APP_URL` | ✅ | `https://tu-dominio.com` (enlaces de correo, Stripe y CORS). |
   | `DATABASE_URL` | ✅ | En Railway: `${{Postgres.DATABASE_URL}}` (referencia al servicio). |
   | `TRUST_PROXY` | — | `1` por defecto en producción (necesario para el rate limit detrás del proxy). |
   | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PASS`, `STRIPE_PRICE_SEMESTER` | si usas pagos | Con Stripe activo en producción, las tres últimas son obligatorias. Los precios son de pago único en MXN. |
   | `SEMESTER_END_DATES` | para vender el semestral | Fechas `YYYY-MM-DD` separadas por coma (calendario del ITS). El Premium semestral vence al final de la siguiente. |
   | `CSP_MODE` | — | `report-only` por defecto: la Content-Security-Policy solo reporta (a `/api/csp-report`, contadas en `events`). Con `enforce` bloquea. |
   | `BOOKING_PAYMENTS_ENABLED` | — | `false` por defecto en producción: el cobro de asesorías (Stripe Connect) responde 503 hasta activarlo con `true`. |
   | `RESEND_API_KEY`, `MAIL_FROM` | para restablecer contraseña y verificar correo | Sin proveedor, `/forgot-password` responde 503 y nadie puede verificar su correo (Profe Bot queda solo en modo simulado). |
   | `ANTHROPIC_API_KEY`, `STUCK_MODEL`, `TEXT_MODEL` | para Profe Bot | Sin llave, Profe Bot de texto responde en modo simulado y subir foto responde 503. `STUCK_MODEL` (foto) es `claude-sonnet-5-5` y `TEXT_MODEL` (texto) `claude-haiku-5-5` por defecto. Antes de cambiar el de foto corre `npm run eval:stuck` con fotos reales. |
   | `AI_DAILY_BUDGET_MXN` | — | Tope global de gasto en IA por día (50 por defecto). Al llegar, Profe Bot responde en modo simulado hasta el día siguiente. Pon también un límite mensual en el panel del proveedor. |
3. Build y arranque: `npm ci && npm run build` → `npm start`. El build compila el frontend a `dist/` y el servidor a `dist-server/` (con las migraciones); `npm start` corre `node dist-server/server/index.js` con `NODE_ENV=production` (cualquier valor distinto de `development`/`test` se trata como producción). En desarrollo sigue `npm run dev:server` con `tsx`.
4. Healthcheck: `GET /api/health` (hace `SELECT 1`; responde 503 si la base no contesta en 2 s). `GET /api/live` solo indica que el proceso responde.

### Webhook de Stripe (necesario para acreditar SPEI y revocar reembolsos)
En el Dashboard de Stripe → *Developers → Webhooks → Add endpoint*:
- URL: `https://tu-dominio.com/api/stripe/webhook`
- Eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`,
  `charge.dispute.created` y, con *"Listen to events on Connected accounts"*, `account.updated`.
  Sin `async_payment_succeeded` un SPEI nunca da acceso; sin `charge.refunded` un reembolso no lo quita.
- En *Settings → Payment methods* activa **Bank transfers (customer balance)** para que Checkout ofrezca SPEI.
- Copia el *Signing secret* (`whsec_…`) a `STRIPE_WEBHOOK_SECRET`.

Prueba local: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.

## Modelo de seguridad (resumen)
- **El cliente nunca fija XP, nivel, créditos, suscripción, `is_tutor`, precios ni estados.** `PATCH /api/auth/me` solo acepta `full_name`; lo demás cambia por reglas del servidor (`/functions/awardXp`, `/consume3DCredit`, Stripe, creación de `TutorProfile`).
- Cada entidad tiene una **lista blanca** de campos (`server/validation.ts`); lo demás se descarta.
- Las reservas calculan el precio y la comisión en el servidor a partir de la tarifa del asesor, y quedan inmutables al pagarse. Cada reserva tiene a lo más una sesión de Checkout abierta (31 min); mientras se paga no se puede editar ni borrar, y un cobro que no se puede cumplir (reserva borrada, ya pagada o con otro monto) se **reembolsa automáticamente**.
- JWT HS256 con `iss`/`aud`/`exp` y versión de credenciales: cambiar la contraseña revoca todas las sesiones.
- Rate limiting por IP, por cuenta y por usuario, con contadores en Postgres compartidos entre instancias; webhook con firma verificada e idempotente.
- Profe Bot: correo verificado obligatorio, cuota diaria por usuario en la base (20 en Free, 200 en Premium), tope global de gasto diario, reglas en el rol `system` e historial guardado en el servidor (el cliente no puede escribirlo).
