# SUBMISSION: High-Precision Bond Pricing Engine (Problem 1)

**Candidate:** `<NAME>` · **Roll no.:** `<ROLL NUMBER>` · **Repo:** https://github.com/vittal-hub/bondpriceengine · **Commit:** `<COMMIT SHA>`

**Run:** `docker compose up --build` builds, runs the sample evaluation, and serves the API and dashboard at <http://localhost:8080> (87 s cold build, 18 s to healthy).

## 1. Problem Definition

Price bonds from term sheets and a yield or zero curve plus spread: clean, accrued, dirty
and risk. Results must follow market conventions exactly, be deterministic, scale to
portfolios, and model how investor demand responds to price.

## 2. Solution Approach with use case

A pure TypeScript engine (34-digit decimals, half-even rounding at output) behind a REST
API, CLI and dashboard.

**Use case:** price a ₹100 G-Sec (7.10% semi-annual, 30/360) at a 6.95% yield for
settlement on 7 Dec 2026. The engine builds the schedule and accrues 59 days, then returns:
- clean 100.844047, accrued 1.163611, dirty 102.007658;
- modified duration 5.590697 and DV01 0.057029.

It also solves price → yield or Z-spread, prices 10,000-bond batches, and fits demand
elasticity (log-log OLS, 95% CI) to find an issue's clearing yield.

## 3. User Interface Design

A React dashboard served by the API: portfolio overview, pricer with price/yield chart,
batch runner, market curves, demand estimation and a latency monitor. Light and dark
themes; works on phones. No pricing runs in the browser.

## 4. System Architecture and Technical Approach

- **Engine** (`src/engine`, imports only `decimal.js`): five day counts including ACT/ACT
  ICMA, holiday calendars as data, five business-day rules, stubs and end-of-month,
  yield/curve pricing with a bracketed Newton solver, and elasticity.
- **Services:** HTTP, batch, worker and CLI paths all call one `executePriceItem`. Around it:
  a worker pool (Piscina), a schedule LRU cache, immutable content-hashed market snapshots,
  and insert-only memory/MongoDB storage.
- **Reproducibility:** every result carries `engineVersion` and a SHA-256 `inputHash`.
  Exact dependency pins; Docker images pinned by digest.

## 5. Invariants, Concurrency and Edge Conditions

668 tests pass:
- unit tests against hand-computed values;
- property tests: price strictly decreasing and convex in yield; yield → price → yield
  to 1e-18; clean + accrued = dirty after rounding; bit-identical repeat runs;
- fuzzing: junk input always gives a typed error;
- **QuantLib 1.44 parity on 400 random bonds** (max clean difference 2.6e-12);
- a check that the engine never reads the clock or randomness.

**Concurrency:** 120 simultaneous requests equal their sequential results, and
overlapping or shuffled batches change only result order.

**Edge cases:** settlement on coupon dates, collapsing stubs, Feb 29, zero-coupon bonds,
negative yields, stale market data.

## 6. Empirical Benchmarks and Performance Metrics

i5-1335U laptop (15 W, 12 threads), AC power. Seeded random bonds, not the sample set,
~40 flows each.

| Measurement | Result |
|---|---|
| Yield → price, 1 thread (cached schedule) | 2,123/s, p50 336 µs |
| Price → yield (solver), 1 thread | 549/s, p50 1.28 ms |
| Curve + spread, 1 thread | 211/s |
| Batch of 10,000, 8 worker threads | 3,235/s (×2.9) |
| HTTP single `/price`, 16 connections | 1,819/s, p99 21 ms |
| HTTP batch `SUMMARY` | 4,350/s |

Source: `benchmarks/results/REPORT.md`, generated from the JSON results.

## 7. Trade-Off Analysis and Scalability Limits

- **Decimal vs float:** decimal discounting costs 162.6 µs against 0.17 µs for doubles, but
  is exact (doubles err by 1.7e-13 per 100 face). Caching and workers recover throughput.
- **Workers, not extra infrastructure:** pricing is CPU-bound, so threads add the cores without
  new services. Scaling plateaus at ×2.9: under all-core load the 15 W CPU throttles, and
  each item costs 1.8× more CPU time.
- **Street-convention yields** discount to scheduled dates; curve pricing uses payment dates.
- **Limits:**
  - one process; multiple hosts need stateless replicas sharing MongoDB (not built);
  - `FULL` batch output is 13 KB per bond;
  - no floating-rate or callable bonds, no ex-coupon periods.

## 8. AI Assistance Audit Log

**Tools:** Claude Code (Claude Opus 5.5) in VS Code for planning, code, tests and
benchmarks. Every AI change must pass strict type-checking, the tests and parity with
QuantLib 1.44 (not AI).

**A genuine incident** (12 are logged in `docs/AI_AUDIT_LOG.md`):
- **What the AI wrote:** a discount-factor fast path that applied when a step `equals(1)`,
  so each bond needs one fractional power.
- **Flaw:** the steps came from positions rounded to 34 digits, so they were `1 ± 1e-33`.
  The fast path never ran, and every flow paid for an expensive `pow`. Prices stayed
  correct, so no test failed.
- **Caught by:** a benchmark where "discounting only" ran slower than full pricing.
- **Fix:** exact integer steps taken from the coupon grid.

**Others:** Recharts 2 types used on Recharts 3; a zero-variance check defeated by rounding;
benchmarks taken on battery (discarded); a server exiting 0 when its port was taken.
