# Plan por fases

Fecha: 2026-11-28 · Rama base: `fix/build-y-guinda` (commit `0e75b08`) · Fuentes: `CLAUDE.md` (visión), `docs/auditoria-codigo.md`, `docs/auditoria-producto.md`, `docs/costeo.md`.

## Cómo leer este plan

- **Cada fase se despliega sola.** Al terminar una fase, `main` queda en un estado que se puede publicar en Railway aunque la siguiente nunca empiece. Ninguna fase deja una pantalla que prometa algo que la fase todavía no entrega.
- **Cada fase termina con `npm run check` en verde** (typecheck de servidor y frontend, lint, pruebas y build) y con las pruebas nuevas que se listan.
- **Pruebas:** siguen el patrón actual de `server/tests/*.test.ts` (`node:test` + PGlite + la app real, con el helper `call()`), y cada archivo nuevo se agrega al script `test:server` de `package.json`.
- **Esquema:** desde la Fase 0 cada cambio es un archivo numerado en `server/migrations/` y nunca se edita uno ya desplegado. La Fase 0 dejó `001_base.sql` (el antiguo `schema.sql`), `002_fase0_pagos_e_ia.sql` y `003_rate_limits.sql`; las fases siguientes siguen en `004`.
- **Tamaño:** S ≈ 1-3 días, M ≈ 4-8 días, L ≈ 2-3 semanas, para una persona. No incluye producción de contenido académico.
- **"Decisiones tuyas"** son las que no puedo tomar desde el código. Si no las tomas, la fase usa el valor por defecto marcado con **(def.)**.

## Dependencias

```
Fase 0 ──► Fase 1 ──► Fase 2 ──► Fase 3 ──► Fase 4 ──► Fase 5 ──► Fase 6 ──► Fase 7
  │                     │          ▲          ▲
  │                     └─ profes ─┘          │
  ├─ A-2 (checkout ligado, reembolso) ────────┤  no se cobra Pase de Parcial sin A-2
  ├─ A-3 (cuota de IA en la DB) ─────┬────────┤  no se sube foto ni se vende IA sin A-3
  ├─ A-4 (rol system, historial en servidor) ─┘  no se sube foto sin A-4
  └─ M-6 (migraciones) ─► todas las fases siguientes
```

---

## Fase 0 · Seguridad y pagos ✅ HECHA (2026-11-28)

**Objetivo:** cerrar todos los hallazgos CRÍTICO y ALTO de `docs/auditoria-codigo.md`, en el orden de su sección 5, y dejar migraciones numeradas para todo lo que sigue.

**Resultado:** 0.1 a 0.5 implementados, `npm run check` en verde (64 pruebas). Lo que cambió respecto a lo planeado:
- **Migraciones (0.5):** no hubo un paso intermedio con `ALTER … IF NOT EXISTS` en `schema.sql`. Los archivos quedaron así:
  - `001_base.sql`: el `schema.sql` desplegado, sin cambios. Es idempotente, así que corre sobre la base actual de producción sin "marcarla como aplicada" a mano.
  - `002_fase0_pagos_e_ia.sql`: los cambios de 0.1 y 0.3.
  - `003_rate_limits.sql`: la tabla del rate limit compartido.

  Corren al arrancar, todas en una transacción bajo `pg_advisory_xact_lock`. No hizo falta el script `npm run migrate` ni un paso de *release*.
- **Pruebas:** en lugar de `migrations.test.ts`, el archivo se llama `server/tests/infra.test.ts` y cubre migraciones, healthcheck y rate limit compartido. Hay además `bookingCheckout.test.ts` y `profeBot.test.ts`. La concurrencia de migraciones se probó con dos `migrate()` simultáneos sobre PGlite; el *advisory lock* con dos procesos sobre Postgres real hay que verlo en Railway (ver "Pruebas a mano").
- **0.1:** ninguna llamada a Stripe ocurre dentro de una transacción. La reserva se lee, se habla con Stripe y la sesión nueva se guarda con un *compare-and-set* sobre `stripe_session_id`; si dos clics se cruzan, la sesión sobrante se expira en Stripe y los dos reciben la misma. Por eso tampoco se usa llave de idempotencia (una llave repetida con otro `expires_at` haría fallar el reintento). Se agregaron los eventos `checkout.session.expired` y `checkout.session.async_payment_failed`, que devuelven la reserva a `pending`; sin ellos una reserva con pago vencido quedaría bloqueada. Al borrar un perfil de asesor sin reservas pagadas, sus solicitudes `pending` se borran con él (la FK ahora es `RESTRICT`).
- **0.3:** en producción, si hay `AI_API_KEY` sin `RESEND_API_KEY`/`MAIL_FROM`, el servidor **no arranca**: Profe Bot exige correo verificado y sin proveedor nadie podría verificarse. `verify-email` tiene su propio límite, que solo cuenta enlaces inválidos. El costo de IA se cuenta con un estimado fijo de 1 centavo por llamada (`AI_CALL_COST_CENTS` en `server/pricing.ts`), marcado con `ponytail:`. La Fase 3 lo sustituye por el costo real según `usage`. La cuota Premium quedó en 200 al día. Solo `AI_DAILY_BUDGET_MXN` es variable de entorno.
- **0.4:** la portada ya no carga Three.js. `LiveProblem` (página de materia) todavía lo importa directo; no es la portada, así que queda fuera de M-7.

**Pruebas a mano antes de desplegar:** ver la sección "Fase 0: verificación manual" al final de este documento.

**Estado de partida (commit `0e75b08`):**
- C-1, paso 6, **hecho:** `BOOKING_PAYMENTS_ENABLED` apaga el checkout de reservas en producción.
- A-1 **casi hecho:** `ProfInsight` y `TutorProfile` ya no devuelven `created_by_*`, no se filtran ni ordenan por autor, y el registro deja `full_name` vacío. Falta exigir sesión para leer `ProfInsight` (paso 2 de A-1).
- Error ×1000 de la armadura **corregido**.

**Decisiones tuyas antes de empezar:**
1. Cuota diaria de Profe Bot mientras no existan los planes de la Fase 4. **(def.)** 20 preguntas de texto al día por cuenta verificada; los invitados siguen con el bot simulado.
2. Presupuesto global diario de IA, en MXN, que al agotarse pasa todo al bot simulado. **(def.)** $50 MXN/día, más el límite de gasto mensual en el panel del proveedor.
3. ¿Exigir correo verificado para usar la IA? (A-3 lo recomienda.) **(def.)** Sí, con el Resend que ya está configurado.

### 0.1 · C-1 / A-2: pago ligado a la reserva y reembolso automático ✅

C-1 completo (Stripe Connect) es parte de la Fase 4. Aquí se deja el cobro apagado y se arreglan las piezas que la Fase 4 y el Pase de Parcial van a reutilizar.

| Archivo | Cambio |
|---|---|
| `server/app.ts` (`createCheckoutSession`) | Si la reserva ya tiene una sesión abierta, devolver su URL; si venció, `stripe.checkout.sessions.expire` y crear otra. Pasar `expires_at` a 30 min. La llave de idempotencia deja de depender de `checkoutBucket()` y usa `booking.id` + intento. |
| `server/store.ts` (`updateRecord`, `removeRecord`, `confirmBookingPayment`) | Bloquear edición y borrado con `status = 'awaiting_payment'`. Rechazar con 409 el borrado de un `TutorProfile` con reservas `confirmed` (C-1, paso 5). |
| `server/stripeService.ts` | Si el pago llega con `not_found` o `amount_mismatch`: `stripe.refunds.create({ payment_intent })` y `console.error` con el id de sesión. |
| `server/tests/bookingPayments.test.ts` | Casos nuevos (abajo). |

**Esquema (al final de `schema.sql`):**
```sql
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checkout_expires_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('pending', 'awaiting_payment', 'confirmed'));
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_tutor_id_fkey;
ALTER TABLE bookings ADD CONSTRAINT bookings_tutor_id_fkey
  FOREIGN KEY (tutor_id) REFERENCES tutor_profiles(id) ON DELETE RESTRICT;  -- M-8
```

### 0.2 · A-1: terminar ✅

| Archivo | Cambio |
|---|---|
| `server/app.ts` / `server/store.ts` | Leer `ProfInsight` exige sesión (`TutorProfile` sigue público). En la Fase 2 `ProfInsight` desaparece; esto cubre el tiempo intermedio. |
| `server/tests/security.test.ts` | El GET anónimo de `ProfInsight` responde 401. |

### 0.3 · A-3 / A-4: cuota de IA en la DB y prompt con roles ✅

| Archivo | Cambio |
|---|---|
| `server/store.ts` | `consumeAiCall(userId, today)` con `SELECT … FOR UPDATE`, igual que `consume3DCredit`. Contador global del día en `ai_usage_daily`, con costo estimado en centavos. |
| `server/app.ts` (`profeBot`) | 1) Revisar la cuota antes de llamar al proveedor (429 con mensaje claro). 2) Reglas en un mensaje `system`. 3) El historial lo arma el servidor desde `ai_messages`; el cliente solo manda `conversation_id` y la pregunta. 4) El contexto del ejercicio va delimitado como datos (`<ejercicio>…</ejercicio>`). 5) Si el presupuesto global se agotó, responder `{ fallback: true }` para que el cliente use el bot simulado. |
| `server/app.ts` (auth) | `POST /auth/verify-email` y el envío del enlace al registrarse. La IA exige `email_verified_at`. |
| `server/mailer.ts` | Plantilla de verificación. |
| `server/config.ts` | `AI_DAILY_BUDGET_MXN`, `AI_FREE_DAILY_CALLS`. |
| `src/lib/askProfeBot.js`, `src/components/tutor/ProfeBot.jsx` | Mandar `conversation_id` en lugar de `history`; mostrar cuota restante y el aviso de verificar el correo. |
| `.env.example`, `README.md` | Las variables nuevas. |

**Esquema (al final de `schema.sql`):**
```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_today integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_calls_date date;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_usage_daily (
  day        date PRIMARY KEY,
  calls      integer NOT NULL DEFAULT 0,
  cost_cents integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ai_conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context    text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_messages (
  id              bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_messages_conv_idx ON ai_messages (conversation_id, id);
```

### 0.4 · M-7: Three.js fuera de la portada ✅

| Archivo | Cambio |
|---|---|
| `src/components/dashboard/MetricCards.jsx` | Cambiar `Object.keys(SIMS).length` por una constante exportada desde un módulo sin Three.js (`src/components/sims/simIds.js`). |
| `src/components/sims/registry.jsx` | Cada simulador con `lazy(() => import(…))`. |
| `vite.config.js:13` | Corregir el comentario. |

### 0.5 · M-5 / M-6: healthcheck, migraciones numeradas y rate limit compartido ✅

| Archivo | Cambio |
|---|---|
| `server/app.ts` | `/api/health` hace `SELECT 1` con timeout de 2 s y responde 503 si falla; `/api/live` sin DB. |
| `server/db.ts` | Sustituir `exec(schema.sql)` por un runner: `pg_advisory_lock`, tabla `schema_migrations`, aplicar en orden los `server/migrations/NNN_*.sql` que falten, cada uno en su transacción. En una DB existente (ya tiene `users`), marcar `001` como aplicado sin ejecutarlo. |
| `server/migrations/001_base.sql` | `schema.sql` tal como quede después de 0.1 y 0.3. Se borra `schema.sql` y se actualiza `AGENTS.md` para que apunte a `server/migrations/`. |
| `server/rateLimits.ts` | Store de `express-rate-limit` sobre Postgres (tabla `rate_limit_hits`, `INSERT … ON CONFLICT … RETURNING`), unas 30 líneas, sin dependencia nueva. |
| `package.json` | `"migrate": "tsx server/migrate.ts"` para el paso de *release* en Railway. |

**Esquema (`002_rate_limits.sql`):**
```sql
CREATE TABLE schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE rate_limit_hits (key text PRIMARY KEY, hits integer NOT NULL, reset_at timestamptz NOT NULL);
```
(`schema_migrations` la crea el runner antes de todo; aquí se lista para que quede documentada.)

### Criterios de aceptación (Fase 0) — cubiertos por pruebas automáticas salvo 2 y 4 en Stripe real, y 12 con Postgres real

1. Con `BOOKING_PAYMENTS_ENABLED` sin definir, `NODE_ENV=production` y Stripe configurado, `createCheckoutSession {kind:'booking'}` responde 503.
2. Dos llamadas a `createCheckoutSession` para la misma reserva en menos de 30 min devuelven la **misma** URL. Pasado `expires_at`, la sesión anterior queda `expired` en Stripe (modo test) antes de crear otra.
3. `PATCH` y `DELETE` de una reserva `awaiting_payment` responden 409.
4. Un webhook `checkout.session.completed` de una reserva inexistente o con otro monto genera un reembolso (se ve en el Dashboard de Stripe en modo test) y un `console.error`.
5. `DELETE /api/entities/TutorProfile/:id` con una reserva `confirmed` responde 409.
6. `GET /api/entities/ProfInsight` sin token responde 401.
7. La llamada 21 del día a Profe Bot (cuenta gratuita) responde 429 aunque se repartan entre dos procesos del servidor. Una cuenta sin correo verificado recibe 403.
8. Un `history` mandado por el cliente se ignora: el payload que sale hacia el proveedor (mock) tiene un mensaje `system` y solo mensajes `user`/`assistant` leídos de `ai_messages`.
9. Con `ai_usage_daily.cost_cents` por encima del presupuesto, Profe Bot responde `{ fallback: true }` sin llamar al proveedor.
10. En el build, el chunk de `/` no importa `vendor-three` (revisar `dist/assets/index-*.js` o el reporte de Vite).
11. Con la DB detenida, `/api/health` responde 503 en menos de 3 s.
12. Dos procesos que arrancan a la vez sobre la misma DB vacía arrancan los dos sin error, y `schema_migrations` tiene `001` y `002` una sola vez.
13. Una DB creada con el `schema.sql` actual arranca con el runner sin perder datos.

### Pruebas (Fase 0)

- `server/tests/bookingPayments.test.ts`: misma URL en dos intentos; expiración y recreación; 409 al editar o borrar en `awaiting_payment`; reembolso ante `not_found` y `amount_mismatch` (Stripe mockeado, se verifica la llamada a `refunds.create`); 409 al borrar un perfil con reservas confirmadas.
- `server/tests/profeBot.test.ts` (nuevo): cuota diaria en la DB con dos instancias de `createApp()` sobre la misma DB; 403 sin correo verificado; el `fetch` al proveedor (mock) recibe `system` + historial del servidor; `history` del cliente ignorado; fallback por presupuesto global.
- `server/tests/migrations.test.ts` (nuevo): DB vacía → 001 y 002; DB con el esquema viejo → solo 002; dos runners concurrentes → una sola aplicación.
- `server/tests/security.test.ts`: 401 en `ProfInsight` anónimo; `/api/health` con la DB cerrada responde 503.

### Riesgos (Fase 0)

- **El runner de migraciones toca el arranque de producción.** Probar el caso "DB existente" contra una copia real de Railway (`pg_dump` → una DB temporal) antes de desplegar. *(Automatizado contra el esquema anterior en `infra.test.ts`; falta la copia real.)*
- Cambiar `profeBot` a `conversation_id` rompe clientes con la versión vieja en caché (PWA). Aceptar `history` durante una versión, ignorándolo, en lugar de responder 400. *(Hecho: `history` se acepta y se ignora.)*
- La verificación de correo agrega fricción al registro justo antes de la Fase 1. Se puede usar la app sin verificar; solo la IA lo exige.

**Tamaño:** M-L (≈ 8-10 días). 0.2 y 0.4 son S y se pueden desplegar el primer día.

---

