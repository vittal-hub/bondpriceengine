import { describe, expect, it } from 'vitest';
import {
  createMarketSnapshot,
  createZeroCurve,
  curveDiscountFactor,
  EngineError,
  getCurve,
  NULL_CALENDAR,
  priceFromCurve,
  zeroRateAt,
  zSpreadFromPrice,
  type MarketSnapshotInput,
} from '../../src/engine/index.js';
import { d, dec, expectClose, expectEngineError, fixedBond } from '../helpers.js';

const ctx = { calendar: NULL_CALENDAR };
const steepCurve = {
  id: 'INR-TEST',
  currency: 'INR',
  pillars: [
    { tenorYears: '1', zeroRate: '0.06' },
    { tenorYears: '5', zeroRate: '0.07' },
    { tenorYears: '10', zeroRate: '0.075' },
  ],
};
const snapshotInput = (curves = [steepCurve], asOf = '2026-01-15'): MarketSnapshotInput => ({
  id: 'SNAP-TEST',
  asOf,
  source: 'SAMPLE',
  curves,
});

describe('zero curve', () => {
  const curve = createZeroCurve(steepCurve);

  it('interpolates linearly between pillars and is flat outside them', () => {
    expect(zeroRateAt(curve, dec('0.25')).equals('0.06')).toBe(true);
    expect(zeroRateAt(curve, dec(3)).equals('0.065')).toBe(true); // halfway between 6% and 7%
    expect(zeroRateAt(curve, dec('7.5')).equals('0.0725')).toBe(true);
    expect(zeroRateAt(curve, dec(30)).equals('0.075')).toBe(true);
  });

  it('discount factor = exp(−(z + s)·t)', () => {
    expect(curveDiscountFactor(curve, dec(3), dec('0.01')).equals(dec('-0.225').exp())).toBe(true); // (0.065+0.01)·3
    expect(curveDiscountFactor(curve, dec(0)).equals(1)).toBe(true);
  });

  it.each([
    [{ pillars: [] }, 'no pillars'],
    [{ pillars: [{ tenorYears: '5', zeroRate: '0.07' }, { tenorYears: '1', zeroRate: '0.06' }] }, 'decreasing tenors'],
    [{ pillars: [{ tenorYears: '0', zeroRate: '0.07' }] }, 'zero tenor'],
    [{ pillars: [{ tenorYears: '1', zeroRate: '7' }] }, 'percent instead of decimal'],
    [{ pillars: [{ tenorYears: '1', zeroRate: 'abc' }] }, 'junk rate'],
    [{ currency: 'rupee' }, 'bad currency'],
    [{ interpolation: 'CUBIC' }, 'unsupported interpolation'],
  ])('rejects %o (%s)', (override, _reason) => {
    expect(() => createZeroCurve({ ...steepCurve, ...override } as never)).toThrow(EngineError);
  });
});

describe('market snapshot', () => {
  it('never substitutes a missing curve', () => {
    const snapshot = createMarketSnapshot(snapshotInput());
    expectEngineError(() => getCurve(snapshot, 'INR-AAA'), 'MARKET_DATA_MISSING');
  });

  it('rejects duplicate curves and unknown sources', () => {
    expectEngineError(() => createMarketSnapshot(snapshotInput([steepCurve, steepCurve])), 'INVALID_MARKET_DATA');
    expectEngineError(() => createMarketSnapshot({ ...snapshotInput(), source: 'BLOOMBERG' }), 'INVALID_MARKET_DATA');
  });
});

