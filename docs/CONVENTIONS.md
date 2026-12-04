# Financial Conventions and Design Decisions

What the engine implements, exactly, and what it does not. Every claim here is backed by
a test (file references in brackets).

## Supported term-sheet features

| Feature | Values | Tests |
|---|---|---|
| Bond types | `FIXED_RATE`, `ZERO_COUPON` | `unit/schedule`, `unit/pricing` |
| Coupon frequency | 1, 2, 4, 12 per year | `unit/schedule`, QuantLib parity |
| Day count | `ACT_365_FIXED`, `ACT_360`, `THIRTY_360_BOND_BASIS`, `THIRTY_E_360`, `ACT_ACT_ICMA` | `unit/day-count`, QuantLib parity |
| Business-day rules | `UNADJUSTED`, `FOLLOWING`, `MODIFIED_FOLLOWING`, `PRECEDING`, `MODIFIED_PRECEDING` | `unit/business-day`, QuantLib parity |
| Separate maturity rule | `maturityBusinessDayConvention` (e.g. SEBI-style preceding at maturity) | `unit/schedule` |
| Calendars | weekend days + holiday list (data, not code) | `unit/business-day` |
| Stubs | `SHORT_FRONT` (default), `LONG_FRONT`, `SHORT_BACK`, `LONG_BACK`, explicit `firstCouponDate` | `unit/schedule`, QuantLib parity |
| End-of-month rule | `endOfMonth: true` keeps coupon dates on month ends | `unit/schedule`, QuantLib parity |
| Accrual adjustment | `UNADJUSTED` (default, standard for bonds) or `ADJUSTED` | `unit/schedule`, property tests |
| Redemption | any % of face in (0, 1000] | `unit/schedule`, property tests |

## Core formulas

- **Coupon** = face × couponRate × yearFraction(accrualStart, accrualEnd).
  Under ACT/ACT ICMA a regular period's fraction is exactly 1/f, so coupons are fixed;
  under ACT/365F they vary with actual days. One rule covers both market styles.
- **Accrued interest** = face × couponRate × yearFraction(accrualStart, settlement), same
  day count and reference periods as the coupon. Zero on accrual start dates; zero-coupon
  bonds have no accrued interest.
- **Dirty price** = Σ CFᵢ · (1 + y/f)^(−tᵢ), over flows whose accrual end is after settlement.
- **Clean price** = dirty − accrued.
- **tᵢ** (time) is measured in **notional coupon periods using actual days**: position on the
  regular grid = i + days(gᵢ, date)/days(gᵢ, gᵢ₊₁). For a regular bond this is w, w+1, …
  (ICMA convention; equals QuantLib with an `ActualActual(ISMA)` yield day counter).
  The bond's day count governs *amounts*, not discounting time.
- **Street convention:** cash flows are discounted to their scheduled (unadjusted) dates, not
  to holiday-shifted payment dates. Discounting to payment dates ("true yield") is a
  possible extension.
- **Risk:** Macaulay D = Σ (tᵢ/f)·PVᵢ / P; modified = −(dP/dy)/P = D/(1+y/f);
  convexity = (d²P/dy²)/P; DV01 = modified × P × 0.0001 (per 100 face).

## Schedule generation

- Grid anchored at maturity (front stubs) or issue (back stubs); each date computed as
  `anchor ± k·(12/f) months`, never by repeated stepping (prevents 31→28→28 drift).
- ACT/ACT ICMA stubs use notional periods from that anchored grid (ICMA Rule 251).
  QuantLib instead uses `couponDate − tenor`, which differs only for day-29..31 anchors
  without the EOM rule; our behaviour there is covered by hand-computed unit tests.
- ADJUSTED accrual: a stub collapsing onto issue/maturity is merged into its neighbour;
  a collapse of the entire life is rejected.

## Precision, rounding and determinism

- All arithmetic in decimal.js, 34 significant digits, ROUND_HALF_EVEN, private clone
  (no global configuration). No intermediate rounding.
- Output rounding (`formatValuation`): prices 6 dp, amounts 2 dp, yields 10 dp.
  Displayed dirty is *defined* as displayed clean + displayed accrued so it reconciles exactly.
- At full precision, clean + accrued equals dirty within one unit in the 32nd digit.
- The engine never reads the clock or random sources [`invariants/architecture`].

## Yield solver

Safeguarded Newton–Raphson with lazy bracketing. Exactly one solution exists for any
positive price (P is continuous and strictly decreasing on (−f, ∞)). Convexity means Newton
from the left never overshoots, so bisection is needed only after one possible overshoot.
Starting point: approximate-YTM formula. Typically 4–5 price evaluations. Every solved
yield is re-priced and checked to 1e-20 relative.

## Market data and curve pricing

- A **snapshot** is a set of zero curves frozen as of one date, with a `source` label
  (`SAMPLE`, `USER`, `VENDOR`). Snapshots are validated, content-hashed (SHA-256 of canonical
  JSON) and **immutable**: re-posting an id with different content is a 409.
- **Selection rule:** pricing names the snapshot id explicitly. The service never chooses
  "the latest" snapshot and never substitutes a missing curve (`MARKET_DATA_MISSING`).
  Settlement before the snapshot date is rejected; data older than
  `MARKET_DATA_MAX_AGE_DAYS` (default 7) is rejected unless `allowStaleMarketData` is set,
  which is echoed as `staleOverride: true`.
- **Curves:** continuously-compounded zero rates at pillar tenors; linear interpolation on
  zero rates, flat extrapolation. DF(t) = exp(−(z(t) + s)·t), t = ACT/365F years from the
  snapshot date.
- **Curve price:** dirty = Σ CFᵢ·DF(tᵢ, s)/DF(t_settle, s), discounting to the actual
  payment date. The response also reports the equivalent street yield and its risk measures.
- **Z-spread:** the constant s reproducing a market price; solved with the same safeguarded
  Newton (dirty is decreasing and convex in s) and re-priced as a check.

## Price elasticity of demand

A separate demand model, linked to pricing but not part of the DCF formula.

- **Model:** Q = A·P^ε (constant elasticity), P = clean price per 100.
- **Estimation:** OLS of ln Q on ln P; reports ε, standard error, 95% CI (Student-t), R², n.
  Fails on fewer than 3 observations, non-positive values or identical prices; flags ε ≥ 0.
- **Clearing:** P* = (S/A)^(1/ε) for issue size S; the yield solver turns P* into a yield.
- **Chain rule:** %ΔQ per unit yield = −ε × modified duration (positive: a higher yield
  means a lower price and more demand).
- All demand data shipped with the project is **SIMULATED** (`data/sample/demand-observations.json`).

## Input validation

Convention fields are required (no silent defaults that could change the price).
Rejected: non-finite or non-numeric amounts, coupon rate < 0 or > 1 (catches "8.5" meaning
8.5%), maturity ≤ issue, tenor > 100 years, unknown conventions, invalid dates (e.g.
2023-02-29), yields with 1 + y/f ≤ 0, non-positive prices, settlement outside
[issue, maturity). Every rejection is an `EngineError` with a stable code
[`invariants/adversarial-input`].

## Not supported (known limitations)

- Ex-coupon / record-date periods (negative accrued interest).
- ACT/ACT ISDA and 30/360 US with SIA February rules.
- Floating-rate, amortising, callable/putable and inflation-linked bonds.
- Official exchange holiday calendars: sample calendars only, supplied as data.
- True-yield discounting to business-day-adjusted payment dates (curve pricing does use payment dates).
- Curve interpolation other than linear-on-zero; curve bootstrapping from par instruments.
