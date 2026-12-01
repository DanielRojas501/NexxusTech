import { SUBJECTS } from './subjects';

// `rand` es Math.random salvo al generar el reto diario, que usa una semilla por fecha.
let rand = Math.random;
const ri = (a, b) => Math.floor(rand() * (b - a + 1)) + a;
const pick = (arr) => arr[ri(0, arr.length - 1)];
const sg = (b) => `${b >= 0 ? '+' : '−'} ${Math.abs(b)}`;

const BANK = [
  { area: 'Matemáticas', subject: 'Cálculo Diferencial', gen: () => { const a = ri(1, 4), b = ri(-5, 5), c = ri(1, 3); return { text: `Si f(x) = ${a}x³ ${sg(b)}x, calcula f′(${c}).`, answer: 3 * a * c * c + b }; } },
  { area: 'Matemáticas', subject: 'Cálculo Integral', gen: () => { const m = ri(1, 6), n = ri(0, 5), b = ri(1, 4); return { text: `Calcula ∫₀^${b} (${m}x + ${n}) dx.`, answer: (m * b * b) / 2 + n * b }; } },
  { area: 'Matemáticas', subject: 'Álgebra Lineal', gen: () => { const [a, b, c, d] = [ri(-5, 9), ri(-5, 9), ri(-5, 9), ri(-5, 9)]; return { text: `Calcula el determinante de [[${a}, ${b}], [${c}, ${d}]].`, answer: a * d - b * c }; } },
  { area: 'Matemáticas', subject: 'Cálculo Vectorial', gen: () => { const A = [ri(-4, 5), ri(-4, 5), ri(-4, 5)], B = [ri(-4, 5), ri(-4, 5), ri(-4, 5)]; return { text: `Calcula A·B para A = (${A.join(', ')}) y B = (${B.join(', ')}).`, answer: A[0] * B[0] + A[1] * B[1] + A[2] * B[2] }; } },
  { area: 'Matemáticas', subject: 'Ecuaciones Diferenciales', gen: () => { const m = pick([0.5, 1, 2, 4]), k = pick([16, 36, 64, 100]); return { text: `Un sistema masa-resorte tiene m = ${m} kg y k = ${k} N/m. Calcula ω₀.`, answer: Math.sqrt(k / m), unit: 'rad/s' }; } },
  { area: 'Matemáticas', subject: 'Probabilidad y Estadística', gen: () => { const n = ri(3, 6), p = pick([0.1, 0.2, 0.3]); return { text: `X ~ Binomial(n = ${n}, p = ${p}). Calcula P(X = 0).`, answer: (1 - p) ** n }; } },
  { area: 'Física', subject: 'Física General / Dinámica', gen: () => { const rpm = pick([120, 180, 240, 300]), r = pick([0.3, 0.5, 0.8]); return { text: `Una hélice de ${r} m de radio gira a ${rpm} RPM. Calcula la velocidad tangencial en la punta.`, answer: ((2 * Math.PI * rpm) / 60) * r, unit: 'm/s' }; } },
  { area: 'Física', subject: 'Física General / Dinámica', gen: () => { const m = ri(2, 10), F = ri(30, 80), mu = pick([0.1, 0.2, 0.25]); /* F > μk·m·g siempre (máx. ≈ 24.5 N) */ return { text: `Un bloque de ${m} kg es jalado con ${F} N sobre una superficie con μk = ${mu} (g = 9.81 m/s²). Calcula su aceleración.`, answer: (F - mu * m * 9.81) / m, unit: 'm/s²' }; } },
  { area: 'Física', subject: 'Física General / Dinámica', gen: () => { const h = pick([5, 10, 20, 45]); return { text: `Se deja caer una piedra desde ${h} m de altura (g = 9.81 m/s², sin fricción del aire). ¿Cuánto tarda en llegar al suelo?`, answer: Math.sqrt((2 * h) / 9.81), unit: 's' }; } },
  { area: 'Física', subject: 'Física General / Dinámica', gen: () => { const a = ri(1, 4), t = ri(3, 10); return { text: `Un auto parte del reposo con aceleración constante de ${a} m/s². ¿Qué distancia recorre en ${t} s?`, answer: 0.5 * a * t * t, unit: 'm' }; } },
  { area: 'Matemáticas', subject: 'Ecuaciones Diferenciales', gen: () => { const k = pick([0.1, 0.2, 0.5]), y0 = pick([50, 100, 200]), t = ri(1, 5); return { text: `Resuelve y′ = −${k}·y con y(0) = ${y0}. Calcula y(${t}).`, answer: y0 * Math.exp(-k * t) }; } },
  { area: 'Matemáticas', subject: 'Ecuaciones Diferenciales', gen: () => { const m = pick([0.5, 1, 2]), k = pick([8, 18, 50]); return { text: `Un sistema masa-resorte sin amortiguamiento tiene m = ${m} kg y k = ${k} N/m. Calcula su periodo de oscilación.`, answer: 2 * Math.PI * Math.sqrt(m / k), unit: 's' }; } },
  { area: 'Matemáticas', subject: 'Ecuaciones Diferenciales', gen: () => { const T0 = pick([80, 90, 100]), k = pick([0.05, 0.1]), t = pick([5, 10, 15]); return { text: `Ley de enfriamiento: T′ = −${k}(T − 20) con T(0) = ${T0} °C (t en minutos). Calcula T(${t}).`, answer: 20 + (T0 - 20) * Math.exp(-k * t), unit: '°C' }; } },
  { area: 'Química/Materiales', subject: 'Química General', gen: () => { const [name, M] = pick([['agua (H₂O, M = 18.02 g/mol)', 18.02], ['cloruro de sodio (NaCl, M = 58.44 g/mol)', 58.44], ['dióxido de carbono (CO₂, M = 44.01 g/mol)', 44.01]]), g = pick([10, 25, 50, 100]); return { text: `¿Cuántos moles hay en ${g} g de ${name}?`, answer: g / M, unit: 'mol' }; } },
  { area: 'Química/Materiales', subject: 'Química General', gen: () => { const n = pick([0.1, 0.25, 0.5]), V = pick([250, 500, 1000]); return { text: `Disuelves ${n} mol de NaCl hasta completar ${V} mL de disolución. Calcula la molaridad.`, answer: n / (V / 1000), unit: 'mol/L' }; } },
  { area: 'Química/Materiales', subject: 'Química General', gen: () => { const C1 = pick([1, 2, 6]), V1 = pick([10, 25, 50]), V2 = pick([100, 250, 500]); return { text: `Diluyes ${V1} mL de una disolución ${C1} M hasta un volumen final de ${V2} mL. Calcula la concentración final.`, answer: (C1 * V1) / V2, unit: 'mol/L' }; } },
  { area: 'Física', subject: 'Electricidad y Magnetismo', gen: () => { const R = pick([1000, 2000, 4700, 10000]), C = pick([0.0001, 0.00022, 0.0005]); return { text: `Calcula la constante de tiempo de un circuito RC con R = ${R} Ω y C = ${C * 1e6} μF.`, answer: R * C, unit: 's' }; } },
  { area: 'Física', subject: 'Termodinámica', gen: () => { const Th = pick([500, 600, 800, 900]), Tc = pick([280, 300, 350]); return { text: `Calcula la eficiencia de Carnot (en %) entre ${Th} K y ${Tc} K.`, answer: (1 - Tc / Th) * 100, unit: '%' }; } },
  { area: 'Química/Materiales', subject: 'Química General', gen: () => { const n = ri(1, 4), T = pick([273, 300, 350]), V = pick([5, 10, 20]); return { text: `Calcula la presión de ${n} mol de gas ideal a ${T} K en ${V} L (R = 0.08206).`, answer: (n * 0.08206 * T) / V, unit: 'atm' }; } },
  { area: 'Administración', subject: 'Ingeniería Económica', gen: () => { const P = pick([5000, 10000, 20000]), i = pick([0.05, 0.08, 0.1]), n = ri(2, 5); return { text: `Invierte $${P} al ${i * 100} % anual compuesto durante ${n} años. Calcula el valor futuro.`, answer: P * (1 + i) ** n, unit: '$' }; } },
];

