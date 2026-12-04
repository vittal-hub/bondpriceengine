import type { LocalDate } from './local-date.js';

/** Coupons per year. Monthly is the finest frequency we support. */
export type CouponFrequency = 1 | 2 | 4 | 12;
export const COUPON_FREQUENCIES: readonly CouponFrequency[] = [1, 2, 4, 12];

/** A half-open interval of calendar dates [start, end). */
export interface Period {
  readonly start: LocalDate;
  readonly end: LocalDate;
}
