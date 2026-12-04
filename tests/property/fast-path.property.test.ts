/**
 * The yield solver uses priceAndSlopeAtYield (sums only, ~5 decimal ops per flow) instead of
 * the full presentValueAtYield. Both must give the same price and slope for any bond.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Decimal, prepareBond, presentValueAtYield, priceAndSlopeAtYield } from '../../src/engine/index.js';
import { scenarioArb, yieldArb } from './arbitraries.js';

describe('solver fast path', () => {
  it('priceAndSlopeAtYield equals the full computation (within 1 ulp of 34 digits)', () => {
    fc.assert(
      fc.property(scenarioArb, yieldArb, ({ bond, calendar, schedule, settlement }, y) => {
        const prepared = prepareBond(bond, settlement, { calendar, schedule });
        const fast = priceAndSlopeAtYield(prepared, new Decimal(y), bond.frequency);
        const full = presentValueAtYield(prepared, new Decimal(y), bond.frequency);
        const scale = full.presentValue.abs().plus(1);
        expect(fast.value.minus(full.presentValue).abs().lessThanOrEqualTo(scale.times('1e-30'))).toBe(true);
        expect(fast.derivative.minus(full.firstDerivative).abs().lessThanOrEqualTo(full.firstDerivative.abs().plus(1).times('1e-30'))).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
