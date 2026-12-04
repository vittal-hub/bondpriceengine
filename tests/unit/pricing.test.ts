import { describe, expect, it } from 'vitest';
import {
  Decimal,
  formatValuation,
  NULL_CALENDAR,
  prepareBond,
  priceFromYield,
  valueAtYield,
  yieldFromPrice,
} from '../../src/engine/index.js';
import { d, dec, expectClose, expectEngineError, fixedBond } from '../helpers.js';

const ctx = { calendar: NULL_CALENDAR };

describe('textbook bond: 3 years, 8% annual coupon, 10% yield, priced on a coupon date', () => {
  const bond = fixedBond({ couponRate: '0.08', frequency: 1, issueDate: '2023-01-15', maturityDate: '2026-01-15' });
  const v = priceFromYield(bond, d('2023-01-15'), '0.10', ctx);

  // Computed independently of the engine: 8/1.1 + 8/1.1² + 108/1.1³
  const pv = [dec(8).div(1.1), dec(8).div(dec(1.1).pow(2)), dec(108).div(dec(1.1).pow(3))];
  const price = pv[0]!.plus(pv[1]!).plus(pv[2]!);

  it('dirty price = 95.0263 (exactly the sum of discounted cash flows)', () => {
    expectClose(v.dirtyPrice, price);
    expect(v.dirtyPrice.toFixed(4)).toBe('95.0263');
  });

  it('no accrued interest on a coupon date, so clean = dirty', () => {
    expect(v.accruedInterest.isZero()).toBe(true);
    expect(v.cleanPrice.equals(v.dirtyPrice)).toBe(true);
  });

  it('Macaulay duration 2.7774 years and modified duration 2.5249', () => {
    const macaulay = pv[0]!.plus(pv[1]!.times(2)).plus(pv[2]!.times(3)).div(price);
    expectClose(v.risk.macaulayDuration, macaulay);
    expectClose(v.risk.modifiedDuration, macaulay.div(1.1));
    expect(v.risk.macaulayDuration.toFixed(4)).toBe('2.7774');
  });

  it('convexity and DV01 agree with finite differences of the price', () => {
    const h = dec('1e-6');
    const up = priceFromYield(bond, d('2023-01-15'), dec('0.10').plus(h), ctx).dirtyPrice;
    const down = priceFromYield(bond, d('2023-01-15'), dec('0.10').minus(h), ctx).dirtyPrice;
    const secondDiff = up.plus(down).minus(v.dirtyPrice.times(2)).div(h.pow(2)).div(v.dirtyPrice);
    expectClose(v.risk.convexity, secondDiff, '1e-6');
    const dv01 = down.minus(up).div(h.times(2)).times('0.0001');
    expectClose(v.risk.dv01, dv01, '1e-12');
  });
});

describe('accrued interest: 8% semi-annual, last coupon 1 Jan, settlement 1 Apr (90 actual days)', () => {
  const settle = d('2025-04-01');
  const accrued = (dayCount: string) =>
    priceFromYield(
      fixedBond({ dayCount, couponRate: '0.08', issueDate: '2025-01-01', maturityDate: '2030-01-01' }),
      settle,
      '0.08',
      ctx,
    ).accruedInterest;

  it('30/360: 90/360 × 8 = 2.0000', () => expect(accrued('THIRTY_360_BOND_BASIS').equals(2)).toBe(true));
  it('ACT/365F: 90/365 × 8 = 1.9726', () => expect(accrued('ACT_365_FIXED').equals(dec(8).times(90).div(365))).toBe(true));
  // Engine computes 8 × 90/362, which equals 4 × 90/181 but rounds at the 34th digit differently.
  it('ACT/ACT ICMA: 90/181 × 4 = 1.9890', () => expectClose(accrued('ACT_ACT_ICMA'), dec(4).times(90).div(181), '1e-30'));
});

describe('settlement edge cases', () => {
  const bond = fixedBond({ issueDate: '2025-01-15', maturityDate: '2027-01-15' });

  it('on a coupon date the coupon belongs to the seller and accrued interest restarts at zero', () => {
    const prepared = prepareBond(bond, d('2025-07-15'), ctx);
    expect(prepared.accrued.amount.isZero()).toBe(true);
    expect(prepared.futureFlows[0]!.accrualEnd.toString()).toBe('2026-01-15');
    expect(prepared.futureFlows).toHaveLength(3);
  });

  it('one day before a coupon date, accrued interest is almost the full coupon', () => {
    const v = priceFromYield(bond, d('2025-07-14'), '0.06', ctx);
    expect(v.accruedInterest.equals(dec(3).times(180).div(181))).toBe(true);
  });

  it('on the issue date accrued interest is zero', () => {
    expect(priceFromYield(bond, d('2025-01-15'), '0.06', ctx).accruedInterest.isZero()).toBe(true);
  });

  it.each(['2025-01-14', '2027-01-15', '2027-06-01'])('rejects settlement %s outside the bond life', (date) => {
    expectEngineError(() => priceFromYield(bond, d(date), '0.06', ctx), 'INVALID_SETTLEMENT');
  });
});

