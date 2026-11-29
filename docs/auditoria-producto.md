# Auditoría de producto contra la visión

Fecha: 2026-11-28 · Rama auditada: `fix/build-y-guinda` (commit `c6008be`) · Referencia: sección "Visión del producto" de `CLAUDE.md`.

## Resumen ejecutivo

1. Hoy el producto es una plataforma genérica de estudio (18 materias, simuladores, XP), no "pasa el parcial de esta semana": no hay ningún eje profe/parcial y la portada no habla del examen del alumno.
2. El loop principal de la visión no existe: no se puede subir foto, Profe Bot no conoce la respuesta ni el paso fallido, y sin cuenta (o sin `AI_API_KEY`) responde por palabras clave.
3. Lo que cobra dinero está a medias: los planes son mensual/anual en vez de Pase de Parcial/semestral/trial, Premium promete cosas que ya son gratis, y el asesor nunca ve sus reservas ni recibe su pago.
4. Hay riesgo legal activo: Cátedra publica texto libre sobre profes con nombre, se puede leer por API sin iniciar sesión y muestra el nombre real de quien escribe. No hay aviso de privacidad ni términos.
5. Lo mejor que hay (simuladores, problemas en vivo, ejercicios con diagnóstico de errores) sirve como gancho, pero tiene un error grave: el simulador de armaduras muestra esfuerzos 1000 veces mayores. Además no hay analítica para saber si algo funciona.

## 1. Clasificación de módulos

