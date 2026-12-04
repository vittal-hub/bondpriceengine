/**
 * Bond term sheets.
 *
 * `Bond` is the validated, strongly-typed form used by the engine (Decimal amounts,
 * LocalDate dates). `BondInput` is the plain, serialisable form that arrives from JSON.
 * `createBond` is the only door between the two, so every bond the engine prices has
 * passed the same validation.
 *
 * Convention fields (day count, frequency, business-day rule, calendar) are REQUIRED:
 * silently defaulting them would produce a valid-looking but wrong price. Only fields
 * with a near-universal market default are optional, and the resolved value is echoed
 * back in every pricing result.
 */
import { Decimal, toDecimal, type DecimalInput } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import { LocalDate } from '../core/local-date.js';
import { COUPON_FREQUENCIES, type CouponFrequency } from '../core/types.js';
import { isBusinessDayConvention, type BusinessDayConvention } from '../conventions/business-day.js';
import { isDayCountId } from '../conventions/daycount/registry.js';
import type { DayCountId } from '../conventions/daycount/types.js';

export const STUB_TYPES = ['SHORT_FRONT', 'LONG_FRONT', 'SHORT_BACK', 'LONG_BACK'] as const;
export type StubType = (typeof STUB_TYPES)[number];

/**
 * UNADJUSTED: interest accrues between the scheduled dates; only the payment moves to a
 * business day (standard for bonds). ADJUSTED: accrual periods end on the adjusted dates.
 */
export const ACCRUAL_ADJUSTMENTS = ['UNADJUSTED', 'ADJUSTED'] as const;
export type AccrualAdjustment = (typeof ACCRUAL_ADJUSTMENTS)[number];

/** Longest tenor we accept. Bounds every schedule loop (100y monthly = 1,200 periods). */
export const MAX_TENOR_YEARS = 100;
const MAX_FACE_VALUE = new Decimal('1e15');

interface BondBase {
  readonly id: string;
  /** ISO 4217 code, e.g. INR. */
  readonly currency: string;
  readonly faceValue: Decimal;
  readonly issueDate: LocalDate;
  readonly maturityDate: LocalDate;
  /** Coupon frequency. For zero-coupon bonds: the yield compounding frequency. */
  readonly frequency: CouponFrequency;
  readonly dayCount: DayCountId;
  readonly businessDayConvention: BusinessDayConvention;
  /** Some markets move a maturity on a holiday differently from coupons (e.g. SEBI: preceding). */
  readonly maturityBusinessDayConvention: BusinessDayConvention;
  readonly calendarId: string;
  /** If maturity (or issue, for back stubs) is a month end, keep every coupon date on month ends. */
  readonly endOfMonth: boolean;
  /** Redemption as % of face; 100 = redeemed at par. */
  readonly redemptionPercent: Decimal;
}

export interface FixedRateBond extends BondBase {
  readonly kind: 'FIXED_RATE';
  /** Annual coupon rate as a decimal: 0.085 = 8.5%. */
  readonly couponRate: Decimal;
  readonly stub: StubType;
  /** Explicit first coupon date (front stubs only). Must lie on the regular grid from maturity. */
  readonly firstCouponDate: LocalDate | null;
  readonly accrualAdjustment: AccrualAdjustment;
}

export interface ZeroCouponBond extends BondBase {
  readonly kind: 'ZERO_COUPON';
}

export type Bond = FixedRateBond | ZeroCouponBond;

/** JSON-friendly term sheet. Dates are 'YYYY-MM-DD'; decimals may be strings (preferred) or numbers. */
export interface BondInput {
  kind: 'FIXED_RATE' | 'ZERO_COUPON';
  id: string;
  currency: string;
  faceValue: DecimalInput;
  couponRate?: DecimalInput;
  issueDate: string;
  maturityDate: string;
  frequency: number;
  dayCount: string;
  businessDayConvention: string;
  maturityBusinessDayConvention?: string;
  calendarId: string;
  endOfMonth?: boolean;
  stub?: string;
  firstCouponDate?: string | null;
  accrualAdjustment?: string;
  redemptionPercent?: DecimalInput;
}

export interface TermSheetIssue {
  readonly field: string;
  readonly message: string;
}