## Fase 1 · Reenfoque ✅ HECHA (2026-11-29)

**Objetivo:** que un visitante entienda en 5 segundos "pasa el parcial de esta semana", con una sola marca, tres materias y sin módulos que distraigan.

**Decisiones tomadas:** marca **ApoyandoTec**; aviso de privacidad y términos como **borrador marcado** (`TERMS_VERSION = '2026-11-29-borrador'`); cuenta demo `demo@example.com`. `npm run check` en verde (64 pruebas del servidor + 7 de `test:launch`).

**Lo que cambió respecto a lo planeado:**
- **Rutas:** el inicio no pasó a `/inicio`. `/` muestra la landing a quien no tiene sesión y el inicio a quien la tiene o explora como invitado (dos `ProtectedRoute` con distinto `unauthenticatedElement`). Así no hubo que cambiar ningún enlace a `/`. Una materia oculta (`/materia/calculo-integral`) muestra "No encontramos esta materia" dentro de la app, no la página 404 genérica.
- **Filtro de materias:** `LAUNCH_SUBJECT_IDS` vive en `src/data/subjects.js` (no en un `launch.js` aparte) y `SUBJECTS` ya viene filtrado, así que catálogo, búsqueda, `getSubject`, Cátedra y examen lo heredan sin tocar cada uno.
- **Paleta (decisión 2):** no se quitó el tema "Clásico", porque es el **único modo claro**. Se renombró a "Clásico claro" y se quitó "Tec" de los nombres de color. Los colores guinda y dorado siguen igual: cambiarlos es trabajo de diseño y queda como pregunta abierta.
- **Premium:** el panel y el paywall se **borraron** (no solo se ocultaron); la Fase 4 los rehace con los planes nuevos. El checkout de Premium sigue en el servidor, sin entrada en la UI.
- **Se borraron también** `MetricCards`, `AreaFilters`, `EvalModeReco` y `simIds.js` (el Dashboard reducido ya no los usa) y `diagnosticBank.js`. En el servidor siguen `DiagnosticResult` y el bono de XP del diagnóstico, sin pantalla.
- **Examen:** el banco tenía 1-2 generadores por materia. Se agregaron 2 de Física (caída libre, MRUA), 3 de Ecuaciones Diferenciales (decaimiento, periodo masa-resorte, enfriamiento de Newton) y 3 de Química (moles, molaridad, dilución), y se corrigió el bloque con fricción que podía dar aceleración negativa (auditoría de producto, sección 2).
- **Laboratorio:** quedan solo los simuladores de las 3 materias (rotación y oscilador; Química no tiene simulador) y los problemas en vivo de Física y Ecuaciones Diferenciales. Sin límite diario ni paywall.
- **Pruebas:** `launch.test.ts` corre con `npm run test:launch` (necesita el alias `@/` del frontend), incluido en `npm run check`.
- **Code review:** se corrigió que el simulacro podía repetir enunciados (ahora se re-sortean), que el layout se remontaba al pasar de Inicio a otra sección (un solo árbol de rutas), que una caída del servidor cerraba la sesión y mandaba a la landing (solo un 401 la cierra; si no, "Reintentar"), que las reservas usaban la fecha UTC, y que el token con la llave anterior se quedaba en el navegador (se borra al cargar; es la única mención de `nexxustech` en `src/`, a propósito).
- **Usuarios existentes** quedan con `terms_accepted_at` vacío; no se les pide aceptar al entrar. Si el abogado lo pide, es una pantalla de aceptación en la Fase 2.

**Pruebas a mano antes de desplegar:** ver "Fase 1: verificación manual" al final.

**Decisiones tuyas antes de empezar:**
1. **Nombre final** (ApoyandoTec, NexxusTech u otro) y resultado de la búsqueda en IMPI. Bloquea la fase: unificarlo cambia `iss`/`aud` del JWT y `TOKEN_KEY`, lo que cierra la sesión de todos. Conviene hacerlo ahora, antes de tener usuarios reales.
2. **Paleta.** La guinda y dorado del tema "Clásico Tec Saltillo" sugieren afiliación. **(def.)** Quitar ese tema y dejar el resto.
3. **Laboratorio:** ¿solo los simuladores de las 3 materias o todos? **(def.)** Solo los de las 3 materias, y sin límite diario de 3D (la visión dice "simuladores gratis").
4. **Aviso de privacidad y términos:** el texto lo debe revisar un abogado. Yo dejo un borrador con las transferencias reales (proveedor de IA, Stripe, Resend, Railway). ¿Publicas con el borrador o esperas la revisión? **(def.)** No se despliega sin la revisión.
5. Dominio propio para la cuenta demo (sustituye `demo@saltillo.tecnm.mx`).

| Archivo | Cambio |
|---|---|
| `src/data/launch.js` (nuevo, 1 línea) | `export const LAUNCH_SUBJECTS = ['fisica-dinamica', 'quimica-general', 'ecuaciones-diferenciales']`. |
| `src/data/subjects.js`, `src/data/searchIndex.js`, `src/data/examBank.js`, `src/components/dashboard/DailyChallenge.jsx`, `src/pages/Lab.jsx` | Filtrar por `LAUNCH_SUBJECTS`. Los datos de las otras 15 materias se quedan en el repo, sin ruta. |
| `src/pages/Exam.jsx` | Selector de materia (solo las 3) en lugar de mezclar 11. |
| `src/App.jsx` | Quitar `/diagnostico` y `/formulario` (ELIMINAR-OCULTAR). Nuevas rutas públicas `/`, `/privacidad` y `/terminos`. El Dashboard pasa a `/inicio`; el que ya tenga sesión entra directo ahí. |
| `src/pages/Landing.jsx` (nuevo) | "Pasa el parcial de esta semana": las 3 materias, el loop (foto → pista → asesor) **marcado como "próximamente" hasta la Fase 3**, CTA a "Explorar sin cuenta" y "Crear cuenta". Sin Three.js. |
| `src/pages/Privacidad.jsx`, `src/pages/Terminos.jsx` (nuevos) | Texto estático. |
| `src/pages/Register.jsx`, `server/validation.ts`, `server/app.ts` | Casilla obligatoria de aceptación; el servidor guarda `terms_accepted_at` y `terms_version`. |
| `src/components/monetization/AdBanner.jsx` | Borrar, junto con sus usos en `Dashboard.jsx`, `Lab.jsx` y `Asesores.jsx`. |
| `src/pages/Diagnostico.jsx`, `src/pages/Formulario.jsx` | Borrar (git conserva la historia). `FormulaSheet.jsx` se queda porque lo usa el examen. |
| `src/components/monetization/PremiumPanel.jsx`, `PaywallModal.jsx`, `src/lib/monetization.js` | Quitar los beneficios que no existen o ya son gratis (riesgo PROFECO) y el paywall de 3D (incluye el bug de `Lab.jsx:92`). Premium queda con lo que sí da hoy, o se oculta hasta la Fase 4 **(def.: ocultar)**. |
| `server/pricing.ts`, `server/app.ts` (`consume3DCredit`) | Quitar el límite de 3D. |
| Marca: `index.html`, `public/manifest.json`, `server/mailer.ts`, `server/auth.ts` (`iss`/`aud`), `src/api/apiClient.js` (`TOKEN_KEY`), `src/lib/guestStore.js`, `src/components/AuthLayout.jsx`, `src/components/layout/AppLayout.jsx`, `src/components/dashboard/Hero.jsx`, `src/components/subject/ModuleLesson.jsx`, `src/components/dashboard/DailyChallenge.jsx`, `src/lib/ThemeContext.jsx`, `src/components/settings/StylePanel.jsx`, `package.json`, `README.md`, `server/tests/*` | Un solo nombre. Quitar "Tec Saltillo · UCA", "ITS/UCA", "MI ESTILO ITS" y "Asesor Oficial" (`ApplyTutorDialog.jsx:59`). Aviso "Proyecto no oficial, sin relación con el TecNM" en el pie de toda la app. |
| `src/components/asesores/ApplyTutorDialog.jsx:61`, `TutorCard.jsx:42` | "Recibes el 85 %" en lugar de "comisión del 85 %". Sin calificaciones se muestra "Nuevo", no 5.0. |
| `src/pages/Dashboard.jsx` | Reducir a: materia, reto del día, accesos a las 3 materias. "Mi parcial" completo llega en la Fase 2. |

**Esquema (`004_terminos.sql`):**
```sql
ALTER TABLE users ADD COLUMN terms_accepted_at timestamptz;
ALTER TABLE users ADD COLUMN terms_version text;
ALTER TABLE users DROP COLUMN daily_3d_credits, DROP COLUMN daily_reset_date;
```

### Criterios de aceptación (Fase 1)

1. `grep -ri` del nombre descartado en `src/`, `server/`, `index.html` y `public/` no encuentra nada.
2. `grep -ri "tecnm.mx\|oficial\|UCA\|Tec Saltillo"` en `src/` solo encuentra el aviso de "no oficial".
3. Un visitante sin sesión en `/` ve la landing; en ningún punto ve un formulario de login sin haberlo pedido.
4. El catálogo, la búsqueda, el examen, el reto del día y el Laboratorio solo muestran las 3 materias. `/materia/calculo-integral` responde la página 404.
5. `/diagnostico` y `/formulario` responden la página 404; no hay enlaces a ellos.
6. `POST /api/auth/register` sin `accept_terms: true` responde 400; con él, `terms_accepted_at` queda guardado.
7. `/privacidad` y `/terminos` cargan sin sesión y la landing y el registro enlazan a ellas.
8. Un usuario puede abrir el 4.º simulador 3D del día sin paywall.
9. La landing no carga `vendor-three` ni `vendor-katex`. Lighthouse móvil ≥ 85 en rendimiento.

### Pruebas (Fase 1)

- `server/tests/security.test.ts`: el registro exige `accept_terms`; `iss`/`aud` nuevos (el token con el nombre viejo se rechaza).
- `server/tests/launch.test.ts` (nuevo, sin DB): `import` de `src/data/*` y verificar que cada lista expuesta solo trae IDs de `LAUNCH_SUBJECTS` y que cada uno existe en `subjects.js`.
- Manual (checklist en el PR): landing en móvil, registro con la casilla, flujo invitado → materia → pista.

### Riesgos (Fase 1)

- **El contenido de las 3 materias está al 25 %** (2 módulos de 8 temas). Química no tiene simulador ni problema en vivo. La landing no debe prometer cobertura que no existe; producir 6-8 módulos por parcial es trabajo de contenido que corre en paralelo a las Fases 2-3 y no está en esta estimación.
- Cerrar la sesión de todos al cambiar el JWT. Bajo ahora; caro después.
- Borrar las otras 15 materias del catálogo puede molestar a usuarios actuales. Se quedan en el repo y se reactivan cambiando una línea.

**Tamaño:** M (≈ 6-8 días, sin contar el texto legal).

---

## Fase 2 · Cátedra → "Formato de evaluación" ✅ HECHA (2026-11-29)

**Objetivo:** sustituir los "tips de profes" de texto libre por campos factuales por profe, materia y semestre, con reporte y moderación previa.

**Decisiones tomadas (valores por defecto):** nombre completo del profe; modera quien tenga `role = 'admin'`; los campos de la tabla; el alumno captura las fechas de sus parciales. `npm run check` en verde (83 pruebas del servidor + 7 de `test:launch`).

**Lo que cambió respecto a lo planeado:**
- **`prof_insights` no se borró (decisión 2).** Exportarla requiere acceso a la base de producción. La API ya no la lee ni la escribe (`/api/entities/ProfInsight` responde 404) y la migración `005` la deja intacta. Cuando la exportes, una migración nueva hace el `DROP TABLE prof_insights`.
- **Rutas propias en lugar del CRUD genérico:** `GET /api/catedra/professors`, `GET/POST /api/catedra/formats`, `POST /api/reports`, `GET/POST /api/me/courses` y `GET/POST /api/admin/moderation`. Las proyecciones públicas son explícitas y nunca incluyen `created_by_*` ni `reviewed_by_*`. Leer Cátedra vuelve a ser **público** (solo lo aprobado y sin autor), así que los invitados también la ven.
- **Nombre del profe:** solo letras, puntos, apóstrofos y guiones, máximo 6 palabras y nada que parezca dominio. El índice único ignora mayúsculas y espacios repetidos. Aprobar un formato aprueba también a un profe nuevo.
- **Reportes:** se aceptan para `eval_format`, `professor`, `exercise` y `tutor_profile`, solo sobre objetivos que existen (y, en formatos y profes, que están publicados). Cada persona puede tener a lo más 20 reportes abiertos. **Solo un formato se oculta solo**, con 3 reportes de cuentas distintas **con correo verificado**: así unas cuantas cuentas desechables no bastan. Un profe reportado nunca se oculta solo (arrastraría todos sus formatos): queda en la cola. Cuando un admin decide sobre un formato o un profe, se cierran sus reportes abiertos. La cola muestra hasta 200 por sección; la paginación queda para el panel de la Fase 5.
- **Anti-spam:** máximo 10 capturas en revisión por persona.
- **Fechas de parciales:** cada posición es el número de parcial (`null` si no se conoce) y deben ir en orden; no se reordenan, así que una fecha capturada en el parcial 3 sigue siendo del parcial 3.
- **Code review:** se corrigió que un profe con acento inicial ya registrado daba 500 (la comparación de nombres ahora es en SQL de los dos lados) y que dos altas simultáneas del mismo profe chocaban. También: reportes con el UUID en mayúsculas contaban aparte (ahora se normalizan), aprobar un formato de un profe rechazado respondía "ok" sin publicarlo (ahora 409, y rechazar al profe rechaza sus capturas), "Descartar reportes" no volvía a publicar lo ocultado (ahora sí; solo se puede reportar lo aprobado), las ponderaciones exigían múltiplos de 5, un `professor_id` mal formado daba 500 y "Mi parcial" fallaba en silencio.
- **Simulacro con el formato del profe:** el formato no tiene un campo de duración, así que el simulacro solo aplica si el profe deja calculadora y formulario (los oculta si no) y muestra sus condiciones. El tipo de reactivo sigue siendo numérico abierto.
- **Semestre:** `currentTerm()` en `src/lib/launch.ts` (compartido con el servidor): enero a junio es `AAAA-1`, julio a diciembre es `AAAA-2`. `LAUNCH_SUBJECT_IDS` también se mudó ahí para que el servidor valide la materia.

**Pruebas a mano antes de desplegar:** ver "Fase 2: verificación manual" al final.

**Decisiones tuyas antes de empezar:**
1. **Nombre del profe:** ¿completo o con iniciales? Afecta el riesgo de daño moral y de datos personales. **(def.)** Nombre completo, sin calificar a la persona; que lo confirme el abogado de la Fase 1.
2. **Qué hacer con los `ProfInsight` existentes.** **(def.)** Exportarlos a un CSV privado, no migrarlos y borrar la tabla.
3. **Quién modera** y en cuánto tiempo (ej. 48 h). Hasta la Fase 5 la cola es una página mínima para `role = 'admin'`.
4. Lista de campos. **(def.)** La de la tabla de abajo; cualquier otro campo debe ser un hecho verificable, no una opinión.
5. Calendario del semestre (fechas de parciales por defecto). **(def.)** El alumno las captura por profe.

