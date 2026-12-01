/** Fase 4: planFor y quotaFor son el único lugar donde se decide el acceso. Sin base ni Stripe. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planFor, quotaFor, semesterEnd, type PlanPurchase } from '../entitlements.js';

const NOW = Date.parse('2026-11-29T18:00:00Z');
const day = 864e5;
const at = (offsetDays: number) => new Date(NOW + offsetDays * day).toISOString();
const noTrial = { trial_ends_at: null };
const purchase = (extra: Partial<PlanPurchase>): PlanPurchase => ({
  kind: 'pass', subject_id: 'quimica-general', status: 'active', starts_at: at(-1), ends_at: at(13), ...extra,
});

describe('planFor', () => {
  const cases: Array<[string, Parameters<typeof planFor>, ReturnType<typeof planFor>]> = [
    ['sin nada: free', [noTrial, [], 'fisica-dinamica', NOW], 'free'],
    ['trial vigente', [{ trial_ends_at: at(3) }, [], 'fisica-dinamica', NOW], 'trial'],
    ['trial vencido (día 15)', [{ trial_ends_at: at(-0.001) }, [], 'fisica-dinamica', NOW], 'free'],
    ['pase en su materia', [noTrial, [purchase({})], 'quimica-general', NOW], 'pass'],
    ['pase de otra materia no cuenta', [noTrial, [purchase({})], 'fisica-dinamica', NOW], 'free'],
    ['pase vencido', [noTrial, [purchase({ ends_at: at(-0.001) })], 'quimica-general', NOW], 'free'],
    ['pase reembolsado', [noTrial, [purchase({ status: 'refunded' })], 'quimica-general', NOW], 'free'],
    ['pase en disputa', [noTrial, [purchase({ status: 'disputed' })], 'quimica-general', NOW], 'free'],
    ['pase en pago (SPEI pendiente)', [noTrial, [purchase({ status: 'awaiting_payment' })], 'quimica-general', NOW], 'free'],
    ['semestral vigente cubre todas', [noTrial, [purchase({ kind: 'semester', subject_id: null, ends_at: at(60) })], 'ecuaciones-diferenciales', NOW], 'premium'],
    ['semestral vencido', [noTrial, [purchase({ kind: 'semester', subject_id: null, ends_at: at(-1) })], 'fisica-dinamica', NOW], 'free'],
    ['semestral gana al pase', [noTrial, [purchase({}), purchase({ kind: 'semester', subject_id: null })], 'quimica-general', NOW], 'premium'],
    ['pase gana al trial', [{ trial_ends_at: at(3) }, [purchase({})], 'quimica-general', NOW], 'pass'],
    ['sin materia (texto): cualquier pase', [noTrial, [purchase({})], null, NOW], 'pass'],
  ];
  for (const [name, args, expected] of cases) it(name, () => assert.equal(planFor(...args), expected));
});

describe('quotaFor', () => {
  it('cuotas por plan (decisión 2): gratis 3, pase 15, trial y premium 20 fotos al día', () => {
    assert.equal(quotaFor('free').photos, 3);
    assert.equal(quotaFor('pass').photos, 15);
    assert.equal(quotaFor('trial').photos, 20);
    assert.deepEqual(quotaFor('trial'), quotaFor('premium'));
    assert.ok(quotaFor('free').texts < quotaFor('pass').texts);
  });
});

describe('semesterEnd', () => {
  it('toma la siguiente fecha de fin que aún no pasa, al final del día en Saltillo', () => {
    const end = semesterEnd(['2027-06-20', '2026-12-18', '2026-01-10'], NOW);
    assert.equal(end?.toISOString(), '2026-12-19T05:59:59.000Z');
    assert.equal(semesterEnd(['2026-01-10'], NOW), null);
    assert.equal(semesterEnd([], NOW), null);
  });
});
