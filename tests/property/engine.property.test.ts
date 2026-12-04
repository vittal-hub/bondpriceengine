/**
 * Invariants checked on randomly generated bonds. Each property states the mathematical
 * condition under which it holds; it is not asserted beyond that condition.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  Decimal,
  formatValuation,
  getDayCounter,
  prepareBond,
  priceFromYield,
  valueAtYield,
  yieldFromPrice,
} from '../../src/engine/index.js';
import { scenarioArb, yieldArb } from './arbitraries.js';

describe('schedule invariants', () => {
  it('accrual periods are contiguous, strictly increasing and span issue → maturity', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, schedule }) => {
        const flows = schedule.cashFlows;
        expect(flows.length).toBeGreaterThan(0);
        expect(flows[0]!.accrualStart.equals(bond.issueDate)).toBe(true);
        for (let i = 0; i < flows.length; i++) {
          const cf = flows[i]!;
          expect(cf.accrualEnd.isAfter(cf.accrualStart)).toBe(true);
          if (i > 0) expect(cf.accrualStart.equals(flows[i - 1]!.accrualEnd)).toBe(true);
          expect(cf.index).toBe(i);
        }
        const last = flows[flows.length - 1]!;
        const expectedEnd =
          bond.kind === 'FIXED_RATE' && bond.accrualAdjustment === 'ADJUSTED' ? last.paymentDate : bond.maturityDate;
        expect(last.accrualEnd.equals(expectedEnd)).toBe(true);
      }),
    );
  });

  it('principal is repaid exactly once, on the final cash flow, at the redemption amount', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, schedule }) => {
        const withPrincipal = schedule.cashFlows.filter((cf) => !cf.principal.isZero());
        expect(withPrincipal).toHaveLength(1);
        expect(withPrincipal[0]).toBe(schedule.cashFlows[schedule.cashFlows.length - 1]);
        expect(withPrincipal[0]!.principal.equals(bond.faceValue.times(bond.redemptionPercent).div(100))).toBe(true);
      }),
    );
  });

  it('coupons follow the day-count convention: coupon = face × rate × yearFraction, total = coupon + principal', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, schedule }) => {
        const dc = getDayCounter(bond.dayCount);
        for (const cf of schedule.cashFlows) {
          const yf = dc.yearFraction(cf.accrualStart, cf.accrualEnd, cf.reference);
          expect(cf.yearFraction.equals(yf)).toBe(true);
          const expectedCoupon = bond.kind === 'FIXED_RATE' ? bond.faceValue.times(bond.couponRate).times(yf) : new Decimal(0);
          expect(cf.coupon.equals(expectedCoupon)).toBe(true);
          expect(cf.coupon.isNegative()).toBe(false);
          expect(cf.total.equals(cf.coupon.plus(cf.principal))).toBe(true);
        }
      }),
    );
  });

  it('payment dates are business days, obtained by the term-sheet convention', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, calendar, schedule }) => {
        for (const cf of schedule.cashFlows) {
          const noBdc = bond.businessDayConvention === 'UNADJUSTED' && bond.maturityBusinessDayConvention === 'UNADJUSTED';
          if (!noBdc && calendar.id !== 'NONE') {
            const isLast = cf === schedule.cashFlows[schedule.cashFlows.length - 1];
            const convention = isLast ? bond.maturityBusinessDayConvention : bond.businessDayConvention;
            if (convention !== 'UNADJUSTED') expect(calendar.isBusinessDay(cf.paymentDate)).toBe(true);
          }
          // The payment date never comes from thin air: it is an adjustment of a schedule date.
          expect(Math.abs(cf.paymentDate.daysUntil(cf.accrualEnd))).toBeLessThanOrEqual(7);
        }
      }),
    );
  });

  it('the notional grid covers the whole bond life', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, schedule }) => {
        const grid = schedule.grid;
        for (let i = 1; i < grid.length; i++) expect(grid[i]!.isAfter(grid[i - 1]!)).toBe(true);
        expect(grid[0]!.isAfter(bond.issueDate)).toBe(false);
        expect(grid[grid.length - 1]!.isBefore(schedule.cashFlows[schedule.cashFlows.length - 1]!.accrualEnd)).toBe(false);
      }),
    );
  });
});

describe('valuation invariants', () => {
  it('0 <= accrued interest <= current coupon, and 0 exactly on an accrual start date', () => {
    fc.assert(
      fc.property(scenarioArb, ({ bond, calendar, schedule, settlement }) => {
        const prepared = prepareBond(bond, settlement, { calendar, schedule });
        const current = schedule.cashFlows.find((cf) => cf.accrualEnd.equals(prepared.accrued.accrualEnd))!;
        expect(prepared.accrued.amount.isNegative()).toBe(false);
        expect(prepared.accrued.amount.lessThanOrEqualTo(current.coupon)).toBe(true);
        if (settlement.equals(current.accrualStart)) expect(prepared.accrued.amount.isZero()).toBe(true);
      }),
    );
  });

  it('clean + accrued reconciles with dirty: within 1 ulp at full precision, exactly after rounding', () => {
    fc.assert(
      fc.property(scenarioArb, yieldArb, ({ bond, calendar, schedule, settlement }, y) => {
        const v = priceFromYield(bond, settlement, y, { calendar, schedule });
        const gap = v.cleanAmount.plus(v.accruedAmount).minus(v.dirtyAmount).abs();
        expect(gap.lessThanOrEqualTo(v.dirtyAmount.abs().times('1e-32'))).toBe(true);
        const f = formatValuation(v, bond);
        expect(new Decimal(f.cleanPrice).plus(f.accruedInterest).toFixed(6)).toBe(f.dirtyPrice);
      }),
    );
  });

  it('price is strictly decreasing and convex in yield (positive cash flows, y > −f)', () => {
    fc.assert(
      fc.property(scenarioArb, yieldArb, yieldArb, ({ bond, calendar, schedule, settlement }, a, b) => {
        fc.pre(a !== b);
        const [lo, hi] = new Decimal(a).lessThan(b) ? [a, b] : [b, a];
        const prepared = prepareBond(bond, settlement, { calendar, schedule });
        const pLo = valueAtYield(prepared, lo).dirtyAmount;
        const pHi = valueAtYield(prepared, hi).dirtyAmount;
        const mid = new Decimal(lo).plus(hi).div(2);
        const pMid = valueAtYield(prepared, mid).dirtyAmount;
        expect(pLo.greaterThan(pHi)).toBe(true);
        expect(pMid.lessThanOrEqualTo(pLo.plus(pHi).div(2))).toBe(true);
      }),
    );
  });

  it('yield → clean price → yield round-trips to 1e-18', () => {
    fc.assert(
      fc.property(scenarioArb, yieldArb, ({ bond, calendar, schedule, settlement }, y) => {
        const context = { calendar, schedule };
        const clean = priceFromYield(bond, settlement, y, context).cleanPrice;
        fc.pre(clean.plus(priceFromYield(bond, settlement, y, context).accruedInterest).greaterThan(0));
        const solved = yieldFromPrice(bond, settlement, clean, 'CLEAN', context);
        expect(solved.yield.minus(y).abs().lessThanOrEqualTo('1e-18')).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('dirty price never decreases when the coupon rate increases (all else equal)', () => {
    fc.assert(
      fc.property(scenarioArb, yieldArb, fc.integer({ min: 1, max: 500 }), (scenario, y, bumpBp) => {
        const { bond, calendar, settlement } = scenario;
        fc.pre(bond.kind === 'FIXED_RATE');
        if (bond.kind !== 'FIXED_RATE') return;
        const bumped = { ...bond, couponRate: bond.couponRate.plus(bumpBp / 10_000) };
        const base = priceFromYield(bond, settlement, y, { calendar }).dirtyAmount;
        const higher = priceFromYield(bumped, settlement, y, { calendar }).dirtyAmount;
        expect(higher.greaterThanOrEqualTo(base)).toBe(true);
      }),
    );
  });

  it('is deterministic: repeated and cached-schedule valuations are bit-identical', () => {
    const full = { priceDecimals: 32, amountDecimals: 32, yieldDecimals: 32, riskDecimals: 32, factorDecimals: 32 };
    fc.assert(
      fc.property(scenarioArb, yieldArb, ({ bond, calendar, schedule, settlement }, y) => {
        const a = JSON.stringify(formatValuation(priceFromYield(bond, settlement, y, { calendar }), bond, full));
        const b = JSON.stringify(formatValuation(priceFromYield(bond, settlement, y, { calendar, schedule }), bond, full));
        expect(b).toBe(a);
      }),
      { numRuns: 100 },
    );
  });
});