/** Solo los generadores de las materias de lanzamiento (examen y reto del día). */
const LAUNCH_BANK = BANK.filter((b) => SUBJECTS.some((s) => s.name === b.subject));

// PRNG mulberry32: misma semilla → mismos números en todos los dispositivos.
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Reto del día: el mismo problema para todo el Tec en una fecha (YYYY-MM-DD de Saltillo). */
export function buildDailyChallenge(day) {
  rand = seeded([...day].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261));
  try {
    const b = LAUNCH_BANK[ri(0, LAUNCH_BANK.length - 1)];
    return { day, area: b.area, subject: b.subject, ...b.gen() };
  } finally {
    rand = Math.random;
  }
}

/**
 * Simulacro de UNA materia: recorre sus generadores en orden aleatorio, con valores nuevos en cada
 * vuelta, y vuelve a sortear (hasta 20 veces) un enunciado que ya salió en el mismo examen.
 */
export function buildExam(count, subject) {
  const pool = LAUNCH_BANK.filter((b) => b.subject === subject);
  const order = [...(pool.length ? pool : LAUNCH_BANK)].sort(() => Math.random() - 0.5);
  const seen = new Set();
  return Array.from({ length: count }, (_, i) => {
    const b = order[i % order.length];
    let q = b.gen();
    for (let tries = 0; seen.has(q.text) && tries < 20; tries += 1) q = b.gen();
    seen.add(q.text);
    return { id: i, area: b.area, subject: b.subject, unit: '', ...q };
  });
}