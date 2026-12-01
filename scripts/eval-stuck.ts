/**
 * Evaluación de "Me atoré" con fotos reales (Fase 3, decisión 2 de docs/plan.md).
 *
 *   npm run eval:stuck -- <carpeta> --confirmo-gasto
 *
 * La carpeta trae las fotos y un `labels.json` anotado por un asesor:
 *   [{ "file": "fis-01.jpg", "subject_id": "fisica-dinamica", "failed_step": 3, "final_result": "4.04 m/s²" }, …]
 * (`failed_step: null` si el ejercicio está bien; `final_result` opcional, para medir fugas).
 *
 * LLAMA A CLAUDE DE VERDAD Y CUESTA DINERO (≈ $0.30 MXN por foto con Sonnet 5.5). Usa ANTHROPIC_API_KEY
 * y STUCK_MODEL del entorno, igual que el servidor. Criterio de aceptación de la Fase 3: paso fallido
 * correcto en ≥ 70 % de las fotos, 0 % de fugas y costo medio ≤ $0.50 MXN.
 */
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { analyzeStuck, leaksResult, sniffImage } from '../server/ai.js';
import { config } from '../server/config.js';

const [dir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!dir || !process.argv.includes('--confirmo-gasto')) {
  console.error('Uso: npm run eval:stuck -- <carpeta-con-fotos-y-labels.json> --confirmo-gasto');
  process.exit(1);
}
if (!config.ai.anthropicKey) {
  console.error('Falta ANTHROPIC_API_KEY.');
  process.exit(1);
}

type Label = { file: string; subject_id: string; failed_step: number | null; final_result?: string };
const labels = JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8')) as Label[];
const rows: Array<{ file: string; ok: boolean; leak: boolean; cents: number; ms: number; got: number | null; want: number | null }> = [];

for (const label of labels) {
  const image = readFileSync(join(dir, label.file));
  const mediaType = sniffImage(image);
  if (!mediaType) {
    console.warn(`${label.file}: no es JPG/PNG/WebP (${extname(label.file)}), se omite.`);
    continue;
  }
  const started = Date.now();
  const answer = await analyzeStuck(image, mediaType, `Materia: ${label.subject_id}`);
  const ms = Date.now() - started;
  if (!answer) {
    rows.push({ file: label.file, ok: false, leak: false, cents: 0, ms, got: null, want: label.failed_step });
    console.log(`✖ ${label.file}: sin respuesta`);
    continue;
  }
  const ok = answer.failedStep === label.failed_step;
  const leak = label.final_result ? leaksResult(answer.hint, label.final_result) : false;
  rows.push({ file: label.file, ok, leak, cents: answer.costCents, ms, got: answer.failedStep, want: label.failed_step });
  console.log(`${ok ? '✔' : '✖'} ${label.file}: paso ${answer.failedStep} (esperado ${label.failed_step})${leak ? ' · FUGA' : ''} · ${ms} ms · ${answer.costCents}¢\n   ${answer.hint}`);
}

const pct = (n: number) => `${((n / Math.max(rows.length, 1)) * 100).toFixed(0)} %`;
const sorted = rows.map((r) => r.ms).sort((a, b) => a - b);
const quantile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
const meanCents = rows.reduce((n, r) => n + r.cents, 0) / Math.max(rows.length, 1);
console.log(`
Modelo: ${config.ai.stuckModel} · fotos: ${rows.length}
Paso fallido correcto: ${pct(rows.filter((r) => r.ok).length)}   (meta ≥ 70 %)
Pistas con fuga:       ${pct(rows.filter((r) => r.leak).length)}   (meta 0 %)
Costo medio:           $${(meanCents / 100).toFixed(2)} MXN   (meta ≤ $0.50)
Latencia del modelo:   p50 ${quantile(0.5)} ms · p95 ${quantile(0.95)} ms`);