describe('pricing identities', () => {
  it('a bond whose coupon equals its yield prices at exactly par on a coupon date', () => {
    for (const frequency of [1, 2, 4, 12] as const) {
      const bond = fixedBond({ frequency, couponRate: '0.0725', issueDate: '2025-01-31', maturityDate: '2035-01-31' });
      const v = priceFromYield(bond, d('2027-01-31'), '0.0725', ctx);
      expectClose(v.cleanPrice, 100, '1e-25');
    }
  });

  it('zero-coupon bond matches the closed form 100 / (1 + y/2)^n', () => {
    const bond = fixedBond({ kind: 'ZERO_COUPON', couponRate: undefined, issueDate: '2025-01-15', maturityDate: '2030-01-15' });
    const v = priceFromYield(bond, d('2026-04-01'), '0.07', ctx);
    // Settlement is 76 days into the 181-day period 2026-01-15 → 2026-07-15 (grid index 2);
    // maturity is grid index 10, so n = 10 − (2 + 76/181) periods.
    const n = dec(8).minus(dec(76).div(181));
    expectClose(v.dirtyPrice, dec(100).div(dec('1.035').pow(n)), '1e-28');
    expect(v.accruedInterest.isZero()).toBe(true);
  });

  it('supports negative yields as long as 1 + y/f > 0', () => {
    const bond = fixedBond();
    const v = priceFromYield(bond, d('2026-03-10'), '-0.005', ctx);
    expect(v.dirtyPrice.greaterThan(100)).toBe(true);
    expectEngineError(() => priceFromYield(bond, d('2026-03-10'), '-2', ctx), 'INVALID_YIELD');
    expectEngineError(() => priceFromYield(bond, d('2026-03-10'), 'abc', ctx), 'INVALID_NUMBER');
  });

  it('identical inputs give bit-identical outputs, with or without a cached schedule', () => {
    const bond = fixedBond({ stub: 'LONG_FRONT', issueDate: '2025-03-03' });
    const a = JSON.stringify(formatValuation(priceFromYield(bond, d('2026-02-11'), '0.0731', ctx), bond, {
      priceDecimals: 30, amountDecimals: 30, yieldDecimals: 30, riskDecimals: 30, factorDecimals: 30,
    }));
    for (let i = 0; i < 20; i++) {
      const prepared = prepareBond(bond, d('2026-02-11'), ctx);
      const b = JSON.stringify(formatValuation(valueAtYield(prepared, '0.0731'), bond, {
        priceDecimals: 30, amountDecimals: 30, yieldDecimals: 30, riskDecimals: 30, factorDecimals: 30,
      }));
      expect(b).toBe(a);
    }
  });
});

describe('yield to maturity', () => {
  const bond = fixedBond({ issueDate: '2025-01-15', maturityDate: '2035-01-15', couponRate: '0.07' });
  const settle = d('2026-11-03');

  it.each(['-0.004', '0', '0.0001', '0.0685', '0.25', '1.5'])('round-trips yield %s through the clean price', (y) => {
    const clean = priceFromYield(bond, settle, y, ctx).cleanPrice;
    const solved = yieldFromPrice(bond, settle, clean, 'CLEAN', ctx);
    expectClose(solved.yield, y, '1e-20');
    expect(solved.iterations).toBeLessThan(20);
  });

  it('clean and dirty quotes give the same yield', () => {
    const v = priceFromYield(bond, settle, '0.071', ctx);
    const fromClean = yieldFromPrice(bond, settle, v.cleanPrice, 'CLEAN', ctx).yield;
    const fromDirty = yieldFromPrice(bond, settle, v.dirtyPrice, 'DIRTY', ctx).yield;
    expectClose(fromClean, fromDirty, '1e-20');
  });

  it('handles extreme but valid prices', () => {
    const veryHigh = yieldFromPrice(bond, settle, '400', 'CLEAN', ctx);
    expect(veryHigh.yield.greaterThan(-2)).toBe(true);
    expect(veryHigh.yield.isNegative()).toBe(true);
    const veryLow = yieldFromPrice(bond, settle, '1', 'CLEAN', ctx);
    expect(veryLow.yield.greaterThan(1)).toBe(true);
  });

  it('rejects impossible prices', () => {
    expectEngineError(() => yieldFromPrice(bond, settle, '0', 'CLEAN', ctx), 'INVALID_PRICE');
    expectEngineError(() => yieldFromPrice(bond, settle, '-1', 'DIRTY', ctx), 'INVALID_PRICE');
    expectEngineError(() => yieldFromPrice(bond, settle, '1e-30', 'DIRTY', ctx), 'SOLVER_FAILED');
    // A clean price so negative that clean + accrued <= 0 cannot be produced by any yield.
    expectEngineError(() => yieldFromPrice(bond, d('2026-12-31'), 'NaN', 'CLEAN', ctx), 'INVALID_NUMBER');
  });
});

describe('output rounding', () => {
  it('displayed dirty price is exactly displayed clean + displayed accrued', () => {
    const bond = fixedBond({ couponRate: '0.0789', faceValue: '1000000' });
    for (const y of ['0.0612345', '0.07', '0.0999999']) {
      const f = formatValuation(priceFromYield(bond, d('2026-05-07'), y, ctx), bond);
      expect(new Decimal(f.cleanPrice).plus(f.accruedInterest).toFixed(6)).toBe(f.dirtyPrice);
      expect(new Decimal(f.cleanAmount).plus(f.accruedAmount).toFixed(2)).toBe(f.dirtyAmount);
      expect(f.cleanPrice).toMatch(/^\d+\.\d{6}$/);
    }
  });
});
