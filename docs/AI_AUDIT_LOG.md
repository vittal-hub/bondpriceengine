# AI Assistance Audit Log

Required by SUBMISSION.md §8. Entries record **real** incidents from development, at the
time they happened. Nothing here is reconstructed or invented.

## Tools used

| Tool | Use |
|---|---|
| Claude Code (Anthropic, model Claude Opus 5.5), VS Code extension | Architecture planning, engine implementation, tests, QuantLib fixture generator |
| QuantLib 1.44 (not AI) | Independent numerical reference used to validate AI-written code |

Every AI-generated change is checked by: TypeScript strict type-check, unit tests with
hand-computed expected values, property-based tests (fast-check), adversarial fuzzing,
QuantLib parity on 400 random bonds, and benchmarks.

## Incidents

### 1. Discount-factor fast path silently never taken (performance bug) — Phase 2

- **What the AI wrote:** `discountFactors()` computed each step as
  `periods[i] − periods[i−1]` and multiplied by `v` when `step.equals(1)`, calling the
  expensive fractional `pow` otherwise. The intent was one fractional power per bond.
- **Flaw:** `periods[i] = position(couponDate) − position(settlement)` is rounded to
  34 significant digits, so the differences came out as `1 ± 1e-33`. `equals(1)` was
  never true, and every cash flow took the `pow` path (~130 µs each).
- **Why tests did not catch it:** the prices were still correct; only the cost was wrong.
- **How it was caught:** the decimal-vs-float spike (`benchmarks/spike-decimal-vs-float.ts`)
  showed "discounting only" running slower than the full pricing path, which is impossible
  if the fast path works.
- **Fix:** carry exact `steps` computed from absolute grid positions (exact integers at
  coupon dates) through `PreparedBond`; `discountFactors()` now takes steps, not periods.
  Comment in `src/engine/pricing/discount.ts` explains why.

### 2. ADJUSTED accrual crashed on a stub that collapses onto maturity — Phase 2

- **What the AI wrote:** the schedule generator adjusted accrual dates to business days and
  then asserted they were strictly increasing, throwing `SCHEDULE_GENERATION_FAILED` otherwise.
- **Flaw:** with `accrualAdjustment: ADJUSTED`, a Sunday coupon date rolls forward onto a
  Monday maturity (or issue date), producing a zero-length period. This is a legitimate
  term sheet, and production libraries (e.g. QuantLib's `Schedule`) merge the collapsed stub.
- **How it was caught:** the property-based test suite failed on its first run with a
  shrunk counterexample (`2018-01-29 → 2018-01-29`).
- **Fix:** `mergeCollapsedEnds()` drops a collapsed date next to issue/maturity; a collapse
  of the whole bond life is still rejected. Both behaviours have explicit unit tests.

### 3. Engine trusted static types at its public boundary — Phase 2

- **What the AI wrote:** `createBond()` and `toDecimal()` assumed inputs matched their
  TypeScript types.
- **Flaws:** (a) `calendarId: undefined` would pass validation because `regex.test(undefined)`
  tests the string `"undefined"`; (b) `toDecimal(false)` leaked decimal.js's internal
  `DecimalError` instead of a typed `EngineError`, which an API would surface as a 500.
- **How it was caught:** (a) noticed while designing the fuzz tests; (b) found by the
  adversarial fuzz test `tests/invariants/adversarial-input.test.ts` (counterexample `false`).
- **Fix:** explicit runtime type guards in `createBond()` and `toDecimal()`; the fuzz tests
  now pass 2,800 random junk inputs.

### 4. Smaller errors caught in review or by the compiler — Phase 2

- `import DecimalLib from 'decimal.js'` does not type-check under `NodeNext`: the package
  ships CommonJS-format typings, so the default import is the module namespace. Caught by
  `tsc`; fixed with the named export `import { Decimal } from 'decimal.js'`.
- A doc comment in `thirty-360.ts` contained a garbled, wrong day-count example; a comment
  in `risk.ts` stated the duration/elasticity identity incorrectly (`−D·f/f`). Both caught
  in self-review and corrected (the correct identity is `−D·f`, exactly `−D` for annual).
- An import of a non-existent module (`types-guard.js`) and a fabricated constant in a test
  file; caught by `tsc` before running.
