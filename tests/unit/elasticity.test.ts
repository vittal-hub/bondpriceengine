import { describe, expect, it } from 'vitest';
import {
  arcElasticity,
  clearingPrice,
  createDemandModel,
  demandAt,
  demandYieldSensitivity,
  estimateConstantElasticity,
  parseObservations,
  tCritical975,
} from '../../src/engine/index.js';
import { dec, expectClose, expectEngineError } from '../helpers.js';

describe('arc elasticity', () => {
  it('price 100 → 101, demand 1000 → 970: ε ≈ −3.06 (midpoint formula)', () => {
    const e = arcElasticity(dec(100), dec(1000), dec(101), dec(970));
    expectClose(e, dec(-30).div(985).div(dec(1).div('100.5')), '1e-30');
    expect(e.toFixed(2)).toBe('-3.06');
  });

  it('is symmetric: swapping the two points gives the same answer', () => {
    expectClose(arcElasticity(dec(101), dec(970), dec(100), dec(1000)), arcElasticity(dec(100), dec(1000), dec(101), dec(970)), '1e-30');
  });
});

describe('constant-elasticity estimation (OLS on logs)', () => {
  const truth = createDemandModel('5e9', '-3');
  const prices = ['94', '96', '98', '100', '102', '104', '106'];

  it('recovers ε and A exactly from noiseless data', () => {
    const obs = prices.map((p) => ({ price: dec(p), quantity: demandAt(truth, dec(p)) }));
    const est = estimateConstantElasticity(obs);
    expectClose(est.model.elasticity, -3, '1e-25');
    expectClose(est.model.scale.div('5e9'), 1, '1e-25');
    expectClose(est.rSquared, 1, '1e-25');
    expectClose(est.standardError, 0, '1e-12');
    expect(est.downwardSloping).toBe(true);
  });

  it('with noise: the 95% interval contains the true ε and the standard error is positive', () => {
    // Deterministic ±2% multiplicative noise pattern.
    const noise = ['1.02', '0.98', '1.01', '0.99', '1.015', '0.985', '1.0'];
    const obs = prices.map((p, i) => ({ price: dec(p), quantity: demandAt(truth, dec(p)).times(noise[i]!) }));
    const est = estimateConstantElasticity(obs);
    expect(est.standardError.isPositive()).toBe(true);
    expect(est.confidence95[0].lessThan(-3) && est.confidence95[1].greaterThan(-3)).toBe(true);
    expect(est.rSquared.lessThan(1)).toBe(true);
  });

  it('rejects data it cannot estimate from', () => {
    expectEngineError(() => parseObservations([{ price: 100, quantity: 1 }, { price: 101, quantity: 2 }]), 'INVALID_DEMAND_DATA');
    expectEngineError(() => parseObservations([{ price: 100, quantity: 1 }, { price: 101, quantity: -2 }, { price: 99, quantity: 3 }]), 'INVALID_DEMAND_DATA');
    const flat = parseObservations([{ price: 100, quantity: 1 }, { price: 100, quantity: 2 }, { price: 100, quantity: 3 }]);
    expectEngineError(() => estimateConstantElasticity(flat), 'INVALID_DEMAND_DATA');
  });

  it('flags upward-sloping fitted demand instead of hiding it', () => {
    const obs = parseObservations([{ price: 98, quantity: 900 }, { price: 100, quantity: 1000 }, { price: 102, quantity: 1100 }]);
    expect(estimateConstantElasticity(obs).downwardSloping).toBe(false);
  });
});

describe('clearing price and the link to bond pricing', () => {
  it('demand at the clearing price equals the issue size', () => {
    const model = createDemandModel('5e9', '-3');
    const issueSize = dec('5000');
    const p = clearingPrice(model, issueSize);
    expectClose(demandAt(model, p), issueSize, '1e-24');
    expectClose(p, 100, '1e-28'); // 5e9 · 100^−3 = 5000
  });

  it('requires downward-sloping demand', () => {
    expectEngineError(() => clearingPrice(createDemandModel('10', '0.5'), dec(5)), 'INVALID_DEMAND_DATA');
  });

  it('chain rule: demand yield sensitivity = −ε × modified duration', () => {
    expect(demandYieldSensitivity(dec(-3), dec('2.5')).equals('7.5')).toBe(true);
  });
});

describe('Student-t critical values', () => {
  it('matches standard tables and decreases towards 1.96', () => {
    expect(tCritical975(1)).toBe(12.706);
    expect(tCritical975(30)).toBe(2.042);
    expect(tCritical975(60)).toBeCloseTo(2.0, 10);
    let previous = Infinity;
    for (let df = 1; df <= 2000; df++) {
      const t = tCritical975(df);
      expect(t).toBeLessThanOrEqual(previous);
      expect(t).toBeGreaterThanOrEqual(1.96);
      previous = t;
    }
  });
});