| Archivo | Cambio |
|---|---|
| `server/migrations/005_formato_evaluacion.sql` | Tablas de abajo. |
| `server/store.ts`, `server/validation.ts` | Entidades `Professor` y `EvalFormat` con zod `.strict()`: solo enums, números, booleanos y fechas. **Ningún campo de texto libre**, salvo el nombre del profe (≤ 80 caracteres, sin URL). Lectura pública solo de `status = 'approved'`, sin `created_by_*`. |
| `server/app.ts` | `POST /api/reports` (cualquier usuario con sesión) y `GET/POST /api/admin/moderation` (solo `role = 'admin'`, middleware `requireAdmin`). |
| `src/pages/Catedra.jsx` | Reescrita: filtro materia → profe; ficha con ponderaciones (barra), tipo de examen, formulario sí/no, calculadora sí/no, fechas de parciales y "última actualización". Botón "Reportar" con motivos cerrados. Formulario de captura con los mismos campos cerrados. Desaparece la pestaña "Plantillas · exámenes pasados". |
| `src/pages/admin/Moderacion.jsx` (nuevo) | Lista de pendientes y reportados, con aprobar, rechazar y retirar. |
| `src/pages/Dashboard.jsx` | "Mi parcial": el alumno elige materia y profe y ve su formato y la cuenta regresiva al siguiente parcial (`user_courses`). |
| `src/pages/Exam.jsx` | Simulacro con el tipo de reactivos y el tiempo del formato del profe, si existe. |
| `server/store.ts` (TABLES) | Quitar `ProfInsight`. |

**Esquema (`005_formato_evaluacion.sql`):**
```sql
CREATE TABLE professors (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name    text NOT NULL CHECK (char_length(full_name) BETWEEN 3 AND 80),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date timestamptz NOT NULL DEFAULT now(),
  UNIQUE (full_name)
);

CREATE TABLE eval_formats (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professor_id        uuid NOT NULL REFERENCES professors(id) ON DELETE CASCADE,
  subject_id          text NOT NULL,
  term                text NOT NULL CHECK (term ~ '^\d{4}-(1|2)$'),        -- 2027-1
  weight_exam         smallint NOT NULL CHECK (weight_exam BETWEEN 0 AND 100),
  weight_homework     smallint NOT NULL CHECK (weight_homework BETWEEN 0 AND 100),
  weight_project      smallint NOT NULL CHECK (weight_project BETWEEN 0 AND 100),
  weight_other        smallint NOT NULL CHECK (weight_other BETWEEN 0 AND 100),
  num_parciales       smallint NOT NULL CHECK (num_parciales BETWEEN 1 AND 6),
  exam_type           text NOT NULL CHECK (exam_type IN ('abierto', 'opcion_multiple', 'mixto', 'oral', 'practico')),
  allows_formula_sheet text NOT NULL CHECK (allows_formula_sheet IN ('no', 'propio', 'del_profe')),
  allows_calculator   text NOT NULL CHECK (allows_calculator IN ('no', 'basica', 'cientifica', 'graficadora')),
  has_extraordinario  boolean,
  parcial_dates       date[] NOT NULL DEFAULT '{}',
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  created_by_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date        timestamptz NOT NULL DEFAULT now(),
  CHECK (weight_exam + weight_homework + weight_project + weight_other = 100)
);
CREATE INDEX eval_formats_lookup_idx ON eval_formats (subject_id, professor_id, term) WHERE status = 'approved';

CREATE TABLE content_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type   text NOT NULL CHECK (target_type IN ('eval_format', 'professor', 'exercise', 'tutor_profile')),
  target_id     text NOT NULL,
  reason        text NOT NULL CHECK (reason IN ('dato_falso', 'desactualizado', 'opinion_personal', 'datos_personales', 'error_contenido', 'otro')),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_date  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (target_type, target_id, created_by_id)
);

CREATE TABLE user_courses (                                              -- "mi parcial"
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id   text NOT NULL,
  professor_id uuid REFERENCES professors(id) ON DELETE SET NULL,
  term         text NOT NULL,
  PRIMARY KEY (user_id, subject_id, term)
);

-- DROP TABLE prof_insights;  → en una migración posterior, después de exportarla (decisión 2)
```

`target_type = 'exercise'` deja listo el botón "reportar error" en ejercicios que pide la auditoría de producto.

### Criterios de aceptación (Fase 2)

1. `POST` de un `EvalFormat` con cualquier campo extra (por ejemplo `comment`) responde 400; con ponderaciones que no suman 100, también.
2. Un formato recién capturado no aparece en `GET` público hasta que un admin lo aprueba.
3. Ninguna respuesta pública de `EvalFormat` ni de `Professor` trae `created_by_*` ni `reviewed_by_*`.
4. Tres reportes abiertos de un mismo formato lo ocultan automáticamente (`status` vuelve a `pending`) hasta revisión.
5. Un usuario sin `role = 'admin'` recibe 403 en `/api/admin/*`.
6. `/catedra` no tiene ningún `<textarea>`.
7. "Mi parcial" muestra la cuenta regresiva al siguiente parcial del profe elegido.

### Pruebas (Fase 2)

- `server/tests/evalFormat.test.ts` (nuevo): `.strict()` rechaza campos extra; `CHECK` de suma 100; flujo pendiente → aprobado → visible; ocultamiento con 3 reportes; un reporte por usuario y objetivo; 403 de moderación sin admin; la proyección pública no trae autor.
- `server/tests/infra.test.ts`: 005 se aplica sobre una DB con `prof_insights` con datos.

### Riesgos (Fase 2)

- **Arranque en frío:** sin formatos capturados, Cátedra se ve vacía. Antes de desplegar, sembrar los profes de las 3 materias a mano (tú o asesores), con la meta de cobertura de la auditoría de producto.
- Un nombre de profe mal escrito crea duplicados. La moderación fusiona; `UNIQUE (full_name)` evita el duplicado exacto.
- Aun con campos cerrados, publicar que un profe "no permite calculadora" es un dato sobre su trabajo. Lo cubre la revisión legal de la Fase 1 y el procedimiento de retiro.

**Tamaño:** M (≈ 6-8 días).

---

## Fase 3 · Loop principal "Me atoré" ✅ HECHA (2026-11-29)

**Objetivo:** foto del ejercicio → Profe Bot ubica el paso donde falló y da una pista socrática (nunca la solución) → botón "hablar con un asesor que llevó esta materia con este profe".

**Decisiones tomadas (valores por defecto):** Claude Sonnet 5.5 para la foto con el SDK oficial (`STUCK_MODEL`, configurable); las fotos no se guardan; 3 fotos al día gratis (20 en Premium); la solicitud a un asesor va sin pago, por correo. `npm run check` en verde (100 pruebas del servidor + 7 de `test:launch`).

**Lo que cambió respecto a lo planeado:**
- **Seguimientos con el Profe Bot de texto actual** (endpoint compatible con OpenAI), no con Haiku 5.5. Así no se cambia de proveedor lo que ya funciona. En una conversación con foto, el contexto es la transcripción que guardó el servidor; lo que mande el cliente se ignora. Pasar el texto a Claude es cambiar `askProvider` en `server/ai.ts`.
- **Nada medido con fotos reales todavía (decisión 2).** El criterio 1 (≥ 70 % de paso correcto, 0 % de fugas, ≤ $0.50 MXN) se mide con `npm run eval:stuck -- <carpeta> --confirmo-gasto` cuando juntes las fotos anotadas. Las pruebas automáticas usan un Claude falso.
- **Fuga del resultado:** el modelo devuelve `resultado_final` en salida estructurada (`output_config.format`). Si la pista lo contiene (números con 0.5 % de tolerancia, o el texto si no es numérico), se pide otra pista **sin reenviar la foto**, y si vuelve a fugarse se sustituye por una genérica sobre el paso. Se usa `fallbacks: "default"` por si el modelo declina.
- **Costo real:** cada foto reserva del presupuesto diario su **peor caso** (≈ $3.40 MXN: dos llamadas con `max_tokens` 4000 a la tarifa de Opus, por si responde el modelo de respaldo) y luego se ajusta al costo real calculado con `usage` (precios fijos en `server/ai.ts`, marcados con `ponytail:`). Así varias fotos simultáneas no rebasan el tope. Una foto que el modelo procesó y se cobró (rechazo, respuesta inservible) cuenta para la cuota del alumno; solo se devuelve si no costó nada (red caída).
- **Asesores verificados:** un asesor sin correo verificado no aparece en la búsqueda por materia ni recibe solicitudes, para que nadie dé de alta el correo de otra persona y la plataforma le mande correos.
- **Esquema:** no se agregó `bookings.scheduled_at` (basta `date`); sí `users.ai_photos_date`, que faltaba en el plan.
- **Reservas:** con `BOOKING_PAYMENTS_ENABLED` apagado, toda reserva nace `requested`, también desde Asesores, no solo desde el loop. El asesor recibe un correo con el del alumno (el diálogo lo avisa antes de enviar), ve "Solicitudes que recibí" y puede rechazarlas. El alumno puede cancelar su solicitud. `GET /api/config` le dice al frontend si el cobro está prendido.
- **Etiquetas de asesor:** "Quiero ser asesor" ofrece las 3 materias de lanzamiento (mismos ids que reservas y fotos) en lugar de las 7 etiquetas sueltas. Los perfiles viejos conservan sus etiquetas.
- **Anti-abuso de solicitudes:** pedir asesoría exige correo verificado, una sola solicitud abierta por asesor y máximo 5 intentos al día por alumno (crear y borrar no reinicia el tope). El alumno ve si el correo al asesor sí salió (`notified`).
- **Code review:** se corrigió que el tope de gasto no contaba las fotos que Claude rechazaba o devolvía mal (se cobran igual) y que los asesores que eligieron la materia al postularse no aparecían (ahora salen después de quienes la registraron como llevada). También: el filtro de fugas no detectaba "4 s" ni fracciones, los parámetros de la URL de Asesores se arrastraban al cambiar de materia, las solicitudes rechazadas no se podían quitar, el encabezado de Asesores prometía Stripe con el cobro apagado, se veían ids ("quimica-general") en vez de nombres, y el panel del asesor fallaba en silencio.
- **Aviso de privacidad y términos (borrador):** agregan a Anthropic como receptor de la foto, que la foto no se guarda y que la solicitud comparte el correo con el asesor.

**Pruebas a mano antes de desplegar:** ver "Fase 3: verificación manual" al final.

**Requisitos de entrada:** A-3 y A-4 de la Fase 0 desplegados (cuota en la DB, rol `system`, historial en el servidor). Sin eso no se habilita la subida de fotos.

**Decisiones tuyas antes de empezar:**
1. **Proveedor y modelo de IA** (ver "Unit economics"). Hoy el código llama a un endpoint compatible con OpenAI (`gpt-4o-mini`). **(def.)** Claude Sonnet 5.5 (`claude-sonnet-5-5`) para el primer turno con foto (transcribir y ubicar el paso), Claude Haiku 5.5 (`claude-haiku-5-5`) para los seguimientos de texto, con el SDK oficial `@anthropic-ai/sdk`. Si la evaluación de la decisión 2 sale bien con Haiku 5.5 para la foto, se usa Haiku 5.5 en todo (unas 20 veces más barato).
2. **Conjunto de evaluación:** 40-60 fotos reales de ejercicios de las 3 materias, con el paso fallido anotado por un asesor. Sin este conjunto no se puede elegir el modelo con datos ni detectar regresiones. Lo tienes que juntar tú.
3. **¿Se guardan las fotos?** **(def.)** No. Se procesan en memoria y se descartan; solo se guarda la transcripción en texto. Menos riesgo de datos personales (las fotos traen nombre y matrícula en la hoja) y sin costo de almacenamiento.
4. **Cuotas de foto por plan**, hasta que existan los planes de la Fase 4. **(def.)** Gratis: 3 fotos/día; seguimientos de texto con la cuota de la Fase 0.
5. **Escalar a asesor sin cobro** (el cobro llega en la Fase 4): ¿el botón crea una solicitud que el asesor recibe por correo y se arregla fuera de la plataforma, o se muestra "próximamente"? **(def.)** Solicitud sin pago, con el aviso de que el pago en la plataforma llega pronto. El riesgo es que el arreglo se quede en WhatsApp.

| Archivo | Cambio |
|---|---|
| `server/app.ts` | `POST /api/functions/stuck` con `express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' })`, fuera del `express.json` de 64 KB. Valida los *magic bytes*, exige sesión, correo verificado y cuota (`consumeAiCall(kind='photo')`). |
| `server/ai.ts` (nuevo) | Toda la llamada al proveedor sale de `app.ts`. Primer turno: imagen + `subject_id` + profe → salida estructurada `{ pasos_transcritos[], paso_fallido, pista, resultado_final }`. **`resultado_final` nunca se devuelve al cliente**: el servidor rechaza y regenera (una vez) la pista si la contiene, y si vuelve a fallar responde una pista genérica. Seguimientos: solo texto, con la transcripción como contexto (sin volver a mandar la imagen). |
| `server/store.ts` | Guardar la transcripción en `ai_conversations.context` y el costo real en `ai_usage_daily` a partir de `usage` de la respuesta. |
| `src/pages/Tutor.jsx`, `src/components/tutor/ProfeBot.jsx` | Botón "Me atoré" → cámara (`<input type="file" accept="image/*" capture="environment">`). Redimensionar en el cliente con `<canvas>` a 1568 px de lado mayor, JPEG 0.8. Mostrar la pista, 👍/👎 y "Hablar con un asesor". |
| `src/pages/Subject.jsx`, `src/components/subject/ModuleLesson.jsx` | Acceso a "Me atoré" desde cada materia (precarga materia y profe de "mi parcial"). |
| `server/store.ts`, `server/app.ts` | `tutor_courses`: el asesor declara materia + profe + semestre en que la llevó. `GET /api/tutors?subject_id&professor_id` ordena primero a quien la llevó con ese profe. |
| `server/app.ts`, `server/mailer.ts` | `GET /api/tutor/bookings` (C-1, paso 3; el índice en `bookings(tutor_id)` ya existe desde 002); correo al asesor al recibir una solicitud (C-1, paso 4). |
| `src/pages/Asesores.jsx`, `src/components/asesores/ApplyTutorDialog.jsx` | Captura de materias y profes del asesor; vista "Mis solicitudes" para el asesor. |
| `src/lib/askProfeBot.js` | Los invitados ven "Crea tu cuenta para subir tu foto" en lugar del bot por palabras clave cuando suben foto. |
| `scripts/eval-stuck.ts` (nuevo) | Corre el conjunto de evaluación contra `server/ai.ts` y reporta: % de paso fallido correcto, % de pistas que filtran el resultado y costo medio por pista. |

**Esquema (`006_me_atore.sql`):**
```sql
ALTER TABLE ai_conversations ADD COLUMN subject_id   text;
ALTER TABLE ai_conversations ADD COLUMN professor_id uuid REFERENCES professors(id) ON DELETE SET NULL;
ALTER TABLE ai_conversations ADD COLUMN kind         text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'photo'));
ALTER TABLE ai_conversations ADD COLUMN helpful      boolean;                -- 👍/👎
ALTER TABLE ai_conversations ADD COLUMN escalated_at timestamptz;
ALTER TABLE users ADD COLUMN ai_photos_today integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN ai_photos_date  date;

CREATE TABLE tutor_courses (
  tutor_id     uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
  subject_id   text NOT NULL,
  professor_id uuid REFERENCES professors(id) ON DELETE SET NULL,
  term_taken   text,
  grade        smallint CHECK (grade BETWEEN 70 AND 100),
  verified     boolean NOT NULL DEFAULT false,                         -- kárdex revisado (Fase 5)
  PRIMARY KEY (tutor_id, subject_id)
);
CREATE INDEX tutor_courses_match_idx ON tutor_courses (subject_id, professor_id);

ALTER TABLE bookings ADD COLUMN conversation_id uuid REFERENCES ai_conversations(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN scheduled_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('requested', 'pending', 'awaiting_payment', 'confirmed', 'declined'));
-- bookings(tutor_id) ya tiene índice desde 002.
```

### Criterios de aceptación (Fase 3)

