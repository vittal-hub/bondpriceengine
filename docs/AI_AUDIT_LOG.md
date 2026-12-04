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

### 5. Zero-variance check defeated by decimal rounding (elasticity estimator) — Phase 3

- **What the AI wrote:** the OLS estimator rejected identical prices by checking
  `Sxx.isZero()` on the computed sum of squared deviations of ln(price).
- **Flaw:** with three identical prices, the mean of ln(P) is `3·ln(P)/3`, which rounds at
  the 34th digit, so deviations were ~1e-33 and `Sxx ≈ 1e-66`, not zero. The check never
  fired and the estimator divided by ~1e-66, returning a meaningless "elasticity".
- **How it was caught:** a unit test asserting `INVALID_DEMAND_DATA` for identical prices.
- **Fix:** test the raw prices for equality before taking logs (`src/engine/elasticity/demand.ts`).

### 6. Non-deterministic fields placed inside the deterministic result — Phase 3

- **What the AI wrote:** the pricing core returned `computeMicros` and `scheduleCache`
  (HIT/MISS) inside `result`.
- **Flaw:** those values differ between identical calls, contradicting the design rule that
  `result` is byte-identical for identical inputs (and breaking batch-vs-single comparisons).
- **How it was caught:** design review while writing the determinism integration test.
- **Fix:** split into `PriceOutput` (deterministic) and `PriceTiming`; timing now lives in
  `metadata` / per-item `timing`.

### 7. Smaller Phase 3 errors

- An integration-test assertion expected the demand-to-yield sensitivity to be negative;
  the comment beside it correctly said "higher yield → lower price → more demand", and the
  engine correctly returned a positive value. The test was wrong and was fixed to check the
  exact chain-rule value.
- The batch route would have returned 400 for a batch whose items were all malformed
  (the service rejects empty batches) instead of per-item errors; fixed before running.
- The strict batch schema rejected the sample portfolio file because of its `description`
  key, found when posting the file to the compiled server; `description` is now allowed.
- Vitest's default 10 s hook timeout made the concurrency suite flaky under full parallel
  load (diagnosed from `Hook timed out in 10000ms`); hooks now get 60 s like tests.

### 8. Frontend errors found by type-checking and by looking at rendered pages — Phase 4

- **Outdated library API:** the AI typed the chart tooltip with Recharts 2's
  `TooltipProps<number, string>`; Recharts 3 passes `TooltipContentProps<ValueType, NameType>`,
  so the build failed. Fixed with a small structural type for the fields actually read.
- **Unanticipated default:** Recharts 3 sorts legend entries alphabetically (`itemSorter="value"`),
  so legends listed "Accrued" before "Clean" and "Duration approximation" before "Exact".
  Found by screenshotting every page in headless Edge; fixed with `itemSorter={null}`.
- **Wrong default selection:** the Market data page listed snapshots by storage time, so the
  older snapshot was selected first; now sorted by market date (`asOf`), newest first.
- **Review-tool bug:** the AI's screenshot script set the dark theme and then changed only the
  URL hash, which does not reload the page, so the "dark mode" screenshot was actually light.
  Spotted by reading the screenshot (toggle still said "Dark"); the script now reloads.

### 9. Performance assumptions that measurement disproved — Phase 5

- **Over-optimistic cost model.** The AI planned the benchmarks from the Phase 2 spike (one
  10-year semi-annual bond, 15 flows, ~0.3-0.9 ms). Random out-of-sample bonds average ~55
  future flows (monthly bonds up to 180), so pricing measured ~2 ms p50 and the first engine
  benchmark run overran its 10-minute budget. Fixed by measuring per-flow cost and sizing
  the scenarios from data.
- **Wasted work in AI-written hot paths**, found by the benchmark, fixed, and re-verified by
  the full test suite (QuantLib parity unchanged):
  - every Newton iteration computed full detail (per-flow arrays, convexity sums) although
    the solver only needs price and slope → `priceAndSlopeAtYield` (~5 vs ~10 decimal ops
    per flow); YTM throughput 53 → 111 per second;
  - curve pricing at a known spread called `exp()` twice per flow (curve factor, then a
    separate spread factor) → one combined exponent; curve throughput 18 → 45 per second.
- **Weak benchmark method.** A 50-iteration warm-up let JIT compilation and CPU clock ramp-up
  leak into small-size results (runs of the same scenario ranged 35-187/s). Now a 1.5 s
  time-based warm-up, 5 runs, median and min-max reported.
- **Unmeasured payload cost.** Batch results always carried every cash flow (~13 KB per
  bond: 53.5 MB for 4,000 bonds) — found by a diagnostic measuring main-thread utilisation
  and result size. Added `detail: "SUMMARY"` for batches; `FULL` remains the default so
  batch results still equal single-price results.
- **Worker scaling diagnosed, not guessed.** With 4 workers, average parallelism was 3.4 and
  the main thread only 23% busy, but each item cost 1.8× more CPU time than when run alone:
  the bottleneck is the 15 W hybrid laptop CPU (clock reduction under all-core load and
  efficiency cores), not the architecture. Reported as such in the benchmark report.
- The before/after throughputs above (53 → 111, 18 → 45) were measured on battery power
  (see #10). Each pair was measured under the same conditions, so the ratios hold, but the
  absolute values are not the reported results.

### 10. Benchmarks run without checking the machine's power state — Phase 5

- **What the AI did:** ran every benchmark without checking the machine's power state, and
  first explained results that swung up to 5× between identical runs as JIT warm-up noise.
- **Actual cause:** the laptop was on battery (40%) and the CPU was held at its 1.3 GHz base
  clock with turbo off (`Win32_Battery`, `% Processor Performance` = 100).
- **Fix:** every number recorded on battery was discarded. The final runs were made on AC
  power in best-performance mode (`% Processor Performance` 132–179%). On AC, single-thread
  pricing measured ~4× faster than on battery.

### 11. The HTTP benchmark's "wall time" was still quantized — Phase 5

- **What the AI wrote:** after noticing that autocannon reports duration in whole seconds,
  the AI timed each run from the start until autocannon's completion callback.
- **Flaw:** autocannon only notices that it has finished on its 1-second ticker, so the
  callback is also late. Every 100- and 1,000-item run measured almost exactly 1.0 s
  (99 and 990 items/s), which was an artefact of the ticker, not a throughput.
- **How it was caught:** reading the final results. Three different modes of very different
  cost cannot all take exactly 1.01 s.
- **Fix:** wall time now runs from the start to the last `response` event
  (`benchmarks/http-bench.ts`). These runs were redone.

### 12. Server reported "listening" and exited 0 when its port was taken — Phase 6

- **What the AI wrote:** `src/server.ts` called `app.listen(port, host, () => log('listening'))`.
- **Flaw:** Express 5 reports a listen failure such as `EADDRINUSE` by calling this same
  callback with the error, instead of throwing. The callback ignored its argument, logged
  "bond pricing engine listening", and the process then exited with code 0 because nothing
  was keeping it alive. A port conflict looked like a clean shutdown.
- **How it was caught:** while taking README screenshots, the freshly started server kept
  exiting. A dev server the AI had started in Phase 4 still held the port, and it answered
  the health check, which hid the problem.
- **Fix:** log the error at `fatal` level and exit 1. The regression test
  `tests/integration/server-start.test.ts` occupies a port and asserts exit code 1; it fails
  on the old code.
