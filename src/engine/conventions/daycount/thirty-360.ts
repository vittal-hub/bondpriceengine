/**
 * 30/360 family: pretend every month has 30 days and every year 360.
 *
 *   days = 360·(Y2 − Y1) + 30·(M2 − M1) + (D2 − D1)
 *
 * The variants differ only in how D1 and D2 are adjusted, and the differences matter:
 * 15 Jan → 31 Mar is 76 days under Bond Basis (D2 stays 31 because D1 is not 30) but
 * 75 days under 30E/360 (D2 always capped at 30).
 * We name each variant explicitly; there is no generic "30/360" in this engine.
 */
import { Decimal } from '../../core/decimal.js';
import type { LocalDate } from '../../core/local-date.js';
import { assertOrdered, type DayCounter } from './types.js';

function thirty360Days(start: LocalDate, end: LocalDate, adjustD2: (d1: number, d2: number) => number): number {
  assertOrdered(start, end);
  const d1 = start.day === 31 ? 30 : start.day;
  const d2 = adjustD2(d1, end.day);
  return 360 * (end.year - start.year) + 30 * (end.month - start.month) + (d2 - d1);
}

/**
 * 30/360 Bond Basis (ISDA 2006 §4.16(f)), a.k.a. 30/360 US without the SIA February rules.
 * D1: 31 → 30. D2: 31 → 30 only if (adjusted) D1 is 30.
 */
function bondBasisDays(start: LocalDate, end: LocalDate): number {
  return thirty360Days(start, end, (d1, d2) => (d2 === 31 && d1 === 30 ? 30 : d2));
}

/** 30E/360, Eurobond Basis (ISDA 2006 §4.16(g)). D1: 31 → 30. D2: 31 → 30 unconditionally. */
function eurobondDays(start: LocalDate, end: LocalDate): number {
  return thirty360Days(start, end, (_d1, d2) => (d2 === 31 ? 30 : d2));
}

export const thirty360BondBasis: DayCounter = Object.freeze({
  id: 'THIRTY_360_BOND_BASIS',
  description: '30/360 Bond Basis (ISDA 2006 4.16(f)); no end-of-February adjustment',
  dayCount: bondBasisDays,
  yearFraction: (start: LocalDate, end: LocalDate) => new Decimal(bondBasisDays(start, end)).div(360),
});

export const thirtyE360: DayCounter = Object.freeze({
  id: 'THIRTY_E_360',
  description: '30E/360 Eurobond Basis (ISDA 2006 4.16(g))',
  dayCount: eurobondDays,
  yearFraction: (start: LocalDate, end: LocalDate) => new Decimal(eurobondDays(start, end)).div(360),
});