1. En el conjunto de evaluación: paso fallido correcto en ≥ 70 % de las fotos, y **0 %** de pistas que contengan `resultado_final`. Costo medio por pista con foto ≤ $0.50 MXN.
2. La respuesta de `/stuck` nunca trae `resultado_final` ni `pasos_transcritos` (se revisa el JSON).
3. Del momento en que se toma la foto a la pista: p50 ≤ 8 s y p95 ≤ 15 s en 4G.
4. La 4.ª foto del día en plan gratis responde 429 con un mensaje que explica el límite.
5. Un archivo que no es imagen, aunque diga `image/jpeg`, responde 415. Uno de más de 2 MB, 413.
6. En la DB no queda ningún byte de la imagen (se revisan las columnas de `ai_conversations` y `ai_messages`).
7. "Hablar con un asesor" lista primero a quien llevó esa materia con ese profe; la solicitud le llega por correo al asesor y aparece en su "Mis solicitudes".
8. Con `BOOKING_PAYMENTS_ENABLED` apagado no hay forma de pagar desde el loop.

### Pruebas (Fase 3)

- `server/tests/stuck.test.ts` (nuevo, proveedor mockeado): 415 con bytes que no son imagen; 413; 401/403/429; la pista que contiene `resultado_final` se regenera y, si vuelve a fallar, se sustituye; la respuesta no trae campos internos; la imagen no se persiste; el costo se suma en `ai_usage_daily`.
- `server/tests/tutorMatch.test.ts` (nuevo): orden de asesores por materia + profe; el asesor ve sus solicitudes y el alumno no ve las de otros; correo enviado (mailer mockeado).
- `scripts/eval-stuck.ts` contra el proveedor real, **con tu aprobación porque gasta dinero**, antes de cada cambio de modelo o de prompt.

### Riesgos (Fase 3)

- **Calidad de lectura de letra a mano y fórmulas.** Es el riesgo que define el producto. Por eso el conjunto de evaluación es requisito y no opcional.
- **Fuga de la solución:** el filtro de `resultado_final` cubre la respuesta numérica, no un desarrollo completo paso a paso. El límite de 40 palabras y el formato estructurado lo acotan; los 👎 se revisan cada semana.
- **Datos personales en la foto** (nombre, matrícula, cara). Se mitiga no guardándola y declarándolo en el aviso de privacidad (transferencia al proveedor de IA).
- Fuga de asesorías a WhatsApp mientras no haya pago en la plataforma (decisión 5).

**Tamaño:** L (≈ 12-15 días, más el tiempo de juntar el conjunto de evaluación).

---

## Fase 4 · Monetización ✅ HECHA (2026-11-29, cobro de asesorías apagado en producción)

**Decisiones tomadas (valores por defecto):** Pase $69 y semestral $349 (los fija el precio en Stripe, no el código); gratis 3 fotos/día, trial = Premium, Pase 15/día en su materia, Premium 20/día en las 3; trial sin tarjeta, una vez, desde la primera foto; semestral como pago único con fecha fija (`SEMESTER_END_DATES`); el alumno paga el 15 % encima de la tarifa del asesor; política de reembolso de la decisión 8. **Pendientes y bloqueantes para prender `BOOKING_PAYMENTS_ENABLED` en producción:** decisión 6 (contador) y 7 (Connect Express en México y sus cuotas). Todo Connect está construido y probado en modo test.

**Lo que cambió respecto a lo planeado:**
- **`planFor(user, purchases, subjectId, now)`** es pura (recibe las compras vigentes en vez de leerlas): así `entitlements.test.ts` es una tabla sin base. `consumeAiCall` carga las compras, arranca el trial en la primera foto de una cuenta verificada sin plan, y elige la cuota con la materia de la foto. ponytail: un solo contador de fotos al día; el límite depende del plan de la materia de cada foto.
- **No existían `PremiumPanel.jsx` ni `PaywallModal.jsx`** (los quitó la Fase 1). En su lugar: `PlansPanel.jsx` (precios de `GET /api/pricing`, estado del trial y de las compras), la página `/planes` y el paywall dentro de "Me atoré" al llegar a la cuota (`code: 'ai_photo_quota'`).
- **SPEI:** en esta versión de la API de Stripe el campo es `allowed_payment_method_types: ['card', 'customer_balance']` (filtra los métodos activos del Dashboard), no `payment_method_types`. Hay que activar *Bank transfers* en el Dashboard.
- **Precio único:** `/api/pricing` lee el `unit_amount` de `STRIPE_PRICE_PASS`/`STRIPE_PRICE_SEMESTER` (caché de 5 min). Al acreditar se compara contra el `amount_total` de la sesión, no contra el precio en caché. Cambiar el precio = crear uno nuevo en Stripe y cambiar la variable (sin tocar código).
- **Idempotencia del webhook (B-3):** `claimStripeEvent` reclama el evento con `INSERT … ON CONFLICT DO NOTHING RETURNING`; si el proceso falla, se borra el reclamo para que el reintento de Stripe lo repita.
- **Esquema:** además de lo planeado, `bookings.scheduled_at` (hora de la sesión: la política de 12 h la necesita; el diálogo pide la hora cuando hay cobro), `bookings.refund_cents`, `bookings.stripe_payment_intent_id` (para ligar reembolsos y disputas) y un índice único parcial que deja a lo más una compra en pago por producto. **No** se agregó `tutor_profiles.active`: un perfil con historial de cobros no se borra (409, "escríbenos"); el borrado lógico queda para cuando haga falta.
- **Cancelación tardía:** se reembolsa el 50 % y el asesor recibe la mitad de su tarifa (la decisión 8 no decía a dónde iba el otro 50 %). Si cancela el asesor, reembolso completo.
- **Pago al asesor:** al marcar "impartida" (solo después de `scheduled_at`) el pago sale cuando el alumno confirma o 24 h después, con un intervalo de 15 min en `server/index.ts`. Cada transferencia lleva `source_transaction` y llave de idempotencia, y el estado se reclama con un `UPDATE` condicional antes de llamar a Stripe.
- **"El asesor no se presentó"** no tiene botón: el alumno escribe dentro de 24 h y se reembolsa desde el Dashboard (`charge.refunded` marca la reserva `refunded` y ya no se paga). El panel de la Fase 5 lo debe mostrar.
- **Reembolso de Pase/Premium (48 h y ≤ 3 fotos):** manual desde el Dashboard; el webhook revoca el acceso. Un reembolso **parcial** no revoca.
- **Premium por suscripción eliminado:** se borraron `subscription_status`, `stripe_subscription_id`, `applySubscriptionState` y sus pruebas.
- También se quitó un `<CheckoutSuccess />` duplicado en Asesores (verificaba el pago y mostraba el aviso dos veces).

**Objetivo:** Trial de 14 días, Pase de Parcial, Premium semestral, SPEI verificado, asesorías con Stripe Connect y comisión, y política de cancelación y reembolso.

**Requisitos de entrada:** A-2 (checkout ligado y reembolso automático) y A-3 (cuota en la DB). No se cobra un Pase de Parcial sin ellos.

**Decisiones tuyas antes de empezar:**
1. **Precios** (ver "Unit economics"). **(def.)** Pase de Parcial $69 MXN; Premium semestral $349 MXN.
2. **Qué incluye cada plan** (cuotas). **(def.)** Gratis 3 fotos/día · Trial = Premium · Pase 15 fotos/día en su materia · Premium 20 fotos/día en las 3 materias.
3. **Trial:** ¿con o sin tarjeta? **(def.)** Sin tarjeta, una vez por cuenta verificada, se activa con la primera foto. Así no se toca Stripe.
4. **Premium semestral: ¿suscripción que se renueva o pago único hasta el fin del semestre?** **(def.)** Pago único con fecha de fin fija (calendario del ITS). No hay renovaciones no deseadas, desaparece el riesgo de suscripción duplicada (M-1) y el reembolso es simple. Las fechas de fin de semestre las fijas tú.
5. **Comisión de asesorías:** ¿la absorbe el asesor (recibe el 85 %) o la paga el alumno como cargo por servicio encima de la tarifa? **(def.)** La paga el alumno; ver "Pago al asesor".
6. **Contador:** retenciones de ISR/IVA a plataformas digitales que intermedian servicios, y si se emiten CFDI. Bloquea Connect en producción.
7. **Confirmar que Stripe Connect (cuentas Express) está disponible para una plataforma en México** con asesores en México, y sus cuotas. Si no lo está, el plan B es pagar a los asesores por SPEI desde tu cuenta con conciliación manual, que exige la decisión 6.
8. **Política de cancelación y reembolso**, revisada por el abogado. **(def.)** Pase y Premium: reembolso completo en las primeras 48 h si se usaron ≤ 3 fotos. Asesoría: reembolso completo si se cancela con ≥ 12 h, o si el asesor no se presenta; 50 % con menos de 12 h.

| Archivo | Cambio |
|---|---|
| `server/entitlements.ts` (nuevo) | Una función `planFor(user, subjectId, now)` → `free` · `trial` · `pass` · `premium`, y `quotaFor(plan)`. `consumeAiCall` la usa. Es el único lugar donde se decide el acceso. |
| `server/app.ts` (`createCheckoutSession`) | `kind: 'pass'` (pago único, `subject_id` en `metadata`) y `kind: 'semester'` (pago único con `ends_at`). Reusa el patrón de A-2: sesión ligada, `expires_at`, reembolso ante discrepancias. Crear o reusar el Customer **antes** del checkout (M-1). Se quita el código de suscripción mensual/anual. |
| `server/app.ts` (SPEI, M-9) | `payment_method_types: ['card', 'customer_balance']` con `mx_bank_transfer`. El acceso se otorga **solo** con `checkout.session.completed` con `payment_status = 'paid'` o con `checkout.session.async_payment_succeeded`; `async_payment_failed` libera la reserva. Eso es "SPEI verificado". |
| `server/stripeService.ts` (M-2) | `charge.refunded` y `charge.dispute.created` revocan el Pase o Premium y marcan la reserva `refunded`/`disputed`. `account.updated` actualiza el estado de Connect del asesor. Idempotencia atómica (`INSERT … ON CONFLICT DO NOTHING RETURNING`, B-3). |
| `server/connect.ts` (nuevo) | Onboarding Express (`accounts.create` + `accountLinks.create`), guardar `stripe_account_id`. Checkout de asesoría con *separate charges and transfers*: se cobra al reservar y se transfiere al asesor (`transfers.create`) cuando la sesión se marca como completada o 24 h después de `scheduled_at` sin disputa. |
| `server/app.ts` (reservas) | Cancelar y reembolsar según la política; marcar completada (asesor) y confirmar (alumno). Prender `BOOKING_PAYMENTS_ENABLED` solo cuando todo lo anterior pase en modo test. |
| `src/lib/monetization.js`, `src/components/monetization/PremiumPanel.jsx`, `PaywallModal.jsx`, `BookingDialog.jsx`, `CheckoutSuccess.jsx` | Nuevos planes. El precio se lee de `GET /api/pricing` (B-13) en lugar de estar escrito a mano. El paywall aparece en el loop: al agotar las fotos del día, "Pase de Parcial de <materia> por $69". |
| `src/pages/Reembolsos.jsx` (nuevo) | Política de cancelación y reembolso; enlazada desde el checkout y los términos. |
| `src/pages/Asesores.jsx` | Onboarding de Connect para el asesor, estado de pagos, "Marcar como impartida". |
| `.env.example`, `README.md` | `STRIPE_PRICE_PASS`, `STRIPE_PRICE_SEMESTER`, `SEMESTER_END_DATES`; los eventos nuevos del webhook. |

**Esquema (`007_monetizacion.sql`):**
```sql
ALTER TABLE users ADD COLUMN trial_started_at timestamptz;
ALTER TABLE users ADD COLUMN trial_ends_at    timestamptz;

CREATE TABLE purchases (                                                 -- Pase de Parcial y Premium semestral
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind              text NOT NULL CHECK (kind IN ('pass', 'semester')),
  subject_id        text,                                                -- obligatorio en 'pass'
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  amount_cents      integer NOT NULL CHECK (amount_cents > 0),
  status            text NOT NULL DEFAULT 'awaiting_payment'
                    CHECK (status IN ('awaiting_payment', 'active', 'refunded', 'disputed', 'expired', 'failed')),
  stripe_session_id text UNIQUE,
  stripe_payment_intent_id text UNIQUE,
  checkout_expires_at timestamptz,
  created_date      timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'pass' OR subject_id IS NOT NULL),
  CHECK (ends_at > starts_at)
);
CREATE INDEX purchases_active_idx ON purchases (user_id, ends_at) WHERE status = 'active';

ALTER TABLE tutor_profiles ADD COLUMN stripe_account_id text UNIQUE;
ALTER TABLE tutor_profiles ADD COLUMN payouts_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE tutor_profiles ADD COLUMN active boolean NOT NULL DEFAULT true;  -- borrado lógico (C-1, paso 5)

ALTER TABLE bookings ADD COLUMN service_fee_cents  integer;              -- comisión cobrada al alumno
ALTER TABLE bookings ADD COLUMN tutor_payout_cents integer;
ALTER TABLE bookings ADD COLUMN stripe_transfer_id text UNIQUE;
ALTER TABLE bookings ADD COLUMN completed_at timestamptz;
ALTER TABLE bookings ADD COLUMN cancelled_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN (
  'requested', 'pending', 'awaiting_payment', 'confirmed', 'declined',
  'completed', 'paid_out', 'cancelled', 'refunded', 'disputed'));

ALTER TABLE users DROP COLUMN stripe_subscription_id;                    -- si se elige pago único (decisión 4)
ALTER TABLE users DROP COLUMN subscription_status;                       -- lo sustituye planFor()
```

### Criterios de aceptación (Fase 4)

1. **Trial:** una cuenta verificada nueva tiene plan `trial` durante 14 días exactos desde la primera foto, una sola vez. Al día 15 vuelve a `free` sin intervención.
2. **Pase:** después de pagar con la tarjeta de prueba, `planFor(user, 'quimica-general')` es `pass` y `planFor(user, 'fisica-dinamica')` es `free`. Al vencer `ends_at`, vuelve a `free`.
3. **Premium semestral:** activo hasta la fecha de fin configurada; no existe ningún cargo recurrente en Stripe.
4. **SPEI:** con una transferencia de prueba (`customer_balance` en modo test), el acceso **no** se otorga al volver del checkout, sino al llegar `async_payment_succeeded`. Una transferencia fallida deja la compra en `failed`.
5. **Reembolso:** un reembolso hecho desde el Dashboard revoca el acceso en menos de 1 min (webhook). Una disputa marca la reserva `disputed`.
6. **Connect:** un asesor sin onboarding completo no se puede reservar con pago. En una asesoría de $150 el alumno paga $172.50; tras `completed`, el asesor recibe una transferencia de $150 (modo test) y la plataforma conserva $22.50 menos la comisión de Stripe.
7. **Cancelación:** cancelar con ≥ 12 h genera el reembolso completo automático; con menos, el 50 %.
8. **Precio único:** cambiar el precio en Stripe cambia lo que muestra la UI sin tocar código.
9. `/reembolsos` existe y el checkout la enlaza.

### Pruebas (Fase 4)

- `server/tests/entitlements.test.ts` (nuevo, sin Stripe): tabla de casos de `planFor` (trial vigente o vencido, pase de otra materia, semestral vigente o vencido, compra reembolsada) y `quotaFor`.
- `server/tests/purchases.test.ts` (nuevo, Stripe mockeado): checkout de pase con sesión ligada; `completed` con pago asíncrono pendiente no activa; `async_payment_succeeded` activa; `charge.refunded` revoca; el monto distinto reembolsa; idempotencia ante el mismo evento dos veces en paralelo.
- `server/tests/connect.test.ts` (nuevo): no se reserva con pago a un asesor sin `payouts_enabled`; cálculo de cargo por servicio y pago al asesor en centavos; transferencia solo tras `completed`; cancelación con reembolso total o parcial.
- Manual en modo test con Stripe CLI (`stripe listen` + `stripe trigger`), con checklist en el PR.

