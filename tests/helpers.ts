import { expect } from 'vitest';
import { createBond, Decimal, LocalDate, type Bond, type BondInput } from '../src/engine/index.js';

export const d = (iso: string) => LocalDate.parse(iso);
export const dec = (value: string | number) => new Decimal(value);

/** A plain semi-annual 6% ACT/ACT ICMA bond with no calendar; override any field. */
export function fixedBond(overrides: Partial<BondInput> = {}): Bond {
  return createBond({
    kind: 'FIXED_RATE',
    id: 'TEST-BOND',
    currency: 'INR',
    faceValue: '100',
    couponRate: '0.06',
    issueDate: '2025-01-15',
    maturityDate: '2030-01-15',
    frequency: 2,
    dayCount: 'ACT_ACT_ICMA',
    businessDayConvention: 'UNADJUSTED',
    calendarId: 'NONE',
    ...overrides,
  });
}

/** Asserts |actual − expected| <= tolerance using exact decimal arithmetic. */
export function expectClose(actual: Decimal, expected: Decimal | string | number, tolerance: string | number = '1e-28'): void {
  const diff = actual.minus(expected).abs();
  if (diff.greaterThan(tolerance)) {
    expect.fail(`expected ${actual} to be within ${tolerance} of ${new Decimal(expected)} (diff ${diff.toExponential(3)})`);
  }
}

export function expectEngineError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect((error as { name?: string }).name).toBe('EngineError');
    expect((error as { code?: string }).code).toBe(code);
    return;
  }
  expect.fail(`expected EngineError ${code}, but nothing was thrown`);
}