function invalidTermSheet(bondId: string, issues: TermSheetIssue[]): EngineError {
  return new EngineError(
    'INVALID_TERM_SHEET',
    `Invalid term sheet '${bondId}': ${issues.map((i) => `${i.field}: ${i.message}`).join('; ')}`,
    { bondId, issues },
  );
}

/** Parses and validates a JSON term sheet. Reports every problem at once, not just the first. */
export function createBond(input: BondInput): Bond {
  if (typeof input !== 'object' || input === null) {
    throw invalidTermSheet('<unknown>', [{ field: '(root)', message: 'term sheet must be an object' }]);
  }
  const issues: TermSheetIssue[] = [];
  const parse = <T>(field: string, fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (error) {
      issues.push({ field, message: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
  };
  const oneOf = <T extends string>(field: string, value: string, allowed: readonly T[]): T | undefined =>
    parse(field, () => {
      if (!(allowed as readonly string[]).includes(value)) {
        throw new Error(`'${value}' is not one of ${allowed.join(', ')}`);
      }
      return value as T;
    });

  // The engine is usable from plain JavaScript, so it cannot trust static types.
  const requireString = (field: string, value: unknown): string | undefined =>
    parse(field, () => {
      if (typeof value !== 'string') throw new Error('must be a string');
      return value;
    });
  const id = requireString('id', input.id);
  const currency = requireString('currency', input.currency);
  const calendarId = requireString('calendarId', input.calendarId);
  const endOfMonth = parse('endOfMonth', () => {
    if (input.endOfMonth !== undefined && typeof input.endOfMonth !== 'boolean') throw new Error('must be a boolean');
    return input.endOfMonth ?? false;
  });

  const kind = oneOf('kind', String(input.kind), ['FIXED_RATE', 'ZERO_COUPON'] as const);
  const faceValue = parse('faceValue', () => toDecimal(input.faceValue, 'faceValue'));
  const issueDate = parse('issueDate', () => LocalDate.parse(String(input.issueDate)));
  const maturityDate = parse('maturityDate', () => LocalDate.parse(String(input.maturityDate)));
  const frequency = parse('frequency', () => {
    if (!COUPON_FREQUENCIES.includes(input.frequency as CouponFrequency)) {
      throw new Error(`must be one of ${COUPON_FREQUENCIES.join(', ')}`);
    }
    return input.frequency as CouponFrequency;
  });
  const dayCount = parse('dayCount', () => {
    const value = String(input.dayCount);
    if (!isDayCountId(value)) throw new Error(`unsupported day-count convention '${value}'`);
    return value;
  });
  const bdc = parse('businessDayConvention', () => {
    const value = String(input.businessDayConvention);
    if (!isBusinessDayConvention(value)) throw new Error(`unsupported business-day convention '${value}'`);
    return value;
  });
  const maturityBdc = parse('maturityBusinessDayConvention', () => {
    const value = String(input.maturityBusinessDayConvention ?? input.businessDayConvention);
    if (!isBusinessDayConvention(value)) throw new Error(`unsupported business-day convention '${value}'`);
    return value;
  });
  const redemptionPercent = parse('redemptionPercent', () =>
    toDecimal(input.redemptionPercent ?? 100, 'redemptionPercent'),
  );

  let couponRate: Decimal | undefined;
  let stub: StubType | undefined;
  let firstCouponDate: LocalDate | null | undefined = null;
  let accrualAdjustment: AccrualAdjustment | undefined;
  if (kind === 'FIXED_RATE') {
    couponRate = parse('couponRate', () => {
      if (input.couponRate === undefined) throw new Error('is required for FIXED_RATE bonds');
      return toDecimal(input.couponRate, 'couponRate');
    });
    stub = oneOf('stub', String(input.stub ?? 'SHORT_FRONT'), STUB_TYPES);
    firstCouponDate = parse('firstCouponDate', () =>
      input.firstCouponDate ? LocalDate.parse(String(input.firstCouponDate)) : null,
    );
    accrualAdjustment = oneOf('accrualAdjustment', String(input.accrualAdjustment ?? 'UNADJUSTED'), ACCRUAL_ADJUSTMENTS);
  } else if (kind === 'ZERO_COUPON') {
    parse('couponRate', () => {
      if (input.couponRate !== undefined && !toDecimal(input.couponRate, 'couponRate').isZero()) {
        throw new Error('must be omitted or zero for ZERO_COUPON bonds');
      }
    });
  }

  if (issues.length > 0) throw invalidTermSheet(id || '<unknown>', issues);

  const base = {
    id: id!,
    currency: currency!,
    faceValue: faceValue!,
    issueDate: issueDate!,
    maturityDate: maturityDate!,
    frequency: frequency!,
    dayCount: dayCount!,
    businessDayConvention: bdc!,
    maturityBusinessDayConvention: maturityBdc!,
    calendarId: calendarId!,
    endOfMonth: endOfMonth!,
    redemptionPercent: redemptionPercent!,
  };
  const bond: Bond =
    kind === 'FIXED_RATE'
      ? {
          ...base,
          kind,
          couponRate: couponRate!,
          stub: stub!,
          firstCouponDate: firstCouponDate ?? null,
          accrualAdjustment: accrualAdjustment!,
        }
      : { ...base, kind: 'ZERO_COUPON' };

  assertValidBond(bond);
  return Object.freeze(bond);
}

/** Cross-field business rules. Returns every violation found. */
export function bondIssues(bond: Bond): TermSheetIssue[] {
  const issues: TermSheetIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, message });

  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(bond.id)) {
    add('id', 'must be 1-64 characters of letters, digits, . _ : -');
  }
  if (!/^[A-Z]{3}$/.test(bond.currency)) add('currency', 'must be a 3-letter ISO 4217 code');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(bond.calendarId)) add('calendarId', 'must be a non-empty identifier');
  if (bond.faceValue.lessThanOrEqualTo(0)) add('faceValue', 'must be positive');
  if (bond.faceValue.greaterThan(MAX_FACE_VALUE)) add('faceValue', `must not exceed ${MAX_FACE_VALUE}`);
  if (bond.redemptionPercent.lessThanOrEqualTo(0) || bond.redemptionPercent.greaterThan(1000)) {
    add('redemptionPercent', 'must be in (0, 1000]');
  }
  if (!bond.maturityDate.isAfter(bond.issueDate)) {
    add('maturityDate', `must be after issueDate (${bond.issueDate})`);
  } else if (bond.maturityDate.isAfter(bond.issueDate.plusMonths(12 * MAX_TENOR_YEARS))) {
    add('maturityDate', `tenor must not exceed ${MAX_TENOR_YEARS} years`);
  }

  if (bond.kind === 'FIXED_RATE') {
    if (bond.couponRate.isNegative()) add('couponRate', 'must not be negative');
    if (bond.couponRate.greaterThan(1)) add('couponRate', 'must be a decimal fraction <= 1 (0.085 = 8.5%)');
    if (bond.firstCouponDate) {
      if (bond.stub !== 'SHORT_FRONT' && bond.stub !== 'LONG_FRONT') {
        add('firstCouponDate', 'only allowed with a front stub');
      }
      if (!bond.firstCouponDate.isAfter(bond.issueDate) || bond.firstCouponDate.isAfter(bond.maturityDate)) {
        add('firstCouponDate', 'must be after issueDate and on or before maturityDate');
      }
    }
  }
  return issues;
}

export function assertValidBond(bond: Bond): void {
  const issues = bondIssues(bond);
  if (issues.length > 0) throw invalidTermSheet(bond.id, issues);
}

/** Serialisable view of a validated bond, used to echo resolved conventions in results. */
export function bondToJSON(bond: Bond): Record<string, unknown> {
  const common = {
    kind: bond.kind,
    id: bond.id,
    currency: bond.currency,
    faceValue: bond.faceValue.toString(),
    issueDate: bond.issueDate.toString(),
    maturityDate: bond.maturityDate.toString(),
    frequency: bond.frequency,
    dayCount: bond.dayCount,
    businessDayConvention: bond.businessDayConvention,
    maturityBusinessDayConvention: bond.maturityBusinessDayConvention,
    calendarId: bond.calendarId,
    endOfMonth: bond.endOfMonth,
    redemptionPercent: bond.redemptionPercent.toString(),
  };
  if (bond.kind === 'ZERO_COUPON') return common;
  return {
    ...common,
    couponRate: bond.couponRate.toString(),
    stub: bond.stub,
    firstCouponDate: bond.firstCouponDate?.toString() ?? null,
    accrualAdjustment: bond.accrualAdjustment,
  };
}
