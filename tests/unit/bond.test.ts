import { describe, expect, it } from 'vitest';
import { createBond, EngineError, type BondInput } from '../../src/engine/index.js';
import { expectEngineError, fixedBond } from '../helpers.js';

const valid: BondInput = {
  kind: 'FIXED_RATE',
  id: 'INR-8.5-2030',
  currency: 'INR',
  faceValue: '1000',
  couponRate: '0.085',
  issueDate: '2025-01-15',
  maturityDate: '2030-01-15',
  frequency: 2,
  dayCount: 'ACT_ACT_ICMA',
  businessDayConvention: 'FOLLOWING',
  calendarId: 'WEEKENDS_ONLY',
};

function issuesOf(input: unknown): string[] {
  try {
    createBond(input as BondInput);
  } catch (error) {
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('INVALID_TERM_SHEET');
    return ((error as EngineError).details.issues as { field: string }[]).map((i) => i.field);
  }
  return [];
}

describe('createBond', () => {
  it('applies documented defaults for optional fields', () => {
    const bond = createBond(valid);
    expect(bond.kind).toBe('FIXED_RATE');
    if (bond.kind !== 'FIXED_RATE') return;
    expect(bond.stub).toBe('SHORT_FRONT');
    expect(bond.endOfMonth).toBe(false);
    expect(bond.accrualAdjustment).toBe('UNADJUSTED');
    expect(bond.redemptionPercent.equals(100)).toBe(true);
    expect(bond.maturityBusinessDayConvention).toBe('FOLLOWING');
    expect(Object.isFrozen(bond)).toBe(true);
  });

  it('reports every problem at once', () => {
    const fields = issuesOf({ ...valid, faceValue: '-5', dayCount: 'ACT/365', frequency: 3, couponRate: 'abc' });
    expect(fields).toEqual(expect.arrayContaining(['dayCount', 'frequency', 'couponRate']));
  });

  it.each([
    [{ faceValue: '0' }, 'faceValue'],
    [{ faceValue: 'NaN' }, 'faceValue'],
    [{ faceValue: Number.POSITIVE_INFINITY }, 'faceValue'],
    [{ couponRate: '-0.01' }, 'couponRate'],
    [{ couponRate: '8.5' }, 'couponRate'], // percent instead of decimal
    [{ maturityDate: '2025-01-15' }, 'maturityDate'],
    [{ maturityDate: '2024-06-01' }, 'maturityDate'],
    [{ maturityDate: '2126-01-16' }, 'maturityDate'], // > 100 years
    [{ currency: 'inr' }, 'currency'],
    [{ redemptionPercent: '0' }, 'redemptionPercent'],
    [{ businessDayConvention: 'NEAREST' }, 'businessDayConvention'],
    [{ stub: 'MIDDLE' }, 'stub'],
    [{ stub: 'SHORT_BACK', firstCouponDate: '2025-07-15' }, 'firstCouponDate'],
    [{ firstCouponDate: '2031-01-15' }, 'firstCouponDate'],
    [{ id: '' }, 'id'],
    [{ calendarId: undefined }, 'calendarId'],
    [{ endOfMonth: 'yes' }, 'endOfMonth'],
  ])('rejects %o', (override, field) => {
    expect(issuesOf({ ...valid, ...override })).toContain(field);
  });

  it('requires a coupon rate for fixed-rate bonds and forbids one for zero-coupon bonds', () => {
    expect(issuesOf({ ...valid, couponRate: undefined })).toContain('couponRate');
    expect(issuesOf({ ...valid, kind: 'ZERO_COUPON', couponRate: '0.05' })).toContain('couponRate');
    expect(createBond({ ...valid, kind: 'ZERO_COUPON', couponRate: undefined }).kind).toBe('ZERO_COUPON');
  });

  it('rejects non-object input instead of crashing', () => {
    expectEngineError(() => createBond(null as unknown as BondInput), 'INVALID_TERM_SHEET');
    expectEngineError(() => createBond('bond' as unknown as BondInput), 'INVALID_TERM_SHEET');
  });

  it('accepts zero coupon rate on a fixed-rate bond', () => {
    expect(fixedBond({ couponRate: '0' }).kind).toBe('FIXED_RATE');
  });
});
