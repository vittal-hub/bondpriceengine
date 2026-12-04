/**
 * Invariant: no invalid input silently produces a valid-looking result.
 * Arbitrary junk thrown at the public entry points must either be rejected with a typed
 * EngineError, or (if it happens to be valid) produce a bond that passes validation.
 * It must never crash with a TypeError or return NaN/Infinity.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bondIssues,
  createBond,
  EngineError,
  LocalDate,
  NULL_CALENDAR,
  priceFromYield,
  yieldFromPrice,
  type BondInput,
} from '../../src/engine/index.js';
import { fixedBond } from '../helpers.js';

const junk = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.double(), // includes NaN, ±Infinity, -0
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.constantFrom('', ' ', '1e400', '-0', '0x10', '1,000', '2025-02-30', '__proto__', 'ACT_365_FIXED', 'FIXED_RATE', '2025-01-15'),
  fc.array(fc.integer(), { maxLength: 2 }),
  fc.object({ maxDepth: 1 }),
);

const fieldNames = [
  'kind', 'id', 'currency', 'faceValue', 'couponRate', 'issueDate', 'maturityDate', 'frequency', 'dayCount',
  'businessDayConvention', 'maturityBusinessDayConvention', 'calendarId', 'endOfMonth', 'stub', 'firstCouponDate',
  'accrualAdjustment', 'redemptionPercent',
] as const;

const validInput: BondInput = {
  kind: 'FIXED_RATE', id: 'ADV', currency: 'INR', faceValue: '100', couponRate: '0.07', issueDate: '2025-01-15',
  maturityDate: '2030-01-15', frequency: 2, dayCount: 'ACT_ACT_ICMA', businessDayConvention: 'FOLLOWING', calendarId: 'NONE',
};

function expectTypedRejectionOrValid(fn: () => unknown): void {
  try {
    fn();
  } catch (error) {
    expect(error, String(error)).toBeInstanceOf(EngineError);
  }
}

describe('adversarial term sheets', () => {
  it('fully random objects are rejected with EngineError, never a crash', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.constantFrom(...fieldNames), junk), (input) => {
        expectTypedRejectionOrValid(() => {
          const bond = createBond(input as unknown as BondInput);
          expect(bondIssues(bond)).toEqual([]);
        });
      }),
      { numRuns: 1000 },
    );
  });

  it('a valid term sheet with one corrupted field is rejected or still valid', () => {
    fc.assert(
      fc.property(fc.constantFrom(...fieldNames), junk, (field, value) => {
        expectTypedRejectionOrValid(() => {
          const bond = createBond({ ...validInput, [field]: value } as unknown as BondInput);
          expect(bondIssues(bond)).toEqual([]);
        });
      }),
      { numRuns: 1000 },
    );
  });
});

describe('adversarial pricing inputs', () => {
  const bond = fixedBond();
  const settle = LocalDate.parse('2026-03-10');

  it('junk yields never produce a non-finite price', () => {
    fc.assert(
      fc.property(junk, (y) => {
        expectTypedRejectionOrValid(() => {
          const v = priceFromYield(bond, settle, y as string, { calendar: NULL_CALENDAR });
          expect(v.dirtyPrice.isFinite()).toBe(true);
          expect(v.dirtyPrice.isPositive()).toBe(true);
        });
      }),
      { numRuns: 500 },
    );
  });

  it('junk prices never produce a non-finite yield', () => {
    fc.assert(
      fc.property(junk, fc.constantFrom('CLEAN', 'DIRTY') as fc.Arbitrary<'CLEAN' | 'DIRTY'>, (price, type) => {
        expectTypedRejectionOrValid(() => {
          const s = yieldFromPrice(bond, settle, price as string, type, { calendar: NULL_CALENDAR });
          expect(s.yield.isFinite()).toBe(true);
          expect(s.yield.greaterThan(-2)).toBe(true);
        });
      }),
      { numRuns: 300 },
    );
  });
});