| Módulo | Ruta | Clasificación | Justificación |
|---|---|---|---|
| Dashboard | `/` | **PIVOTE** | Tiene 8 bloques antes del catálogo (reto, anuncio, accesos, diagnóstico, métricas, recomendaciones, Premium, anuncio). Debe convertirse en "mi parcial": materia, profe, fecha del parcial, formato de evaluación y un botón para "subir mi ejercicio". |
| Materias | `/materia/:id` | **NÚCLEO** (recortar) | Es donde vive el contenido, pero cada materia cubre 2 de 8 temas. Para el lanzamiento conviene dejar 2-3 materias completas, ordenadas por parcial, y ocultar el resto. |
| Laboratorio | `/laboratorio` | **GANCHO** | Es el diferenciador visual frente a Facebook o YouTube y se puede compartir. Según la visión los simuladores son gratis, pero hoy los 3D están limitados a 3 por día. Hay que corregir el error de armaduras antes de promocionarlo. |
| Examen | `/examen` | **PIVOTE** | Hoy arma un examen con reactivos de 11 materias revueltas (`src/data/examBank.js:41`), lo que no ayuda a nadie a preparar *su* parcial. Debe ser "simulacro del parcial N de la materia X con el formato del profe Y". |
| Diagnóstico | `/diagnostico` | **ELIMINAR-OCULTAR** | Evalúa nivel de prepa (álgebra, trigonometría…); no tiene relación con el parcial de esta semana. Como mucho sirve de onboarding para 1er semestre más adelante. |
| Cátedra | `/catedra` | **PIVOTE** (urgente) | Es el corazón de lo que se quiere absorber del grupo de Facebook, pero hoy son "Tips de profesores" en texto libre, justo lo que la visión prohíbe. Debe ser un "formato de evaluación" con campos factuales. |
| Profe Bot | `/tutor` y flotante | **NÚCLEO** (incompleto) | Es el paso 2 del loop. Le faltan la foto, la clave de respuesta y la detección del paso fallido; ver problema #1. |
| Asesores | `/asesores` | **NÚCLEO** (incompleto) | Es el paso 3 del loop y la fuente de comisión. El marketplace no funciona de punta a punta (problema #3) y no liga al asesor con la materia ni con el profe. |
| Formulario | `/formulario` | **ELIMINAR-OCULTAR** | Son 25 fórmulas planas sin contexto (`src/data/formulas.js`). Su valor cabe dentro de cada materia y la calculadora del examen ya trae su propio formulario. |
| *Extras:* XP, racha, reto del día | — | **GANCHO** | El reto diario con "Retar a mis compañeros" es el mejor mecanismo de distribución que hay. Conviene ligarlo a las materias de lanzamiento. |
| *Extras:* AdBanner | — | **ELIMINAR** | Muestra "Espacio publicitario disponible", que se ve sin terminar, y abarata la propuesta. No está en el modelo de la visión. |

## 2. Contenido (`src/data`)

### Qué tan completo está

Las 18 materias tienen exactamente la misma forma: temario de 8 temas, **2 módulos con 2 ejercicios cada uno**. En total hay 72 ejercicios, y cada materia cubre como mucho el 25 % de su propio temario. Ninguna está completa como para pasar un parcial.

| Nivel | Materias | Qué tienen además de los 2 módulos |
|---|---|---|
| Las más armadas | Cálculo Diferencial, Física General / Dinámica, Ecuaciones Diferenciales | Simulador, problema en vivo con diagnóstico de errores, generador en el examen y en el reto diario |
| Intermedias | Cálculo Integral, Cálculo Vectorial, Álgebra Lineal, Probabilidad, E&M, Termodinámica, Química, Ing. Económica, Estática, Investigación de Operaciones | Simulador o generador de examen (no ambos), sin problema en vivo |
| Relleno | Métodos Numéricos, Fundamentos de Programación, Propiedades de los Materiales, Diseño Industrial y Dibujo Técnico, Metodología y Ética | Solo los 2 módulos. Dibujo Técnico reutiliza el simulador de vectores 3D, que no tiene que ver con vistas ortogonales. |

Para el lanzamiento, las candidatas a "2-3 materias de alta reprobación" son **Cálculo Diferencial y Física/Dinámica**, que ya tienen más base, más **Cálculo Integral o Estática** según los datos de reprobación del ITS (hay que conseguirlos). Cada una necesita de 6 a 8 módulos por parcial, no 2.

### Errores matemáticos y de fórmulas

Revisé a mano y recalculé todos los ejemplos y ejercicios de las materias, el diagnóstico, los problemas en vivo y la teoría de los simuladores. Los ejercicios de las materias están bien. Encontré esto:

| Severidad | Archivo:línea | Error |
|---|---|---|
| **Alta** | `src/components/sims/trussScene.js:238` y `:340` | El esfuerzo se calcula como `F / 1000 / AREA_SEC` con F en newtons, así que da kN/m² (kPa) y se muestra como MPa: **un error de ×1000**. Con la carga por defecto de 20 kN, el esfuerzo real máximo es 35.6 MPa y la app muestra **35 555.6 MPa**. Con cualquier carga desde 1 kN la armadura sale "fuera del rango elástico" (`TrussSimulator.jsx:172`), y Profe Bot recibe ese número como contexto. Lo verifiqué ejecutando `solveTrussFEA`. |
| Media | `src/data/simTheory.js:65` y `:70` | La teoría dice A = 10⁻³ m² y "cada kN equivale a 1 MPa", pero el código usa `AREA_SEC = 5e-4` (`trussScene.js:20`), es decir, 1 kN = 2 MPa. |
| Media | `src/data/examBank.js:15` | El bloque jalado con fricción puede salir con F < μ·m·g. Entonces la respuesta "correcta" es una aceleración negativa, cuando en realidad el bloque no se mueve (a = 0). Pasa en 8 de 1 647 combinaciones (≈0.5 %). |
| Baja | `src/data/simTheory.js:83` | Se llama "coseno directriz" a la fórmula del ángulo entre dos vectores. Los cosenos directores son los ángulos con los ejes. |
| Baja | `src/data/simTheory.js:151` | En los casos de amortiguamiento falta ζ > 1 (sobreamortiguado). |
| Baja | `src/data/simTheory.js:8-9` | La velocidad y la aceleración del pistón están sin signo: la derivada correcta es −rω(…) y −rω²(…). |
| Baja | `src/data/simTheory.js:43` | ω aparece como "Velocidad angular (RPM)", pero las fórmulas de la misma ficha usan rad/s. |
| Baja | `src/pages/Exam.jsx:22` | La tolerancia del 2 % es demasiado amplia en preguntas de dinero: en un valor futuro de $29 000 acepta ±$580. |
| Cosmética | `src/data/examBank.js:8-9` | Con b = 0 o n = 0 el enunciado muestra "+ 0x" o "+ 0". |
| Consistencia | `src/pages/Dashboard.jsx:36` | Dice "5 preguntas" y el diagnóstico tiene 20 (`Diagnostico.jsx:123`). |

Nada de este contenido tiene una revisión registrada por un profesor o un asesor. Ver el riesgo académico en la sección 6.

## 3. Flujo de un alumno nuevo

```
Llega a la URL ──► /login (no hay landing pública ni propuesta de valor)
   │ 1 clic: "Explorar sin cuenta"
   ▼
Dashboard: 8 bloques antes del catálogo de 18 materias
   │
   ├─ Camino A, reto del día (materia al azar): escribir + "Responder" ........ 2 clics
   ├─ Camino B, ejercicio con pista: scroll → materia → responder →
   │            "Pedir pista" (bot por palabras clave para invitados) ........ ~4 clics + scroll
   └─ "Ajá" de la visión (foto de MI ejercicio → pista del paso donde fallé) ... imposible hoy
   │
   ▼  Para pagar:
   ├─ Premium: el invitado no puede pagar → registro → volver al Dashboard → bajar
   │           hasta el panel → Stripe ................................ ~6 clics + formulario
   ├─ Paywall del Lab (4.º simulador 3D): manda a "Crear cuenta" aunque ya
   │           tengas cuenta (bug, `Lab.jsx:92`) ............................ sin salida
   └─ Asesoría: Asesores → casi seguro "Aún no hay asesores" ................... sin salida
               Si hay asesores: Agendar → fecha → Pagar → Stripe → y luego nada
               (sin hora, sin contacto, el asesor no se entera)
```

**Dónde se pierde el alumno**, en orden de entrada:

1. **Muro de login.** El primer contacto es un formulario, no una promesa como "pasa tu parcial de Cálculo con el profe X".
2. **Dashboard saturado.** Tiene 8 bloques con distinto propósito y ninguno pregunta "¿qué parcial tienes y cuándo?".
3. **No encuentra su materia ni su tema.** El 75 % de cada temario no tiene contenido.
4. **No aparece su profe.** Cátedra está vacía y en texto libre, y no se puede filtrar por profe ni por parcial.
5. **Escalar a un humano no funciona.** Asesores está vacío o no termina la transacción.
6. **Premium no convence.** Lo único que realmente desbloquea es pasar de 3 simulaciones 3D al día a ilimitadas y quitar anuncios.

**Clics hasta el primer "ajá":** son 2 si cuenta resolver el reto del día. Con el "ajá" que define la visión no se puede llegar.

## 4. Contra las alternativas reales

| Módulo | vs. grupo de Facebook del ITS | vs. asesoría con un compañero | vs. YouTube / Udemy |
|---|---|---|---|
| Materias | **Gana:** ordenado y buscable. **Pierde:** el grupo tiene el material de *ese* profe y *ese* parcial. | **Pierde:** el compañero sabe qué viene en el examen. | **Pierde en cobertura:** 2 temas contra cientos de videos por tema. **Gana:** ejercicios con revisión. |
| Laboratorio / Problemas en vivo | **Gana claramente:** nadie más tiene esto. | **Gana:** el compañero no tiene simuladores. | **Gana:** es interactivo y no un video. (Mientras el simulador de armaduras esté mal, en Estática pierde.) |
| Examen | **Pierde:** en el grupo circulan exámenes reales del profe. | **Pierde.** | **Gana:** está cronometrado y califica. Pero mezcla materias. |
| Diagnóstico | No compite con nada; nadie lo busca la semana del parcial. | — | — |
| Cátedra | **Pierde hoy:** está vacía y no se puede filtrar por profe. **Puede ganar** si es estructurada, verificable y no se pierde en el feed. | Complementa. | No tienen nada parecido. |
| Profe Bot | **Gana en inmediatez:** responde a las 2 a.m. **Pierde:** no puede ver la foto que sí se sube al grupo. | **Pierde:** el compañero ve tu cuaderno y sabe dónde fallaste. | **Gana:** es personalizado. Si es el bot simulado, pierde. |
| Asesores | **Gana potencialmente:** pago seguro y filtro por materia. **Pierde hoy:** está vacío y no tiene profe ni horario. | **Pierde:** el arreglo por WhatsApp no cobra 15 %, se cierra en minutos y no tiene fricción. | No compiten de forma directa. |
| Formulario | Empata con una foto del formulario del profe. | — | **Pierde** contra cualquier formulario en PDF. |

**Conclusión:** donde se gana de verdad es en lo interactivo (simuladores, problemas en vivo, ejercicios que diagnostican el error). Donde se pierde es en lo hiperlocal: el profe, el parcial, el material real. Lo hiperlocal es justo lo que la visión dice que es el producto.

## 5. Precios y planes

| Concepto | Visión | `server/pricing.ts` | UI |
|---|---|---|---|
| Gratis | Contenido, simuladores, comunidad | Límite de 3 créditos 3D al día (`FREE_DAILY_3D_CREDITS`) | Muestra anuncios y limita los simuladores 3D (`Lab.jsx`), lo que **contradice "simuladores gratis"** |
| Pase de Parcial (1 materia, ~2 semanas) | Sí | **No existe** | **No existe** |
| Premium semestral | Sí | **No existe** (los precios de Premium no están en `pricing.ts`; son IDs de Stripe en variables de entorno) | Mensual $99 y Anual $949 (`src/lib/monetization.js:10-13`). El plan anual cobra las vacaciones. |
| Comisión en asesorías | Sí | 15 % (`pricing.ts:2`), calculada en el servidor | 15 %. En `ApplyTutorDialog.jsx:61` dice "comisión del 85 % para ti" (al revés: la comisión es 15 % y el asesor recibe el 85 %). |
| Trial 14 días | Sí | **No existe.** Stripe acepta el estado `trialing` (`stripeService.ts:23`), pero ningún checkout define `trial_period_days`. | **No existe** |

Otros problemas de precio:

- **Premium vende beneficios que no existen o ya son gratis** (`PremiumPanel.jsx:7-12`): "Simuladores de examen sin restricciones" (el examen no tiene restricciones) y "Exportación de reportes PDF ilimitada" (las fichas PDF ya son gratis e ilimitadas en `ModuleLesson.jsx` y `TheoryPanel.jsx`). Esto puede generar reclamos ante PROFECO por publicidad engañosa.
- **El precio está escrito en dos lugares a mano:** `$99` en `PaywallModal.jsx:31` y `PLANS` en el cliente, mientras el precio real vive en Stripe. Si se cambia en Stripe, la UI muestra un precio falso.

**Recomendación:** definir los productos en Stripe como Pase de Parcial (pago único, materia + fecha de vencimiento), Premium semestral (alineado al calendario del ITS) y trial de 14 días sin tarjeta o con tarjeta. Quitar el límite de 3D del plan gratis y dejar que el muro de pago esté en el loop: pistas de foto ilimitadas, simulacros con el formato del profe y descuento en asesorías.

## 6. Riesgos

### Legales

| Riesgo | Evidencia | Mitigación |
|---|---|---|
| **Difamación en Cátedra** (daño moral) | Hay texto libre de hasta 4 000 caracteres con el nombre del profe (`Catedra.jsx:89-95`). No hay moderación, ni botón de reportar, ni un admin que pueda borrar. El propio ejemplo del formulario invita a opinar ("Aplica exámenes sorpresa"). | Reemplazarlo por campos factuales cerrados: % examen/tareas/proyecto, n.º de parciales, ¿permite formulario?, ¿calculadora?, tipo de reactivos, ¿hay extraordinario? No usar texto libre sobre la persona. Agregar moderación previa, botón de reportar y un procedimiento de retiro. |
| **Exposición de datos en Cátedra** | `ProfInsight` es de lectura pública: `GET /api/entities/ProfInsight` responde **sin iniciar sesión** (`server/store.ts:83`, `:310`), e incluye `created_by_id` y `created_by_name` (el nombre real del autor, que se muestra en `Catedra.jsx:127`). Que la UI lo oculte a invitados no protege nada. | Publicar como anónimo o con alias, quitar `created_by_*` de la respuesta pública y decidir si se exige sesión para leer. |
| **"Exámenes pasados"** | La pestaña "Plantillas · exámenes pasados" invita a subir exámenes del profe. Los exámenes son obra del profesor (derechos de autor) y circular exámenes vigentes puede violar el reglamento académico. | Pedir solo la *estructura* (n.º de reactivos, temas, tiempo) y nunca el examen. Reescribir los reactivos con valores propios. |
| **Uso del nombre ITS/TecNM** | Aparece "Tec Saltillo · UCA" (`Hero.jsx:9`), "ITS/UCA" (`Asesores.jsx:82`), "MI ESTILO ITS" (`AppLayout.jsx`) y el tema "Clásico Tec Saltillo" con guinda y dorado (`ThemeContext.jsx:15`). La cuenta demo usa el dominio institucional `demo@saltillo.tecnm.mx` (`Login.jsx:12`, `guestStore.js:47`). En asesores dice "Asesor Oficial" (`ApplyTutorDialog.jsx:59`). El aviso de "no oficial" solo aparece en las pantallas de login (`AuthLayout.jsx:121`). | No encontré logos oficiales (el logo es un ícono genérico), lo cual cumple la visión. Aun así: cambiar el correo demo a un dominio propio, quitar "Oficial", poner el aviso de "no oficial" en el pie de toda la app y hacer una búsqueda en IMPI del nombre comercial final. |
| **Sin aviso de privacidad ni términos** | No existen en el repo. `Register.jsx` no pide aceptar nada. Se recolectan correo, nombre, resultados académicos y pagos, y las preguntas del alumno se envían a un proveedor de IA externo (`server/app.ts:325`). Con fotos de ejercicios habrá todavía más datos. | Publicar un aviso de privacidad conforme a la LFPDPPP (que declare la transferencia al proveedor de IA y a Stripe), términos y condiciones, una casilla de aceptación en el registro y una política de reembolsos. **Revisarlo con un abogado.** |

### Académicos

- El contenido no tiene ningún registro de revisión humana. Ya hay un error de ×1000 en Estática y varios de fórmulas (sección 2). Un solo error así en una captura del grupo de Facebook destruye la credibilidad.
- Profe Bot no recibe la respuesta correcta y su prompt le prohíbe confirmar resultados (`server/app.ts:319`). Por eso **no puede** detectar "el paso donde falló", que es justo lo que promete la visión. Además corta el contexto a 300 caracteres (`app.ts:310`), así que en ejercicios largos se pierde el enunciado o la pista.
- Los invitados siempre reciben el bot simulado por palabras clave (`src/lib/askProfeBot.js:14`) sin un aviso claro más allá de una etiqueta de "modo demo".
- **Mitigación:** que cada ejercicio tenga un "revisado por" (un asesor del ITS que ya llevó la materia), un botón de "reportar error" en ejercicios y simuladores, y que el bot reciba la solución por pasos desde el servidor (sin mostrarla) para ubicar el error.

### De marketplace (cómo se le paga al asesor)

- **Al asesor nunca se le paga.** Todo el cobro entra a la cuenta de Stripe de la plataforma (`server/app.ts:442-458`). No hay Stripe Connect, ni registro de pagos al asesor, ni datos bancarios. Cobrar en nombre de terceros sin Connect probablemente viola los términos de Stripe y te convierte en intermediario fiscal: habría que revisar con un contador las retenciones a plataformas digitales.
- **El asesor no ve sus reservas.** El listado de `Booking` filtra por `created_by_id`, que es el alumno (`server/store.ts:310`). No se envía ningún correo de aviso (`server/mailer.ts` solo manda el restablecimiento de contraseña).
- **La reserva no tiene hora, contacto, cancelación, reembolso ni cierre.** El esquema solo permite `pending` y `confirmed` (`server/schema.sql:80`), aunque la UI tenga la etiqueta "Completada" (`Asesores.jsx:28`). Al final solo hay fecha y duración.
- **La confianza es falsa.** `verified` siempre es `false` y no hay proceso ni admin para verificar. La tarjeta muestra **5.0 estrellas** a quien no tiene calificaciones (`TutorCard.jsx:42`: `rating || 5`), lo cual es engañoso.
- **El asesor no se liga a materia ni profe.** Las especialidades son 7 etiquetas sueltas (`Asesores.jsx:15-23`) que no corresponden a los IDs de las materias, y no hay campo de "llevé esta materia con el profe X". Sin eso no se cumple la promesa de la visión.

## 7. Marca: ApoyandoTec vs NexxusTech

| Dónde | Nombre |
|---|---|
| Todo lo que ve el usuario (header, login, manifest PWA, correos, anuncios, PDFs, texto para compartir) | **ApoyandoTec** |
| `package.json:2` (`nexxustech`), emisor y audiencia del JWT (`server/auth.ts:19-20`, también en tests), llave del token en localStorage (`src/api/apiClient.js:2`), carpeta del repo, árbol del README | **NexxusTech** |
| Llaves de localStorage del modo invitado | `apoya_*` |

No hay mezcla visible para el usuario, pero el repo usa dos nombres. Antes del lanzamiento hay que **decidir un nombre final**. "ApoyandoTec" + guinda/dorado sugiere afiliación al Tec, lo que choca con "proyecto no oficial", y conviene la búsqueda en IMPI. Hay que unificarlo una sola vez: cambiar `iss`/`aud` del JWT o `TOKEN_KEY` cierra la sesión de todos los usuarios, así que conviene hacerlo antes de tener usuarios reales.

## Top 10 problemas por impacto

| # | Problema | Por qué importa | Dónde |
|---|---|---|---|
| 1 | **El loop principal no existe**: no hay foto, el bot no sabe la respuesta ni el paso fallido y el invitado recibe un bot por palabras clave | Es *el* producto según la visión; sin esto no hay razón para dejar el grupo de Facebook | `server/app.ts:307-344`, `src/lib/askProfeBot.js:14` |
| 2 | **No hay eje materia/profe/parcial**: catálogo genérico de 18 materias al 25 % y examen que revuelve materias | El posicionamiento "pasa el parcial de esta semana" no se refleja en ninguna pantalla | `src/data/subjects*.js`, `src/data/examBank.js:41`, `Dashboard.jsx` |
| 3 | **El marketplace no funciona de punta a punta**: el asesor no ve sus reservas, no se le paga, no hay hora, contacto, reembolso ni cierre | Cobrar dinero real así genera contracargos, reclamos y problemas con Stripe y el SAT | `server/store.ts:310`, `server/schema.sql:80`, `server/app.ts:442` |
| 4 | **Cátedra es texto libre sobre profes, con lectura pública y nombre del autor** | Riesgo de daño moral y de exposición de datos personales del alumno | `Catedra.jsx`, `server/store.ts:83` |
| 5 | **No hay aviso de privacidad, términos ni política de reembolso** | Es obligatorio al recolectar datos y cobrar, y la foto de ejercicios lo vuelve más urgente | `Register.jsx`, no existe página |
| 6 | **Precios distintos a la visión y Premium con beneficios falsos** | Falta el Pase de Parcial (la compra natural de un alumno en semana de examen) y la propuesta de Premium no se sostiene | `src/lib/monetization.js:10`, `PremiumPanel.jsx:7-12` |
| 7 | **Simulador de armaduras con error de ×1000**, más otros errores de fórmulas | Un error visible en un gancho compartible destruye la credibilidad académica | `trussScene.js:238`, `simTheory.js:65-70` |
| 8 | **El paywall manda a registrarse a usuarios ya registrados** | Se pierde a quien está más cerca de pagar | `src/pages/Lab.jsx:92` (no pasa `onUpgrade`) |
| 9 | **Identidad cercana a la institucional** (dominio tecnm.mx en la demo, "ITS/UCA", "Asesor Oficial", aviso solo en el login) | Confusión con un sitio oficial, que es justo lo que la visión prohíbe | `Login.jsx:12`, `Asesores.jsx:82`, `ApplyTutorDialog.jsx:59` |
| 10 | **No hay analítica ni landing pública** | No se puede saber si algo funciona, y el primer contacto es un muro de login | No hay ningún SDK ni evento en `src/` |

Otros problemas menores: el Dashboard está saturado, los anuncios de relleno se ven a la vista, el enlace de Cátedra "Practicar en el simulador" lleva al examen genérico (`Catedra.jsx:129`) y Diagnóstico y Formulario distraen del loop.

## Métricas que faltan

Hoy no se registra ningún evento de producto. Lo mínimo para saber si el producto funciona:

**Activación y loop (las más importantes)**
- Tiempo hasta la primera pista útil, desde la llegada hasta que se recibe la pista de un ejercicio del alumno.
- % de sesiones nuevas que llegan a resolver o pedir pista sobre un ejercicio en la primera visita.
- % de pistas tras las cuales el alumno resuelve el ejercicio, y calificación 👍/👎 de cada pista.
- % de pistas que escalan a asesor y % de esas que terminan en una sesión pagada.

**Resultado (estrella polar)**
- **% de usuarios activos que dicen haber pasado el parcial**, con una encuesta de una pregunta después de la fecha del parcial registrada.
- Calificación reportada contra el promedio de la materia o el profe, cuando haya volumen.

**Monetización**
- Conversión de gratis a Pase de Parcial por materia, y de Pase a Premium semestral.
- Conversión del trial de 14 días a pago.
- Ingreso por asesoría, tasa de reembolso y contracargos, y tiempo de pago al asesor.

**Oferta y cobertura (marketplace y comunidad)**
- Cobertura de Cátedra: % de combinaciones materia × profe de lanzamiento con formato de evaluación completo.
- Asesores activos por materia × profe y tiempo de respuesta a una solicitud.
- Reportes de contenido erróneo por cada 1 000 ejercicios resueltos y tiempo de corrección.

**Retención y distribución**
- Retención por semana del calendario de parciales (no por semana calendario).
- Viralidad: veces que se comparte el reto del día, clics de entrada por enlace compartido y registros que provienen del grupo de Facebook.

---

*Esta auditoría no sustituye asesoría legal ni fiscal. Los puntos de privacidad, difamación y retenciones deben revisarse con un abogado y un contador antes de cobrar.*
