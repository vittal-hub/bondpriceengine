/**
 * The engine's single decimal type.
 *
 * Why decimal instead of JS numbers: binary floats cannot represent 0.1 exactly, and
 * Math.pow / Math.exp / Math.log are implementation-defined in ECMAScript, so results
 * may differ between V8 versions. decimal.js does all arithmetic in integer digit arrays,
 * which makes every result reproducible bit-for-bit on any platform.
 *
 * Why clone() instead of Decimal.set(): set() mutates a process-wide global that any
 * other module could change, so results would depend on import order. A clone owns its
 * configuration, and nothing outside this file can alter it.
 */
import { Decimal as DecimalLib } from 'decimal.js';
import { EngineError } from './errors.js';

export const Decimal = DecimalLib.clone({
  precision: 34, // significant digits, the same as IEEE 754 decimal128
  rounding: DecimalLib.ROUND_HALF_EVEN,
  toExpNeg: -50,
  toExpPos: 50,
});
export type Decimal = DecimalLib;
export type DecimalInput = string | number | DecimalLib;

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);
export const HUNDRED = new Decimal(100);

/** Parses untrusted input into a finite Decimal, rejecting NaN, Infinity and junk strings. */
export function toDecimal(value: DecimalInput, field: string): Decimal {
  // Callers may be plain JavaScript, so the static type cannot be trusted.
  const input: unknown = value;
  if (typeof input === 'number' && !Number.isFinite(input)) {
    throw new EngineError('INVALID_NUMBER', `${field} must be a finite number`, { field });
  }
  if (typeof input === 'string' && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(input.trim())) {
    throw new EngineError('INVALID_NUMBER', `${field} is not a valid decimal number: '${input}'`, { field });
  }
  if (typeof input !== 'string' && typeof input !== 'number' && !DecimalLib.isDecimal(input)) {
    throw new EngineError('INVALID_NUMBER', `${field} must be a number or a numeric string`, { field });
  }
  let parsed: Decimal;
  try {
    parsed = new Decimal(input as DecimalInput);
  } catch {
    throw new EngineError('INVALID_NUMBER', `${field} is not a valid decimal number`, { field });
  }
  if (!parsed.isFinite()) {
    throw new EngineError('INVALID_NUMBER', `${field} must be a finite number`, { field });
  }
  return parsed;
}

export function maxDecimal(a: Decimal, b: Decimal): Decimal {
  return a.greaterThanOrEqualTo(b) ? a : b;
}

export function minDecimal(a: Decimal, b: Decimal): Decimal {
  return a.lessThanOrEqualTo(b) ? a : b;
}