### Riesgos (Fase 4)

- **Disponibilidad y costo de Connect en México** (decisión 7). Si las cuotas por cuenta activa o por transferencia son fijas, se comen la comisión de asesorías baratas; hay que verificarlo antes de construir.
- **Fiscal:** sin la opinión del contador (decisión 6), no se prende el cobro de asesorías en producción.
- Quitar la suscripción mensual/anual afecta a quien ya pague Premium. Revisar en Stripe si hay suscripciones activas y migrarlas a mano antes de desplegar.
- La conciliación de SPEI depende de los webhooks; si el webhook falla, el alumno pagó y no tiene acceso. `verifyStripeSession` sigue como respaldo y el panel de la Fase 5 muestra las compras atoradas.

**Tamaño:** L (≈ 12-15 días).

---

## Fase 5 · Panel de admin y analytics del embudo ✅ HECHA (2026-11-29)

**Decisiones tomadas (valores por defecto):** admin = `users.role = 'admin'` por SQL; tabla de eventos propia (sin SDK ni cookies); "primera duda resuelta" = una pista con 👍. **Pendiente tuya:** la decisión 2 (cómo verificas a un asesor). El panel ya separa "Verificar materia" (revisaste su kárdex de esa materia, `tutor_courses.verified`) de "Verificar asesor" (el distintivo que ve el alumno, `tutor_profiles.verified`); qué documento pides lo decides tú.

**Lo que cambió respecto a lo planeado:**
- **El cliente solo registra `landing_view`.** Registro, foto, pista, 👍, escalado a asesor, checkout iniciado y pago los escribe el servidor en el momento en que pasan (`trackEvent`, que nunca lanza). Así nadie infla el embudo con `curl`, y `track.js` queda en una función. Usa `fetch` con `keepalive` en lugar de `sendBeacon`, porque `sendBeacon` no manda JSON entre orígenes (Vite en desarrollo).
- **`anon_id`** es un id aleatorio en `localStorage`; el registro lo manda y el servidor liga esas visitas a la cuenta.
- **Desactivar asesor:** se agregó `tutor_profiles.active` (el borrado lógico que la Fase 4 dejó pendiente). Uno desactivado no aparece en la búsqueda ni en el directorio y no se puede reservar.
- **Reembolso manual** pide la contraseña del admin en cada uno (el riesgo de la sección), revoca el acceso sin esperar al webhook y queda en `admin_actions`.
- **Reconciliar** una compra atorada usa el mismo `fulfillCheckoutSession` que el webhook: si Stripe dice `paid`, se entrega; si no, se muestra el estado.
- **Encuesta** dentro de "Mi parcial" (no una página aparte): aparece cuando ya pasó una fecha de parcial del formato de tu profe, una vez por materia y semestre.
- La ruta del admin pasó de "Moderar" a "Admin" con pestañas: Moderación, Asesores, Pagos y Embudo (que también muestra las últimas acciones de admin).

**Objetivo:** operar sin SQL a mano (moderación, asesores, pagos) y medir el embudo visita → registro → primera duda resuelta → pago.

**Decisiones tuyas antes de empezar:**
1. **Quiénes son admin** (se fija `users.role = 'admin'` por SQL; no hay UI para promover a nadie).
2. **Cómo se verifica a un asesor** (kárdex, constancia, entrevista) y qué se muestra al alumno como "verificado".
3. **Analytics propio o de terceros.** **(def.)** Tabla de eventos propia en Postgres: sin SDK, sin cookies de terceros, sin cambio en el aviso de privacidad. Si más adelante se necesitan mapas de calor o grabaciones, se evalúa un servicio aparte.
4. **Qué cuenta como "primera duda resuelta".** **(def.)** Una pista con 👍, o un ejercicio correcto después de una pista, dentro de la misma conversación.

| Archivo | Cambio |
|---|---|
| `server/app.ts` (`requireAdmin`, ya existe desde la Fase 2) | `/api/admin/*`: moderación (de la Fase 2, ampliada con reportes de ejercicios), asesores (aprobar, verificar `tutor_courses`, desactivar), pagos (compras atoradas en `awaiting_payment` > 1 h, reservas `disputed`, transferencias pendientes, reembolso manual) y embudo. Cada acción queda en `admin_actions`. |
| `src/pages/admin/*.jsx` | `Moderacion`, `Asesores`, `Pagos` y `Embudo`, detrás de `ProtectedRoute` con rol. |
| `server/app.ts` (`POST /api/events`) | Recibe eventos con nombre de una lista cerrada; sin sesión usa un `anon_id` aleatorio de `localStorage`, que se liga al `user_id` al registrarse. Rate limit propio. |
| `src/lib/track.js` (nuevo, ~15 líneas) | `track(name, props)` con `navigator.sendBeacon`. Llamadas en: landing vista, registro completo, foto subida, pista recibida, 👍, escalado a asesor, checkout iniciado y pago completado (este último lo registra el servidor desde el webhook, no el cliente). |
| `server/migrations/008_admin_analytics.sql` | Tablas y vista de abajo. |
| `src/pages/Encuesta.jsx` o un modal | "¿Pasaste el parcial?" una vez pasada la fecha del parcial de "mi parcial": la métrica estrella de la auditoría de producto. |

**Esquema (`008_admin_analytics.sql`):**
```sql
CREATE TABLE admin_actions (
  id          bigserial PRIMARY KEY,
  admin_id    uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action      text NOT NULL,
  target_type text NOT NULL,
  target_id   text NOT NULL,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE events (
  id         bigserial PRIMARY KEY,
  name       text NOT NULL CHECK (name IN ('landing_view', 'signup', 'photo_uploaded', 'hint_received',
                                           'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey')),
  anon_id    text,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  props      jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_name_time_idx ON events (name, created_at);
CREATE INDEX events_user_idx ON events (user_id) WHERE user_id IS NOT NULL;

CREATE VIEW funnel_weekly AS
SELECT date_trunc('week', created_at) AS week,
       count(DISTINCT coalesce(user_id::text, anon_id)) FILTER (WHERE name = 'landing_view')  AS visitas,
       count(DISTINCT user_id) FILTER (WHERE name = 'signup')                                  AS registros,
       count(DISTINCT user_id) FILTER (WHERE name = 'hint_helpful')                            AS primera_duda_resuelta,
       count(DISTINCT user_id) FILTER (WHERE name = 'paid')                                    AS pagos
FROM events GROUP BY 1;

CREATE TABLE parcial_surveys (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id text NOT NULL,
  term       text NOT NULL,
  passed     boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject_id, term)
);
```

### Criterios de aceptación (Fase 5)

1. Un usuario sin `role = 'admin'` recibe 403 en todo `/api/admin/*` y no ve las rutas `/admin/*`.
2. Toda acción de admin (aprobar, rechazar, verificar, reembolsar) deja una fila en `admin_actions`.
3. Una compra en `awaiting_payment` por más de 1 h aparece en "Pagos" con un botón para consultarla en Stripe y reintentar la entrega.
4. Recorrer el embudo completo con una cuenta nueva (landing → registro → foto → 👍 → pago en modo test) suma 1 en cada columna de `funnel_weekly`, y el `anon_id` de la visita queda ligado al `user_id`.
5. `POST /api/events` con un nombre fuera de la lista responde 400.
6. El evento `paid` lo escribe el webhook, no el cliente: un `POST /api/events {name:'paid'}` responde 400.
7. "Embudo" muestra las 4 etapas por semana y la tasa de conversión entre etapas.

### Pruebas (Fase 5)

- `server/tests/admin.test.ts` (nuevo): 403 sin rol; auditoría en `admin_actions`; verificación de `tutor_courses`; lista de compras atoradas.
- `server/tests/events.test.ts` (nuevo): lista cerrada; `paid` rechazado desde el cliente; liga de `anon_id` a `user_id` al registrarse; la vista `funnel_weekly` cuenta bien un recorrido sembrado.

### Riesgos (Fase 5)

- La tabla `events` crece sin límite. Con el volumen de lanzamiento no importa; si pasa de unos millones de filas, se particiona por mes o se borra lo de más de 12 meses.
- Un panel de pagos con botón de reembolso es un blanco: la cuenta admin debe tener contraseña fuerte, y vale la pena exigir reautenticación para reembolsar.
- Las métricas autodeclaradas (encuesta de "¿pasaste?") tienen sesgo de respuesta; leerlas como tendencia, no como dato exacto.

**Tamaño:** M (≈ 6-8 días).

---

## Fase 6 · Endurecimiento antes del lanzamiento abierto ✅ HECHA (2026-11-29, salvo 6.7)

**Decisiones tomadas (valores por defecto):** sesión de 24 h con renovación automática; Profe Bot de texto con Claude Haiku 5.5; retención de `events` de 13 meses; plazo de 24 h para "no se presentó". **6.7 no se hizo:** `prof_insights` sigue viva hasta que confirmes que ya la exportaste (decisión 3). `npm run check` en verde: 154 pruebas del servidor + 7 de `test:launch`.

**Lo que cambió respecto a lo planeado:**
- **react-router se queda en 6.30.6.** La única corrección es la v7 (cambio mayor) y las dos fallas moderadas no aplican: una es de la hidratación SSR, que no se usa, y la otra es una redirección con `\` en `<Link>`/`useNavigate`, que aquí solo reciben rutas fijas o lo que pasa por `safeReturnTo` (ya rechaza la diagonal invertida). `npm audit --omit=dev` queda con 0 altas y 2 moderadas de react-router.
- **zod 3 → 4 y katex 0.16 → 0.19** (los dos son cambios mayores). zod solo pidió cambiar `errorMap`/`required_error` por `error` y `z.record(z.string(), …)`, y la suite pasó sin tocar mensajes. El SDK de Anthropic también usa la v4.
- **"No se presentó"** se puede reportar aunque el asesor no haya marcado la sesión, desde la hora de inicio y por 24 h. Si ya la marcó como impartida, mientras corran las 24 h antes del pago. El estado `reported` congela el pago porque `claimPayout` exige `completed`. Para resolverlo, el admin usa el reembolso manual (que ahora acepta `reported`) o "Se impartió: pagar al asesor", que lo regresa a `completed` con el plazo vencido y paga en seguida.
- **CSP:** queda en *Report-Only* mientras `CSP_MODE` no valga `enforce`. Las violaciones se guardan en `events` como `csp_violation`, solo con la directiva y la URL bloqueada sin query. También permite `blob:` en imágenes y *workers* (lo usan Three.js y los canvas).
- **Sesión:** la app renueva el token al cargar si le quedan menos de 12 h (`/auth/refresh`). "Cerrar sesión en todos mis dispositivos" está en el panel de ajustes ("Mi estilo").
- **Build:** `npm run build` compila también el servidor a `dist-server/` (`tsconfig.build.json`) y copia las migraciones; `npm start` corre `node dist-server/server/index.js`. `tsx` pasó a devDependencies (sigue en `dev:server` y las pruebas).
- **Profe Bot de texto:** cada pregunta reserva un peor caso de 40 centavos y se liquida con `usage` (≈ 1 centavo con Haiku), igual que las fotos. Lo que Anthropic cobra sin dar respuesta cuenta para el tope, como en las fotos.
- **Métricas:** el evento `paid` de un Pase ahora lleva `subject_id`, que hace falta para la conversión por materia.
- Además se corrigieron tres hallazgos de la revisión de seguridad en el código de las fases 4 y 5 (commits `da76d36` y `053c390`). Ver el resumen de la fase.

**Objetivo:** cerrar lo que las auditorías y las fases 0-5 dejaron abierto, antes de anunciar la plataforma en el grupo de Facebook. Esto incluye los MEDIO y BAJO de `docs/auditoria-codigo.md` que siguen vivos, los atajos marcados `ponytail:` que ya tienen techo cercano, el hueco de dinero de "el asesor no se presentó" y las métricas de la auditoría de producto que el embudo todavía no mide. No agrega producto nuevo.

**Requisitos de entrada:** Fase 5 (panel de Pagos y tabla `events`). Ninguna pieza de esta fase depende de las decisiones 6 y 7 de la Fase 4.

**Estado de partida (commit `da76d36`), verificado en el código:**
- **M-4 abierto:** `helmet({ contentSecurityPolicy: false })` en `server/app.ts`, y el token sigue en `localStorage`.
- **M-10 abierto:** `npm audit --omit=dev` reporta zod (alta), react-router y katex (moderadas).
- **B-7 abierto:** no hay "cerrar sesión en todos lados" y el JWT dura 7 días.
- **B-8 abierto:** `photo_url` acepta `http://` y cualquier dominio.
- **B-10 y B-11 abiertos:** el cierre no hace `db.close()` y no hay log por petición.
- **B-12 abierto:** siguen `EngineFallback2D.jsx`, `GearFallback2D.jsx`, `use-mobile.jsx`, `use-size.jsx`, las reglas de `recharts` en `vite.config.js` y `nitro` en devDependencies.
- **B-14 abierto:** producción arranca con `tsx`.
- **B-2 y B-4 ya no aplican:** la suscripción se eliminó en la Fase 4.
- **Hueco de dinero:** el pago al asesor sale solo 24 h después de "impartida", aunque el alumno haya escrito para decir que no llegó. `/reembolsos` le promete un reembolso en ese caso, pero nada congela la transferencia.
- **Deuda de fases:**
  - Profe Bot de texto sigue en un proveedor compatible con OpenAI con costo fijo estimado (`AI_CALL_COST_CENTS`, `ponytail:` en `server/pricing.ts`).
  - La tabla `prof_insights` sigue viva (Fase 2, paso 1 de su verificación manual).
  - La mitad de una cancelación tardía cuya transferencia falló se paga a mano (`ponytail:` en `server/connect.ts`).
  - `events` crece sin límite (riesgo de la Fase 5).

**Decisiones tuyas antes de empezar:**
1. **Vida de la sesión.** **(def.)** El JWT dura 24 h y se renueva solo mientras la persona usa la app; "Cerrar sesión en todos mis dispositivos" en el perfil.
2. **Profe Bot de texto a Claude.** **(def.)** Sí, con Claude Haiku 5.5 (`claude-haiku-5-5`). Queda un solo proveedor de IA, el costo se calcula con `usage` como en las fotos y desaparecen `AI_API_URL`, `AI_API_KEY` y `AI_MODEL`.
3. **¿Ya exportaste `prof_insights`?** Sin tu confirmación la migración que la borra no se escribe. **(def.)** Se deja para el final de la fase y se pregunta otra vez.
4. **Retención de `events`.** **(def.)** Se borra lo de más de 13 meses (así siempre cabe un año completo de comparación).
5. **Plazo para reportar "no se presentó".** **(def.)** 24 h desde la hora de la sesión, el mismo que ya promete `/reembolsos`.

### 6.1 · "El asesor no se presentó" congela el pago

