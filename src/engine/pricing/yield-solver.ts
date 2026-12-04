/**
 * Solves P(x) = target for a strictly decreasing, convex price function: the yield
 * (domain (−f, ∞)) or the Z-spread over a curve. Described below for the yield.
 *
 * Why a solution exists and is unique: for strictly positive cash flows, P(y) is
 * continuous and strictly decreasing on (−f, ∞), tends to +∞ as y → −f and to 0 as
 * y → ∞. So every positive target price has exactly one yield.
 *
 * Method: safeguarded Newton–Raphson. P is also convex, so its tangent lies below the
 * curve. Consequence: a Newton step taken left of the root lands left of the root again
 * (never overshoots) and converges monotonically; a step from the right overshoots at
 * most once, to the left. We track the tightest known bracket (lo, hi) as we go and
 * bisect only if a step would leave it (e.g. overshooting below the domain limit −f).
 * No up-front bracketing evaluations are spent, and the solver can never diverge.
 * Everything is deterministic: fixed initial guess, fixed fallback rules.
 */
import { Decimal } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { CouponFrequency } from '../core/types.js';

export interface PriceAndSlope {
  readonly value: Decimal;
  readonly derivative: Decimal;
}

export interface SolverResult {
  readonly root: Decimal;
  /** Number of price evaluations performed. */
  readonly iterations: number;
  /** P − target at the last evaluated point (the root may be one tiny Newton step beyond it). */
  readonly residual: Decimal;
}

export interface SolverOptions {
  readonly maxIterations: number;
  /** Stop when |P(y) − target| <= relativeTolerance × target. */
  readonly relativeTolerance: Decimal;
  /** Stop when the known bracket is narrower than this (in yield units). */
  readonly bracketTolerance: Decimal;
  /**
   * Accept a Newton step smaller than this without re-evaluating. Newton's error after a
   * step is about K·step² with K = |P''/2P'| (below ~40 even for 100-year bonds), so a
   * 1e-13 step leaves a yield error around 1e-25. The caller re-prices the result as a check.
   */
  readonly stepTolerance: Decimal;
}

export const DEFAULT_SOLVER_OPTIONS: SolverOptions = Object.freeze({
  maxIterations: 200,
  relativeTolerance: new Decimal('1e-26'),
  bracketTolerance: new Decimal('1e-28'),
  stepTolerance: new Decimal('1e-13'),
});

export interface SolverBounds {
  /** Exclusive lower bound; the price is assumed to exceed any target there (−f for a yield). */
  readonly lower: Decimal;
  /** Values above this are "no economically meaningful solution". */
  readonly upper: Decimal;
}

/** Yields above 1,000,000% are treated as "no economically meaningful solution". */
export function yieldBounds(frequency: CouponFrequency): SolverBounds {
  return { lower: new Decimal(-frequency), upper: new Decimal(10_000) };
}

export function solveDecreasing(
  priceAt: (x: Decimal) => PriceAndSlope,
  target: Decimal,
  bounds: SolverBounds,
  initialGuess: Decimal,
  options: SolverOptions = DEFAULT_SOLVER_OPTIONS,
): SolverResult {
  if (!target.isFinite() || target.lessThanOrEqualTo(0)) {
    throw new EngineError('INVALID_PRICE', `Target price must be positive, got ${target}`);
  }
  const tolerance = target.times(options.relativeTolerance);

  // lo: exclusive lower bound with P(lo) > target (P → +∞ at the domain limit −f).
  // hi: lowest evaluated yield with P(hi) < target, or null if none seen yet.
  let lo = bounds.lower;
  let hi: Decimal | null = null;
  let y = initialGuess.greaterThan(lo) && initialGuess.lessThan(bounds.upper) ? initialGuess : new Decimal(0);

  for (let iteration = 1; iteration <= options.maxIterations; iteration++) {
    const { value, derivative } = priceAt(y);
    const residual = value.minus(target);
    if (residual.abs().lessThanOrEqualTo(tolerance)) {
      return { root: y, iterations: iteration, residual };
    }
    // P is decreasing: a price above target means the yield is too low.
    if (residual.isPositive()) lo = y;
    else hi = y;
    if (hi && hi.minus(lo).lessThanOrEqualTo(options.bracketTolerance)) {
      return { root: y, iterations: iteration, residual };
    }

    let next = derivative.isZero() ? null : y.minus(residual.div(derivative));
    if (next && next.greaterThan(lo) && (!hi || next.lessThan(hi))) {
      if (next.minus(y).abs().lessThanOrEqualTo(options.stepTolerance)) {
        return { root: next, iterations: iteration, residual };
      }
    } else {
      // Newton left the bracket. With an upper bound, bisect; without one (every price so
      // far was above target), step further right.
      next = hi ? lo.plus(hi).div(2) : y.plus(Decimal.max(1, y.abs()));
    }
    if (next.greaterThan(bounds.upper)) {
      throw new EngineError('SOLVER_FAILED', `Price ${target} is too low: it implies a value above ${bounds.upper}`);
    }
    y = next;
  }
  throw new EngineError('SOLVER_FAILED', `Solver did not converge in ${options.maxIterations} iterations`);
}