describe('curve pricing', () => {
  const bond = fixedBond({ couponRate: '0.07', issueDate: '2025-01-15', maturityDate: '2031-01-15' });
  const settle = d('2026-03-02');

  it('flat curve: dirty = Σ CF · exp(−r·(tᵢ − t_settle)), computed independently', () => {
    const flat = createMarketSnapshot(snapshotInput([{ ...steepCurve, pillars: [{ tenorYears: '1', zeroRate: '0.068' }] }]));
    const result = priceFromCurve(bond, settle, flat, 'INR-TEST', dec(0), ctx);
    // Future coupons: 2026-07-15, then every 6 months to 2031-01-15 (3.5 each), plus 100 at maturity.
    let expected = dec(0);
    const dates = ['2026-07-15', '2027-01-15', '2027-07-15', '2028-01-15', '2028-07-15', '2029-01-15', '2029-07-15', '2030-01-15', '2030-07-15', '2031-01-15'];
    for (const [i, date] of dates.entries()) {
      const amount = dec('3.5').plus(i === dates.length - 1 ? 100 : 0);
      const years = dec(settle.daysUntil(d(date))).div(365);
      expected = expected.plus(amount.times(dec('-0.068').times(years).exp()));
    }
    expectClose(result.valuation.dirtyAmount, expected, '1e-28');
  });

  it('the equivalent street yield reproduces the curve price', () => {
    const snapshot = createMarketSnapshot(snapshotInput());
    const result = priceFromCurve(bond, settle, snapshot, 'INR-TEST', dec('0.0145'), ctx);
    const curveDirty = result.curveCashFlows.reduce((sum, cf) => sum.plus(cf.presentValue), dec(0));
    expectClose(result.valuation.dirtyAmount, curveDirty, '1e-24');
  });

  it('a wider spread gives a lower price', () => {
    const snapshot = createMarketSnapshot(snapshotInput());
    const tight = priceFromCurve(bond, settle, snapshot, 'INR-TEST', dec('0.005'), ctx).valuation.dirtyPrice;
    const wide = priceFromCurve(bond, settle, snapshot, 'INR-TEST', dec('0.025'), ctx).valuation.dirtyPrice;
    expect(wide.lessThan(tight)).toBe(true);
  });

  it('Z-spread round-trips through the clean price', () => {
    const snapshot = createMarketSnapshot(snapshotInput());
    for (const spread of ['-0.002', '0', '0.0145', '0.08']) {
      const clean = priceFromCurve(bond, settle, snapshot, 'INR-TEST', dec(spread), ctx).valuation.cleanPrice;
      const solved = zSpreadFromPrice(bond, settle, clean, 'CLEAN', snapshot, 'INR-TEST', ctx);
      expectClose(solved.spread, spread, '1e-18');
    }
  });

  it('zero-coupon bond on a curve matches the closed form', () => {
    const zero = fixedBond({ kind: 'ZERO_COUPON', couponRate: undefined, issueDate: '2025-01-15', maturityDate: '2030-01-15' });
    const snapshot = createMarketSnapshot(snapshotInput());
    const result = priceFromCurve(zero, settle, snapshot, 'INR-TEST', dec('0.01'), ctx);
    const curve = getCurve(snapshot, 'INR-TEST');
    const tM = dec(d('2026-01-15').daysUntil(d('2030-01-15'))).div(365);
    const tS = dec(d('2026-01-15').daysUntil(settle)).div(365);
    const expected = dec(100).times(curveDiscountFactor(curve, tM, dec('0.01'))).div(curveDiscountFactor(curve, tS, dec('0.01')));
    expectClose(result.valuation.dirtyAmount, expected, '1e-26');
  });

  it('rejects currency mismatch, settlement before the data date, and absurd spreads', () => {
    const snapshot = createMarketSnapshot(snapshotInput());
    expectEngineError(() => priceFromCurve(fixedBond({ currency: 'USD' }), settle, snapshot, 'INR-TEST', dec(0), ctx), 'MARKET_DATA_MISSING');
    expectEngineError(() => priceFromCurve(bond, d('2026-01-14'), snapshot, 'INR-TEST', dec(0), ctx), 'INVALID_SETTLEMENT');
    expectEngineError(() => priceFromCurve(bond, settle, snapshot, 'INR-TEST', dec(2), ctx), 'INVALID_YIELD');
  });
});