| Archivo | Cambio |
|---|---|
| `server/migrations/009_endurecimiento.sql` | `bookings.no_show_reported_at timestamptz`. Estado nuevo `'reported'` en `bookings_status_check`. |
| `server/store.ts` | `reportNoShow(studentId, bookingId)`: `UPDATE … SET status = 'reported'` solo si es del alumno, está `confirmed` o `completed`, ya pasó `scheduled_at` y faltan < 24 h para el pago. Como `claimPayout` exige `completed`, el pago queda congelado sin otra condición. |
| `server/app.ts` | `POST /api/bookings/:id/no-show` (alumno). En "Pagos" la reserva aparece en "Por resolver" con dos acciones auditadas: **reembolsar** (el camino de `claimAdminRefund`, que ya admite `'reported'`) o **liberar al asesor** (vuelve a `completed` y paga). |
| `src/pages/Asesores.jsx`, `src/pages/admin/Pagos.jsx` | Botón "No se presentó" en "Mis asesorías" mientras aplique; sección "Por resolver" en Pagos. |
| `server/connect.ts` | "Reintentar transferencia" para la mitad de una cancelación tardía: la misma llave `transfer:<id>` y el mismo `savePayoutTransfer`. Se quita el `ponytail:`. |

### 6.2 · Sesiones y navegador (M-4, B-7, B-8)

| Archivo | Cambio |
|---|---|
| `server/app.ts` (helmet) | CSP a medida: `default-src 'self'`; `script-src 'self'`; `style-src 'self' 'unsafe-inline'` (estilos en línea de Radix y framer-motion); `img-src 'self' data: https:`; `connect-src 'self'` (más `APP_URL` si el API vive aparte); `font-src 'self' data:`; `frame-ancestors 'none'`; `form-action 'self' https://checkout.stripe.com`. Primero una semana en `Content-Security-Policy-Report-Only` con `report-uri /api/csp-report`, que solo cuenta en `events` (nombre nuevo `csp_violation`). |
| `server/auth.ts`, `server/app.ts` | JWT de 24 h. `POST /api/auth/refresh` emite uno nuevo si el actual sigue vigente y `token_version` coincide. `POST /api/auth/logout-all` incrementa `token_version`. |
| `src/api/apiClient.js`, `src/lib/AuthContext.jsx` | Renovar el token al cargar la app si le quedan < 12 h. Botón "Cerrar sesión en todos mis dispositivos". |
| `server/validation.ts` | `photo_url` solo `https:`. Las URL `http://` que ya existan se ocultan al leer (no se reescriben). |

### 6.3 · Dependencias y código muerto (M-10, B-12)

| Archivo | Cambio |
|---|---|
| `package.json` | `zod` a la versión corregida (revisar el cambio de `errorMap`, que usa `validation.ts`). `react-router-dom` y `katex` a sus parches. Quitar `nitro`. `npm audit --omit=dev` en 0 altas. |
| `src/components/sims/EngineFallback2D.jsx`, `GearFallback2D.jsx`, `src/hooks/use-mobile.jsx`, `use-size.jsx`, `vite.config.js` | Borrar los archivos que nadie importa y las reglas de `manualChunks` de paquetes no instalados. |

### 6.4 · Operación (B-10, B-11, B-14, retención)

| Archivo | Cambio |
|---|---|
| `server/app.ts` | Middleware de log de una línea: método, ruta (sin query), status, ms y `x-request-id` (se respeta el que mande Railway o se genera). El id va también en la respuesta de error 500 para poder buscarlo. |
| `server/index.ts` | Cierre ordenado: `server.close()` → `await db.close()` → salir. El intervalo de pagos se detiene antes. |
| `package.json`, `tsconfig.server.json` | `build:server` con `tsc` a `dist-server/` (o `esbuild`). `start` corre `node dist-server/index.js`. `tsx` pasa a devDependencies. Las migraciones `.sql` se copian junto al build. |
| `server/index.ts` (intervalo) | Una vez al día: `DELETE FROM events WHERE created_at < now() - interval '13 months'`. |

### 6.5 · Profe Bot de texto con Claude (decisión 2)

| Archivo | Cambio |
|---|---|
| `server/ai.ts` | `askProvider` usa el cliente de Anthropic que ya existe (`getAnthropic`), modelo `TEXT_MODEL` (def. `claude-haiku-5-5`). Devuelve `{ reply, costCents }` calculado con `usage` y los mismos precios que la foto. |
| `server/app.ts` (`profeBot`), `server/store.ts` | El texto también reserva su peor caso y liquida con `settleAiCost`, como la foto. Se borra `AI_CALL_COST_CENTS` y su `ponytail:`. |
| `server/config.ts`, `.env.example`, `README.md` | Fuera `AI_API_URL`, `AI_API_KEY`, `AI_MODEL`; `TEXT_MODEL` opcional. Sin `ANTHROPIC_API_KEY`, Profe Bot sigue en el modo simulado de siempre. |
| `server/tests/profeBot.test.ts` | Pasa a un Claude falso como `stuck.test.ts`. |

### 6.6 · Métricas que faltan (auditoría de producto)

`GET /api/admin/funnel` suma tres consultas sobre `events` y las tablas que ya existen, sin eventos nuevos:
- **Tiempo hasta la primera pista útil:** mediana entre `signup` y el primer `hint_helpful` de cada usuario, por semana.
- **Trial → pago:** de quienes empezaron el trial en la semana, cuántos tienen un `paid` en los 30 días siguientes.
- **Conversión por materia:** `paid` con `kind = 'pass'` por `subject_id` contra usuarios con `photo_uploaded` de esa materia.

La pestaña Embudo las muestra en una tabla más. Las métricas de oferta (cobertura de Cátedra, tiempo de respuesta de asesores) quedan para cuando haya volumen.

### 6.7 · `prof_insights` (decisión 3)

Solo con tu confirmación de que la exportaste: `010_borrar_prof_insights.sql` con `DROP TABLE prof_insights`, y la prueba de `infra.test.ts` que la conserva pasa a comprobar que ya no existe.

**Esquema (`009_endurecimiento.sql`):**
```sql
ALTER TABLE bookings ADD COLUMN no_show_reported_at timestamptz;
ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN (
  'requested', 'pending', 'awaiting_payment', 'confirmed', 'declined',
  'completed', 'reported', 'paid_out', 'cancelled', 'refunded', 'disputed'));

ALTER TABLE events DROP CONSTRAINT events_name_check;
ALTER TABLE events ADD CONSTRAINT events_name_check CHECK (name IN ('landing_view', 'signup', 'photo_uploaded',
  'hint_received', 'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey', 'csp_violation'));
```

### Criterios de aceptación (Fase 6)

1. Un alumno que marca "No se presentó" dentro del plazo congela el pago: ni el intervalo de 24 h ni su propia confirmación lo liberan. Fuera de plazo responde 409. En Pagos aparece en "Por resolver", y las dos salidas (reembolsar o liberar) quedan en `admin_actions`.
2. La respuesta de cualquier página trae `Content-Security-Policy` (o `-Report-Only` durante la semana de prueba). La app, el checkout de Stripe, KaTeX y los simuladores funcionan sin violaciones en la consola.
3. Un token de hace 25 h responde 401. `logout-all` invalida en el acto todos los tokens previos de esa cuenta. Usar la app a diario no vuelve a pedir login.
4. `photo_url: 'http://…'` responde 400.
5. `npm audit --omit=dev` no tiene vulnerabilidades altas. Los archivos de B-12 ya no existen y el build no cambia de tamaño en más de un 1 %.
6. Cada petición deja una línea de log con `x-request-id`. Un 500 devuelve el mismo id en el cuerpo.
7. `npm start` corre con `node` sobre el build compilado y aplica las migraciones igual que antes.
8. Con `ANTHROPIC_API_KEY` y sin `AI_API_KEY`, Profe Bot de texto responde y el gasto de `ai_usage_daily` es el costo real según `usage`.
9. La pestaña Embudo muestra las tres métricas de 6.6 con datos sembrados en la prueba.
10. `npm run check` en verde.

### Pruebas (Fase 6)

- `server/tests/connect.test.ts`: "no se presentó" congela el pago, aun en paralelo con la confirmación del alumno y con `runDuePayouts`; reportar fuera de plazo da 409; reembolsar o liberar desde admin, cada uno una sola vez.
- `server/tests/security.test.ts`: cabecera CSP; token vencido; `logout-all`; `refresh` con un `token_version` viejo da 401; `photo_url` http.
- `server/tests/infra.test.ts`: `x-request-id` en la respuesta; arranque desde el build compilado (proceso hijo con `node`); limpieza de `events` viejos.
- `server/tests/profeBot.test.ts`: con un Claude falso, el costo liquidado es el de `usage`; sin llave, modo simulado.
- `server/tests/events.test.ts`: las tres métricas de 6.6 sobre un recorrido sembrado.

### Riesgos (Fase 6)

- **CSP:** una política demasiado estricta rompe en silencio algo que no se probó (un simulador, un estilo de Radix). Por eso va primero en modo *Report-Only*, una semana, revisando las violaciones en `events`.
- **zod:** la versión corregida puede cambiar cómo se escriben los `errorMap`. Si el cambio es grande, se fija la versión parcheada más cercana y se anota.
- **Sesión de 24 h:** quien abre la app una vez por semana tendrá que entrar otra vez. Si molesta, se sube a 72 h sin cambiar nada más.
- **Pasar el texto a Haiku** cambia las respuestas que ya se conocen. Antes de desplegar, corre 20 preguntas reales de las 3 materias y compáralas.

**Tamaño:** M (≈ 6-8 días).

---

## Fase 7 · Confianza académica y métricas de oferta ✅ HECHA (2026-11-29)

**Decisiones tomadas (valores por defecto):** marca "revisado" un admin a nombre de un asesor verificado con esa materia verificada; el alumno ve el nombre del perfil y la fecha; `?ref=` sin incentivos (`fb`, `wa`, `reto`); "respondió" = rechazar, cancelar o marcar impartida.

**Lo que cambió respecto a lo planeado:**
- **Ids de contenido:** `src/lib/contentIds.ts` arma los ids desde `subjectsMath.js`, `subjectsScience.js` y `simTheory.js`, que son JS sin dependencias; para que el servidor los lea, `tsconfig.server.json` ahora tiene `allowJs`. `liveProblems.js` depende de alias del frontend, así que sus ids viven en una lista corta (`LIVE_PROBLEM_IDS`) y `test:launch` comprueba que coincide con el archivo. Formato: `<materia>:m<módulo>:e<ejercicio>` (desde 0), `sim:<simulador>` y `live:<problema>`.
- **El hash** es sha-256 de `enunciado | respuesta` del ejercicio, o de la ficha de teoría completa del simulador, con espacios normalizados. Los problemas en vivo se reportan pero no se revisan (son paramétricos).
- **"Confirmar una reserva pagada" no cuenta como respuesta del asesor:** en este flujo la reserva se confirma sola al pagarla. Cuentan rechazar una solicitud, cancelar (cuando cancela el asesor) y marcar impartida.
- **Cobertura de Cátedra** se mide sobre los pares materia × profe que los alumnos declararon en "Mi parcial" este semestre (es lo que de verdad se busca), no sobre todos los profes.
- `GET /api/admin/funnel` usa el semestre en curso. La ficha de engranes (`simTheory.js:43`) dice ahora "rad/s; desde RPM: ω = 2π·RPM/60", y la prueba de unidades también verifica el "cada kN equivale a 2 MPa" de la armadura contra el simulador.
- **Pruebas:** el servidor de `security.test.ts` usa `keepAliveTimeout` de 60 s. Las pruebas que lanzan procesos duran más que los 5 s de Node y la petición siguiente reutilizaba un socket cerrado (`ECONNRESET` intermitente).

**Objetivo:** que un error de contenido se reporte en un clic y se corrija rápido, que cada ejercicio de las 3 materias diga quién lo revisó, y medir lo que la auditoría de producto pide y el embudo todavía no ve: cobertura de Cátedra, oferta de asesores, tiempo de respuesta, retención por semana de parciales y de dónde llegan los registros. Es el riesgo académico de `docs/auditoria-producto.md` ("un solo error así en una captura del grupo de Facebook destruye la credibilidad") y sus "Métricas que faltan" de oferta y distribución.

**Requisitos de entrada:** Fase 5 (moderación, `admin_actions`, `events`) y Fase 6. No depende de las decisiones 6 y 7 de la Fase 4.

**Estado de partida (commit `83ba950`), verificado en el código:**
- **Reportar un ejercicio:** el servidor ya lo acepta (`reportSchema` admite `target_type: 'exercise'` con id `materia:módulo:ejercicio`) y la cola de Moderación agrupa esos reportes, pero **ninguna pantalla tiene el botón**. Tampoco los simuladores.
- **"Revisado por":** no existe. Ningún ejercicio tiene registro de revisión humana.
- **Errores de contenido de la auditoría:** el ×1000 de la armadura, el bloque con fricción y el "coseno directriz" ya están corregidos. Queda `src/data/simTheory.js:43`: la ficha de engranes dice "Velocidad angular (RPM)", pero sus fórmulas $T\omega$ (potencia) y $v_t = \omega r_p$ necesitan rad/s. La tolerancia del 2 % en dinero (`Exam.jsx`) ya no aplica: Ingeniería Económica está oculta.
- **Métricas:** el embudo mide visita → registro → 👍 → pago, el trial y el Pase por materia. No mide cobertura de Cátedra, asesores por materia y profe, tiempo de respuesta de un asesor (no se guarda cuándo responde), retención por semana del calendario de parciales ni registros que llegan desde un enlace compartido.

**Decisiones tuyas antes de empezar:**
1. **Quién puede marcar un ejercicio como revisado.** **(def.)** Lo marca un admin desde el panel, a nombre de un asesor verificado que tenga **esa materia** con kárdex verificado (Fase 5). Así el distintivo nunca dice algo que no comprobaste.
2. **Qué se muestra al alumno.** **(def.)** "Revisado por Ing. X · nov 2026" bajo el ejercicio, solo el nombre del perfil de asesor (nunca su correo). Si el ejercicio cambia en el código, la revisión deja de mostrarse hasta que se vuelva a revisar.
3. **Enlaces compartidos.** **(def.)** Sin incentivos ni premios: solo `?ref=<origen>` (`fb`, `wa`, `reto`) para saber de dónde llegan los registros. El botón "Compartir" del reto diario lo agrega solo.
4. **"Respondió" para un asesor.** **(def.)** Rechazar una solicitud, confirmar una reserva pagada o marcarla impartida cuentan como respuesta. No se mide si se escribieron por correo, porque eso pasa fuera de la plataforma.

### 7.1 · Reportar un error en un clic

| Archivo | Cambio |
|---|---|
| `src/components/feedback/ReportError.jsx` (nuevo) | Botón pequeño "¿Ves un error?" con los motivos que ya existen (`error_contenido`, `otro`). Llama a `api.catedra.report({ target_type: 'exercise', target_id, reason })`. Sin sesión pide iniciarla (el servidor exige cuenta verificada para que cuente). |
| `src/pages/Subject.jsx`, `src/components/problems/LiveProblem.jsx`, simuladores | El botón en cada ejercicio (`<materia>:<módulo>:<ejercicio>`), en cada problema en vivo y en el panel de teoría de cada simulador (`sim:<id>`). |
| `server/store.ts` (`createReport`) | `EXERCISE_ID` también acepta `sim:<id>`. Se valida contra los ids que existen en `src/data` (módulo compartido, como `launch.ts`), no solo contra la forma. |
| `src/pages/admin/Moderacion.jsx` | Sección "Contenido": reportes de ejercicios y simuladores con el enunciado a la vista y un enlace a la pantalla. "Resolver" y "Descartar" quedan en `admin_actions`. |

### 7.2 · "Revisado por"

