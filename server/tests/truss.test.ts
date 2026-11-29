import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// @ts-expect-error -- módulo JS del frontend sin declaraciones de tipos
import { solveTrussFEA, stressMPa } from '../../src/components/sims/trussScene.js';

describe('Armadura: esfuerzo en MPa', () => {
  it('σ = |N| / A con A = 5e-4 m²: 1 kN → 2 MPa (como dice la teoría)', () => {
    assert.equal(stressMPa(1000), 2);
    assert.equal(stressMPa(-20_000), 40);
  });

  it('con la carga por defecto (20 kN puntual en el nodo 2) el esfuerzo máximo es ~35.6 MPa, no 35 555', () => {
    const { forces } = solveTrussFEA([{ node: 2, F: 20 }]);
    const max = stressMPa(Math.max(...forces.map(Math.abs)));
    assert.ok(Math.abs(max - 35.6) < 0.1, `σ_max = ${max}`);
  });
});