| Archivo | Cambio |
|---|---|
| `src/lib/contentIds.ts` (nuevo) | Lista de ids de ejercicios y simuladores de las materias de lanzamiento y un `contentHash(id)`: sha-256 del enunciado y la respuesta. Lo usan el servidor y el frontend. |
| `server/migrations/010_revision_contenido.sql` | Tabla `content_reviews` (abajo). |
| `server/store.ts`, `server/app.ts` | `POST /api/admin/content/:id/review` con el asesor (debe estar verificado y con la materia verificada). Guarda el hash vigente. `GET /api/content/reviews?subject_id=` (público) devuelve solo las revisiones cuyo hash coincide con el contenido actual, con el nombre del asesor. |
| `src/pages/admin/Contenido.jsx` (nueva pestaña) | Por materia: ejercicios sin revisar, revisados y "revisión vencida" (el hash cambió), con el asesor que la revisó. |
| `src/pages/Subject.jsx` | "Revisado por Ing. X · fecha" bajo cada ejercicio revisado. |

### 7.3 · Contenido

| Archivo | Cambio |
|---|---|
| `src/data/simTheory.js:43` | "Velocidad angular (rad/s); desde RPM: $\omega = 2\pi \cdot \text{RPM}/60$", igual que en la ficha del motor (línea 17). |
| `server/tests/launch.test.ts` | Una prueba que recorre las fichas de teoría de las 3 materias y falla si una unidad del texto contradice la que usa su fórmula (las de la auditoría: RPM contra rad/s y MPa contra kN). |

### 7.4 · Métricas de oferta y distribución

| Archivo | Cambio |
|---|---|
| `server/migrations/010_revision_contenido.sql` | `bookings.responded_at`; evento nuevo `ref_visit`. |
| `server/store.ts` | `declineTutorBooking`, `confirmBookingPayment` y `markBookingCompleted` llenan `responded_at` la primera vez. |
| `src/lib/track.js`, `src/pages/Landing.jsx`, `DailyChallenge.jsx` | `landing_view` lleva `ref` si la URL trae `?ref=` (lista cerrada en el servidor). El botón de compartir el reto agrega `?ref=reto`. |
| `server/store.ts` (`funnelReport`), `src/pages/admin/Embudo.jsx` | Cuatro tablas más: **cobertura de Cátedra** (% de pares materia × profe aprobado con formato aprobado del semestre); **asesores activos** por materia × profe (con correo verificado, activos y con la materia registrada); **tiempo de respuesta** (mediana de `responded_at − created_date` por semana); **retención por semana de parciales** (de quienes tienen "mi parcial" con fechas, cuántos subieron foto en la semana previa a cada parcial). Y registros por `ref`. |

**Esquema (`010_revision_contenido.sql`):**
```sql
CREATE TABLE content_reviews (
  content_id   text PRIMARY KEY,                       -- 'fisica-dinamica:m1:e2' o 'sim:truss'
  subject_id   text NOT NULL,
  content_hash text NOT NULL,                          -- contentHash() del contenido revisado
  tutor_id     uuid NOT NULL REFERENCES tutor_profiles(id) ON DELETE RESTRICT,
  reviewed_by  uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,  -- el admin que lo registró
  reviewed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_reviews_subject_idx ON content_reviews (subject_id);

ALTER TABLE bookings ADD COLUMN responded_at timestamptz;

ALTER TABLE events DROP CONSTRAINT events_name_check;
ALTER TABLE events ADD CONSTRAINT events_name_check CHECK (name IN ('landing_view', 'signup', 'photo_uploaded',
  'hint_received', 'hint_helpful', 'escalated', 'checkout_started', 'paid', 'parcial_survey', 'csp_violation'));
-- `ref` va en props de landing_view (lista cerrada en validation.ts); no hace falta otro nombre de evento.
```

### Criterios de aceptación (Fase 7)

1. Desde cualquier ejercicio, problema en vivo o simulador de las 3 materias, un alumno verificado reporta un error en ≤ 2 clics y el reporte aparece en Moderación → Contenido con el enunciado. Un id inexistente responde 404.
2. Marcar un ejercicio como revisado exige un asesor verificado con esa materia verificada; si no, 409. Queda en `admin_actions`.
3. "Revisado por" se ve en el ejercicio y deja de verse si el ejercicio cambia en el código (otro hash), hasta revisarlo otra vez.
4. El correo del asesor nunca sale en `/api/content/reviews`.
5. `simTheory.js` ya no dice "RPM" donde la fórmula usa rad/s, y la prueba de unidades falla si se reintroduce.
6. Embudo muestra cobertura de Cátedra, asesores por materia × profe, tiempo de respuesta, retención por semana de parciales y registros por `ref`, con datos sembrados en la prueba.
7. `?ref=` con un valor fuera de la lista se ignora (no se guarda) y la visita sí cuenta.
8. `npm run check` en verde.

### Pruebas (Fase 7)

- `server/tests/content.test.ts` (nuevo): reporte de ejercicio y de simulador; id inexistente 404; revisión con asesor sin la materia verificada da 409; el hash vencido oculta la revisión; sin correo en la respuesta pública; auditoría.
- `server/tests/events.test.ts`: `ref` en la lista y fuera de ella; las cinco métricas nuevas sobre un recorrido sembrado; `responded_at` se llena una sola vez.
- `server/tests/launch.test.ts`: unidades de las fichas de teoría.

### Riesgos (Fase 7)

- **El hash depende de la forma del contenido.** Si se reformatea `src/data` sin cambiar el sentido (espacios, comillas), todas las revisiones vencen. El hash se calcula sobre el texto normalizado (sin espacios repetidos) y solo con el enunciado y la respuesta, no con la explicación.
- **"Revisado por" es una promesa pública.** Un asesor revisa con su nombre; si después se le desactiva, sus revisiones siguen (lo revisado sigue siendo cierto), pero el panel lo marca para decidir si se vuelven a revisar.
- **Cobertura y retención con poco volumen** se ven ruidosas las primeras semanas. Mostrarlas con el total junto al porcentaje.
- Esta fase no produce contenido nuevo: las 3 materias siguen con lo que tienen. Lo que sí hace es que el contenido que se agregue llegue con revisión y con una forma de reportar errores.

**Tamaño:** M (≈ 5-7 días).

---

## Unit economics

Tipo de cambio supuesto: **$18 MXN por US$1**. Todos los precios de proveedores deben verificarse contra su página de precios el día que se fijen los precios propios.

### 1. Costo de IA por pista con foto

**Supuestos por pista con foto (primer turno):**
- Imagen redimensionada a ≤ 1568 px de lado mayor. En Claude una imagen cuesta aproximadamente `ancho × alto / 750` tokens, unos **1,600 tokens** como máximo a ese tamaño. Medir con `count_tokens` en la Fase 3.
- Prompt de sistema ~600 tokens, contexto de materia y profe ~300, pregunta y formato ~500. **Entrada total ≈ 3,000 tokens.**
- Salida: transcripción de pasos + paso fallido + pista + `resultado_final` interno + razonamiento con esfuerzo bajo. **Salida ≈ 900 tokens.**
- Seguimiento de texto (sin imagen, con la transcripción como contexto): ≈ 2,000 de entrada y 400 de salida.

| Modelo | Entrada / salida (US$ por millón) | Pista con foto | Seguimiento de texto |
|---|---|---|---|
| Claude Haiku 5.5 (`claude-haiku-5-5`) | $0.10 / $0.50 | US$0.00075 ≈ **$0.014 MXN** | ≈ $0.007 MXN |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) | $2 / $10 | US$0.015 ≈ **$0.27 MXN** | ≈ $0.14 MXN |
| Claude Opus 5.5 (`claude-opus-5-5`) | $4 / $20 | US$0.030 ≈ **$0.54 MXN** | ≈ $0.29 MXN |
| `gpt-4o-mini` (configuración actual) | — | Verificar: en ese modelo las imágenes se cobran con un multiplicador de tokens, así que la foto no sale tan barata como el texto. | — |

**Recomendación:** Sonnet 5.5 para el turno con foto y Haiku 5.5 para los seguimientos (la decisión 1 de la Fase 3). Un ejercicio típico (1 foto + 3 seguimientos) cuesta **≈ $0.29 MXN**. Si la evaluación con fotos reales sale bien con Haiku 5.5, el ejercicio baja a **≈ $0.04 MXN** y la IA deja de importar en el costo.

**Peor caso por plan (todas las cuotas agotadas todos los días, Sonnet en la foto):**

| Plan | Cuota de fotos | Peor caso | Uso esperado (supuesto) |
|---|---|---|---|
| Pase de Parcial (14 días) | 15/día | 14 × 15 × $0.29 ≈ **$61 MXN** | ~35 ejercicios ≈ **$10 MXN** |
| Premium semestral (5 meses) | 20/día | ~100 días × 20 × $0.29 ≈ $580 MXN | ~300 ejercicios ≈ **$90 MXN** |
| Gratis | 3/día | 3 × $0.29 ≈ $0.87 MXN por usuario activo al día | — |

El peor caso es la razón de A-3: sin cuota en la DB no hay techo. Con Haiku 5.5 todos estos montos se dividen entre ~20.

### 2. Costos del Excel que no corresponden al stack real

El stack real es: Express + React servidos por **un solo servicio en Railway**, **Postgres de Railway**, autenticación propia con JWT, **Resend** para correo, **Stripe** para cobros, simuladores con Three.js y fórmulas con KaTeX (open source, en el navegador) y un proveedor de IA por API.

| Concepto del Excel | MXN/mes | Veredicto | Costo real |
|---|---|---|---|
| Servidor VPS | 450 | **No corresponde.** No hay VPS; es Railway. | Railway, abajo |
| Hosting y SSL | 350 | **No corresponde.** Railway sirve el frontend y da el SSL. | 0 |
| Base de datos PostgreSQL | 300 | **Duplicado.** El Postgres de Railway se cobra por uso dentro de la misma factura. | dentro de Railway |
| Railway (app + Postgres) | — | **Falta en el Excel.** | ~360 (supuesto: US$20; ver la factura real) |
| Almacenamiento nube/CDN | 250 | **No corresponde.** No se guardan archivos; la Fase 3 descarta las fotos. | 0 |
| Motor de simulación / APIs matemáticas | 500 | **No corresponde.** Three.js corre en el navegador del alumno. | 0 |
| Licencia de ecuaciones/gráficas | 50 | **No corresponde.** KaTeX es libre (MIT). | 0 |
| Supabase / autenticación | 500 | **No corresponde.** La autenticación es propia (JWT + scrypt en Postgres). | 0 |
| Correo transaccional | — | **Falta.** Resend tiene un nivel gratuito suficiente para el lanzamiento. | 0 |
| Dominio | 30 | Corresponde. | 30 |
| API IA | 300 | **Mal modelado.** "5 M tokens × $60 por millón" no corresponde a ningún modelo del plan; el costo real depende del número de pistas, no de un monto fijo. | Por pista (sección 1) |
| Comisión de pasarela | 8.50 por transacción | **Mal modelado.** Stripe en México cobra un porcentaje más un fijo, más IVA (supuesto: 3.6 % + $3 MXN + IVA; verificar), no un monto plano. En una asesoría de $172.50 son ≈ $10.70. | % por venta |
| Electricidad, internet, agua, papelería | 937.60 | **No son del servicio.** Son gastos del hogar u oficina. Inclúyelos solo si de verdad pagas un espacio para el proyecto. | 0 (o el prorrateo real) |
| Software de diseño/colaboración | 420 | **Sin evidencia** en el repo. Inclúyelo solo si pagas una licencia concreta. | ? |
| Amortización del desarrollo y del equipo | 829.17 | Costo económico válido, aunque no es salida de caja. | 829.17 |
| Contabilidad | — | **Falta, y la Fase 4 la exige.** | ~800 (supuesto; cotizar) |
| Tarifa docente $87.50/h y paquetes de 3 y 6 h | — | **No corresponde al modelo.** La visión es pago por sesión a asesores del ITS con comisión, no paquetes con docente asalariado. $87.50/h está por debajo de cualquier tarifa de asesoría y parece venir de creación de contenido. | Sección 4 |
| Únicos (no mensuales) | — | **Faltan:** registro de marca en el IMPI y revisión legal del aviso de privacidad, términos y política de reembolso. | Cotizar |

**Fijos mensuales reales:** Railway 360 + dominio 30 + contador 800 + amortizaciones 829 = **≈ $2,019 MXN/mes** (de los cuales ≈ $1,190 son salida de caja). El Excel dice $4,617: la diferencia viene casi toda de servicios que el stack no usa.

### 3. Precio mínimo del Pase de Parcial y del Premium semestral

**Supuestos:**
- Los 75 clientes por mes del Excel como volumen de referencia.
- Los costos fijos de 12 meses se cubren con ~9.5 meses con clases (sin vacaciones): fijo por cliente y mes activo = 2,019 × 12 / 9.5 / 75 ≈ **$34 MXN**.
- Comisión de Stripe = 1.16 × (3.6 % × precio + $3).
- IA con el uso esperado de la sección 1 (Sonnet en la foto).

| | Pase de Parcial | Premium semestral |
|---|---|---|
| Fijos a cubrir | $34 (un mes activo) | $170 (5 meses) |
| IA esperada | $10 | $90 |
| **Precio mínimo (punto de equilibrio)** | **≈ $50 MXN** | **≈ $275 MXN** |
| Precio recomendado | **$69 MXN** | **$349 MXN** |
| Margen de contribución al precio recomendado | ≈ $53 por pase | ≈ $241 por semestre |
| Con los fijos del Excel ($4,617) el mínimo sería | ≈ $95 | ≈ $503 |

**Por qué esos precios:**
- **$69 el Pase** deja margen para reembolsos y para los meses sin parciales, y sigue por debajo de una hora de asesoría informal: es la compra de impulso en la semana del examen.
- **$349 el Premium semestral** tiene que ser claramente mejor que comprar pases. Con 3 materias y ~3 parciales cada una, son hasta 9 pases ($621); el semestral cuesta menos que 6 pases.
- **Punto de equilibrio con los fijos reales** (≈ $2,550 por mes con clases): ≈ 48 pases al mes, o ≈ 53 semestrales vendidos por semestre. Con los fijos del Excel harían falta ≈ 111 pases al mes.
- Con Haiku 5.5 en la foto el mínimo del Pase baja a ≈ $41 y el del semestral a ≈ $195; los fijos dominan.

### 4. Pago al asesor por hora

Lo que el asesor compara es lo que **le queda** contra lo que cobra por WhatsApp, donde no hay comisión. Si absorbe el 15 %, gana menos que en informal y no tiene razón para usar la plataforma. Por eso la recomendación (decisión 5 de la Fase 4) es que **el asesor fije su tarifa y la reciba completa, y que el alumno pague un cargo por servicio del 15 % encima**. El alumno paga más que en WhatsApp a cambio de: asesor que llevó la materia con su profe, pago protegido y reembolso si el asesor no llega.

La tarifa informal del ITS sale de tu validación de mercado; la tabla usa tres valores de referencia.

| Tarifa del asesor (= lo que recibe) | Paga el alumno | Comisión de Stripe (supuesto) | Neto de la plataforma por hora |
|---|---|---|---|
| $120 | $138.00 | ≈ $9.24 | ≈ $8.76 |
| $150 | $172.50 | ≈ $10.68 | ≈ $11.82 |
| $200 | $230.00 | ≈ $13.08 | ≈ $16.92 |

- **Tarifa mínima recomendada: $120/h**, y reservas de mínimo 1 h. Por debajo de eso, la comisión fija de Stripe (y la de Connect, si es por transferencia) se come casi todo el neto.
- **Las cuotas de Connect pueden borrar este margen.** Si Connect cobra un monto fijo por cuenta activa al mes o por transferencia, una asesoría de $120 puede dejar pérdida. Verificarlo es la decisión 7 de la Fase 4, antes de construir.
- La asesoría no es el negocio que cubre los fijos (≈ $12 por hora). Su papel es el loop: es la razón para pagar el Pase cuando la pista no alcanza. Lo que cubre los fijos son el Pase y el semestral.

---

## Resumen de decisiones que te tocan

| Antes de | Decisión |
|---|---|
| Fase 0 | Cuota diaria de IA gratuita · presupuesto global diario · exigir correo verificado |
| Fase 1 | **Nombre final + IMPI** · paleta · simuladores del Lab · revisión legal del aviso y los términos · dominio de la demo |
| Fase 2 | Nombre completo o iniciales del profe · qué hacer con los tips existentes · quién modera y en cuánto tiempo · lista de campos |
| Fase 3 | **Proveedor y modelo de IA** · **conjunto de evaluación con fotos reales** · guardar o no las fotos · cuota de fotos gratis · solicitud a asesor sin pago |
| Fase 4 | ✅ Precios, cuotas, trial, semestral, comisión y política con los valores por defecto · **pendientes: contador · Connect en México** (bloquean el cobro de asesorías en producción) |
| Fase 7 | ✅ Revisa un admin a nombre de un asesor verificado · nombre y fecha · `?ref=` sin incentivos · respondió = rechazar, cancelar o impartida |
| Fase 6 | ✅ Sesión de 24 h, texto con Haiku, retención de 13 meses y plazo de 24 h · **pendiente: ¿exportaste prof_insights?** |
| Fase 5 | ✅ Admin por SQL, analytics propio y "duda resuelta" = 👍 · **pendiente: cómo se verifica a un asesor** |

---

## Fase 0: verificación manual

Lo que las pruebas automáticas no cubren porque necesita Stripe en modo test, correo real o Postgres real.

1. **Migraciones sobre la base de producción.** Haz un `pg_dump` de Railway, restáuralo en una base temporal y arranca la app con `DATABASE_URL` apuntando ahí. El log debe decir `[db] Migraciones aplicadas: 001_base.sql, 002_fase0_pagos_e_ia.sql, 003_rate_limits.sql`, y `SELECT * FROM schema_migrations` debe tener `001`, `002` y `003`. Reinicia y comprueba que no aplica nada.
2. **Dos réplicas a la vez** (si piensas escalar): en Railway sube a 2 réplicas y redespliega. Las dos deben arrancar sin error de `pg_type_typname_nsp_index`.
3. **Webhook:** agrega `checkout.session.expired` y `checkout.session.async_payment_failed` al endpoint del Dashboard de Stripe.
4. **Checkout de reserva en modo test** (con `BOOKING_PAYMENTS_ENABLED=true` solo en un entorno de prueba):
   - Abre el pago, regresa y pulsa "Pagar" otra vez: debe abrir la **misma** página de Stripe.
   - Mientras está abierta, intenta cambiar la fecha o borrar la reserva: debe rechazarlo.
   - Paga con `4242 4242 4242 4242`: la reserva queda confirmada.
   - Con `stripe trigger checkout.session.completed` editando `metadata.booking_id` a una reserva inexistente, debe aparecer un reembolso en el Dashboard.
   - Deja vencer una sesión (o expírala desde el Dashboard): la reserva vuelve a editable.
5. **Correo de verificación** con Resend real: regístrate, abre el enlace y pregunta algo a Profe Bot. Prueba el botón "Reenviar el correo de confirmación" con una cuenta sin verificar.
6. **Cuentas existentes:** todos los usuarios actuales quedan **sin verificar** y Profe Bot les pedirá confirmar el correo. Para la cuenta demo (su dominio no recibe correo), márcala a mano: `UPDATE users SET email_verified_at = now() WHERE email = 'demo@saltillo.tecnm.mx';`
7. **Cuota y presupuesto:** con `AI_DAILY_BUDGET_MXN=0.01` en un entorno de prueba, la segunda pregunta del día debe responder en "modo demo". Pon también el límite de gasto mensual en el panel del proveedor de IA.
8. **Portada en el celular:** abre `/` con la red en "Fast 4G" en las DevTools. En la pestaña Network no debe descargarse ningún `vendor-three-*.js` hasta abrir un simulador.
9. **Simuladores:** abre Laboratorio, una materia con simulador y un problema en vivo. Cada simulador debe mostrar "Cargando simulador…" un instante y luego funcionar igual que antes.
10. **Healthcheck:** confirma que el healthcheck de Railway apunta a `/api/health` (ahora puede responder 503 si la base no contesta).

---

## Fase 1: verificación manual

1. **Sesiones:** al desplegar, todas las sesiones abiertas se cierran (cambiaron `iss`/`aud` del JWT y la llave del token). Avísalo si ya hay usuarios.
2. **Landing:** abre `/` en una ventana privada en el celular. Debe verse la landing, no el login. "Explorar sin cuenta" entra al inicio; "Crear cuenta" lleva al registro.
3. **Lighthouse** móvil en `/`: rendimiento ≥ 85. En la pestaña Network no debe cargarse `vendor-three` ni `vendor-katex`.
4. **Registro:** el botón está deshabilitado hasta marcar la casilla. Los enlaces al aviso y los términos abren en otra pestaña.
5. **Páginas legales:** `/privacidad` y `/terminos` cargan sin sesión, con el aviso de "Versión preliminar". Completa los datos entre corchetes (responsable, domicilio, correo, proveedor de IA) y pásalos al abogado. Cuando estén revisados, cambia `TERMS_VERSION` en `src/lib/legal.ts` (quitar "borrador" quita el aviso).
6. **Materias:** el inicio, la búsqueda (Ctrl+K), el examen y el Laboratorio solo muestran Física, Química y Ecuaciones Diferenciales. `/diagnostico` y `/formulario` dan 404.
7. **Simulacro:** haz uno de cada materia y revisa que las respuestas de los reactivos nuevos sean correctas (sobre todo Química y enfriamiento de Newton).
8. **Marca:** recorre la app buscando "Oficial", "ITS/UCA", "Tec Saltillo" o el correo `@saltillo.tecnm.mx`. El pie "no es un sitio oficial" aparece en todas las páginas.
9. **Asesores:** un asesor sin sesiones muestra "Nuevo" en lugar de 5.0 estrellas.
10. **IMPI:** la búsqueda del nombre "ApoyandoTec" sigue pendiente (decisión 1).

---

## Fase 2: verificación manual

1. **Exporta `prof_insights`** de producción antes o después de desplegar: `\copy prof_insights TO 'tips-catedra.csv' CSV HEADER`. Guárdala en privado; trae texto libre sobre profes. Avísame para hacer la migración que borra la tabla.
2. **Admin:** márcate como moderador con `UPDATE users SET role = 'admin' WHERE email = '<tu correo>';`. Debe aparecer "Moderar" en la barra.
3. **Captura:** en `/catedra`, con una cuenta normal, comparte un formato con un profe nuevo. No debe aparecer en la lista hasta aprobarlo en `/admin/moderacion`.
4. **Fechas en Postgres real:** después de aprobar, las fechas de los parciales deben verse como "P1: 10 feb" (no corridas un día). En PGlite ya se probó; en Railway es la primera vez que pasa por `pg`.
5. **Reportes:** desde tres cuentas distintas reporta el mismo formato; debe desaparecer de la lista y aparecer en la cola con 3 reportes.
6. **Mi parcial:** en el inicio elige un profe con formato aprobado y fechas futuras; debe decir "Faltan N días para tu parcial X".
7. **Simulacro:** con un profe que no deja calculadora, el botón de calculadora no aparece en el examen.
8. **Siembra inicial:** antes de anunciarlo, captura y aprueba los profes y formatos de las 3 materias (riesgo de "arranque en frío").

---

## Fase 7: verificación manual

1. **Reportar:** con una cuenta verificada abre una materia y pulsa "¿Ves un error?" en un ejercicio, en la ficha del simulador y en el problema en vivo. Los tres aparecen en Admin → Moderación → Contenido con su texto.
2. **Revisar:** en Admin → Asesores verifica a un asesor y su materia. En Admin → Contenido marca un ejercicio como revisado a su nombre: en la materia sale "Revisado por …". Si después editas ese ejercicio en `src/data`, al desplegar debe pasar a "Revisión vencida" y dejar de verse.
3. **Enlaces del grupo:** publica en Facebook el enlace con `?ref=fb` (y `?ref=wa` en WhatsApp). El reto diario ya comparte con `?ref=reto`. En Embudo → "De dónde llegan" se ven visitas y registros por origen.
4. **Oferta:** con alumnos que ya llenaron "Mi parcial", la cobertura de Cátedra dice qué pares materia × profe faltan por capturar: es la lista de siembra para el grupo.

---

## Fase 6: verificación manual

1. **Build en Railway:** el comando de build debe ser `npm run build` (o dejar el de Nixpacks, que ya lo corre) y el de arranque `npm start`. El log debe decir `Migraciones aplicadas: … 009_endurecimiento.sql` y luego una línea por petición con su id.
2. **Sesiones:** al desplegar, los tokens viejos de 7 días siguen valiendo hasta vencer; los nuevos duran 24 h. Abre la app al día siguiente sin cerrar sesión: debe seguir dentro. Prueba "Cerrar sesión en todos mis dispositivos" con dos navegadores.
3. **CSP, una semana en Report-Only:** recorre la landing, una materia con simulador, el examen con KaTeX, "Me atoré", el checkout y el admin. Luego mira `SELECT props, count(*) FROM events WHERE name = 'csp_violation' GROUP BY 1`. Si no hay violaciones propias (las extensiones del navegador también reportan), pon `CSP_MODE=enforce`.
4. **Profe Bot de texto con Haiku:** antes de desplegar, haz 20 preguntas reales de las 3 materias y compara con las respuestas de antes. Ya puedes borrar `AI_API_URL`, `AI_API_KEY` y `AI_MODEL` de Railway; sin `ANTHROPIC_API_KEY`, Profe Bot vuelve al modo simulado.
5. **"No se presentó":** con una asesoría pagada de prueba (`BOOKING_PAYMENTS_ENABLED=true` en un entorno de prueba), pasada la hora repórtala desde "Mis asesorías". Debe aparecer en "Pagos → Por resolver" y no pagarse sola a las 24 h.
6. **Fotos de asesores:** los perfiles con `photo_url` en `http://` dejan de mostrar su foto; pídeles una con `https://`.
7. **`prof_insights` (decisión 3):** cuando confirmes que la exportaste, se escribe `010_borrar_prof_insights.sql`.

---

## Fase 5: verificación manual

1. **Admin:** con una cuenta sin rol abre `/admin/pagos`: debe decir "solo para administradores". Con la tuya (`UPDATE users SET role = 'admin' …`) ves las cuatro pestañas.
2. **Embudo de punta a punta** en una ventana privada: abre `/`, regístrate, sube una foto, dale 👍 y paga un pase en modo test. En "Embudo" la semana actual sube 1 en cada columna. En la base, las filas `landing_view` de ese `anon_id` tienen tu `user_id`.
3. **Compra atorada:** abre un checkout de pase, elige transferencia y no pagues. Pasada 1 h aparece en "Pagos"; "Reintentar entrega" debe decir que Stripe la tiene sin pagar. Simula el depósito y vuelve a pulsar: queda activa.
4. **Reembolso manual:** con una contraseña incorrecta lo rechaza; con la buena, en el Dashboard aparece el reembolso y el plan vuelve a gratis.
5. **Asesores:** verifica una materia y al asesor; en `/asesores` debe salir el distintivo. Desactívalo: ya no aparece.
6. **Encuesta:** en un formato aprobado con una fecha de parcial ya pasada, "Mi parcial" pregunta "¿Pasaste tu parcial…?" una sola vez.
7. **Aviso de privacidad:** ahora se guardan eventos de uso con un id aleatorio del navegador (sin cookies de terceros). Agrégalo al aviso cuando lo revise el abogado.

---

## Fase 4: verificación manual

Todo en **modo test** de Stripe (`sk_test_…`) con `stripe listen --forward-to localhost:3000/api/stripe/webhook` y la Stripe CLI.

1. **Antes de desplegar:** en el Dashboard busca suscripciones activas del Premium mensual/anual. La migración `007` borra `subscription_status`: quien pague hoy pierde el acceso. Cancélalas con reembolso prorrateado o dales un Premium semestral a mano (`INSERT INTO purchases …` con `status = 'active'`).
2. **Productos:** crea en Stripe dos precios de **pago único** en MXN (Pase $69, semestral $349) y pon sus ids en `STRIPE_PRICE_PASS` y `STRIPE_PRICE_SEMESTER`. Define `SEMESTER_END_DATES` con el calendario del ITS. `/planes` debe mostrar esos montos.
3. **SPEI:** activa *Bank transfers* en *Settings → Payment methods*. Compra un pase eligiendo transferencia: al volver debe decir "Esperando tu transferencia" y `/planes` no da acceso. Simula el depósito desde el Dashboard (*Customers → el cliente → Fund cash balance*): el acceso llega con `async_payment_succeeded`.
4. **Tarjeta:** `4242 4242 4242 4242` en un pase de Química → "Me atoré" de Química da 15 fotos y el de Física sigue en 3 (o en el trial).
5. **Reembolso:** reembolsa el cobro completo desde el Dashboard; en menos de 1 min `/planes` ya no muestra el pase.
6. **Webhook:** agrega `charge.refunded`, `charge.dispute.created` y `account.updated` (este con *Connected accounts*).
7. **Trial:** con una cuenta nueva verificada sube una foto: "Te quedan 19 fotos hoy" y `/planes` dice "te quedan 14 días".
8. **Connect (solo con `BOOKING_PAYMENTS_ENABLED=true` en un entorno de prueba):** en Asesores pulsa "Activar con Stripe", termina el alta de prueba y vuelve: debe decir "Cobros en línea activos". Reserva 1 h con un asesor de $150: el total es $172.50. Paga, pon `scheduled_at` en el pasado por SQL, marca "impartida" y confirma como alumno: en *Connect → Transfers* aparece una de $150.
9. **Cancelación:** cancela una asesoría con más de 12 h → reembolso de $172.50; ponla a 2 h por SQL y cancela otra → reembolso de $86.25 y transferencia de $75 al asesor.
10. **Decisiones 6 y 7** siguen pendientes: no prendas `BOOKING_PAYMENTS_ENABLED` en producción hasta tener la opinión del contador y las cuotas de Connect en México.
11. **Legal:** `/reembolsos` es borrador; pásala al abogado junto con los términos (sección 6 cambió).

---

## Fase 3: verificación manual

1. **Configura** `ANTHROPIC_API_KEY` en Railway. Sin ella, "Me atoré" responde 503. Pon también un límite de gasto en la consola de Anthropic.
2. **Evaluación con fotos reales (decisión 2):** junta 40-60 fotos de las 3 materias con su `labels.json` y corre `npm run eval:stuck -- <carpeta> --confirmo-gasto`. Si Haiku 5.5 da lo mismo, cambia `STUCK_MODEL=claude-haiku-5-5` (≈ 20 veces más barato) y vuelve a correrla.
3. **En el celular:** desde una materia toca "Me atoré", toma la foto con la cámara y confirma que la pista llega en menos de ~10 s en 4G, que dice "Revisa tu paso N" y que nunca da el resultado.
4. **Fotos que no son ejercicio** (una selfie, un meme): debe pedir una foto más clara, sin inventar pasos.
5. **Cuota:** la 4.ª foto del día con una cuenta gratis muestra el límite.
6. **Seguimiento:** pregunta algo sobre la pista; la respuesta debe referirse a tu ejercicio.
7. **Asesor:** con un asesor que registró la materia y el profe, "¿No basta? Habla con un asesor" lo muestra primero con "Llevó la materia con …". Envía la solicitud y revisa que al asesor le llegue el correo con el tuyo, y que la vea en "Solicitudes que recibí".
8. **Privacidad:** revisa en la base que `ai_conversations` y `ai_messages` solo tengan texto (ningún base64).
