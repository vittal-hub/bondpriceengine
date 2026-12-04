# REST API

Base path `/api`. JSON in, JSON out. Send numbers as **strings** (`"0.0695"`) to avoid float
rounding in JSON; JSON numbers are accepted too. All examples below are real responses from
the engine on the sample data (cash-flow lists shortened).

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness, engine version, persistence backend, worker threads |
| GET | `/api/v1/reference` | Supported conventions, calendars, default rounding, limits |
| GET | `/api/v1/metrics` | Per-route latency percentiles, event-loop delay, schedule cache, worker pool |
| POST | `/api/v1/price` | Price a bond from a yield or from a curve + spread |
| POST | `/api/v1/yield` | Yield to maturity from a clean or dirty price |
| POST | `/api/v1/spread` | Z-spread over a curve from a clean or dirty price |
| POST | `/api/v1/cashflows` | Cash-flow schedule (optionally marking past/future flows) |
| POST | `/api/v1/batch/price` | Many price requests in one call (≤ `MAX_BATCH_SIZE`, default 10,000) |
| POST / GET | `/api/v1/bonds`, `/api/v1/bonds/:id` | Register (insert-only) and read term sheets |
| POST / GET | `/api/v1/market-data/snapshots`, `.../:id` | Create (immutable) and read market-data snapshots |
| POST | `/api/v1/demand/estimate` | Estimate price elasticity of demand from observations |
| POST | `/api/v1/demand/clearing` | Clearing price/yield of an issue, subscription at a reference yield |
| GET | `/api/v1/pricing-history?limit=50` | Recent pricing records |

## Status codes

| Status | `error.code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `MALFORMED_JSON` | Wrong shape: missing field, wrong type, unknown key or enum value |
| 404 | `NOT_FOUND` | GET of a resource that does not exist |
| 409 | `CONFLICT` | Re-using a snapshot/bond id with different content (they are immutable) |
| 413 | `BATCH_TOO_LARGE`, `PAYLOAD_TOO_LARGE` | Batch or body over the limit |
| 422 | engine codes (`INVALID_TERM_SHEET`, `INVALID_SETTLEMENT`, `INVALID_YIELD`, `MARKET_DATA_MISSING`, …), `MARKET_DATA_STALE`, `VALIDATION_ERROR` for unknown references | Well-formed but financially invalid |
| 500 | `INTERNAL_ERROR` | Bug; details are logged, never returned |

Every error has the shape `{ "error": { "code", "message", "details"? } }`.

## POST /api/v1/price

The bond is either `"bondId"` (stored) or `"bond"` (inline term sheet), never both.
`pricing.method` is `YIELD` (annual yield compounded at the coupon frequency) or `CURVE`
(explicit snapshot + curve + spread in bp). Optional: `rounding`, `allowStaleMarketData`, `requestId`.

```json
{ "bondId": "SAMPLE-GSEC-7.10-2034", "settlementDate": "2026-12-07",
  "pricing": { "method": "YIELD", "yield": "0.0695" } }
```
Response (200):
```json
{
  "result": {
    "valuation": {
      "bondId": "SAMPLE-GSEC-7.10-2034", "currency": "INR", "settlementDate": "2026-12-07",
      "yield": "0.0695000000", "compoundingFrequency": 2, "faceValue": "100",
      "cleanPrice": "100.844047", "accruedInterest": "1.163611", "dirtyPrice": "102.007658",
      "cleanAmount": "100.84", "accruedAmount": "1.16", "dirtyAmount": "102.00",
      "accrual": { "accrualStart": "2026-10-08", "accrualEnd": "2027-04-08", "daysAccrued": 59, "yearFraction": "0.163888888889" },
      "risk": { "macaulayDuration": "5.784974", "modifiedDuration": "5.590697", "convexity": "38.986734", "dv01": "0.057029" },
      "cashFlows": [
        { "index": 5, "accrualStart": "2026-10-08", "accrualEnd": "2027-04-08", "paymentDate": "2027-04-08",
          "yearFraction": "0.500000000000", "coupon": "3.55", "principal": "0.00", "total": "3.55", "isStub": false,
          "periodsFromSettlement": "0.670329670330", "discountFactor": "0.977361815735", "presentValue": "3.469634" }
      ],
      "bond": { "kind": "FIXED_RATE", "dayCount": "THIRTY_360_BOND_BASIS", "stub": "SHORT_FRONT", "...": "all resolved conventions" },
      "rounding": { "priceDecimals": 6, "amountDecimals": 2, "yieldDecimals": 10, "mode": "HALF_EVEN",
                    "reconciliation": "dirty = clean + accrued (after rounding)" }
    },
    "curve": null
  },
  "metadata": {
    "engineVersion": "0.3.0",
    "inputHash": "ae677ec1e8c3c02af396d0e5038f8c44d7e03e5551fe48699afc0b2f7cf5b572",
    "marketData": null, "pricedAt": "2026-12-04T10:00:00.000Z", "computeMicros": 18964, "scheduleCache": "MISS"
  }
}
```
`result` is deterministic: identical inputs give a byte-identical `result` and the same
`inputHash`. Only `pricedAt`, `computeMicros` and `scheduleCache` vary.

Curve pricing:
```json
{ "bondId": "SAMPLE-CORP-AAA-8.45-2029", "settlementDate": "2026-12-07",
  "pricing": { "method": "CURVE", "snapshotId": "SAMPLE-2026-12-04", "curveId": "INR-AAA", "spreadBps": "10" } }
```
adds `result.curve` (per-flow zero rate and curve discount factor) and
`metadata.marketData = { snapshotId, contentHash, asOf: "2026-12-04", source: "SAMPLE", staleOverride: false }`.
`valuation.yield` is then the equivalent street yield (7.8053%), which reproduces the curve price.

## Errors (real examples)

```json
// 400: shape
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed",
  "details": { "issues": [ { "path": "settlementDate", "message": "Invalid input: expected string, received undefined" } ] } } }

// 422: data-freshness policy
{ "error": { "code": "MARKET_DATA_STALE",
  "message": "Snapshot 'SAMPLE-2026-12-04' (as of 2026-12-04) is 56 days older than settlement 2027-01-29; the limit is 7 days. Set allowStaleMarketData to override.",
  "details": { "snapshotId": "SAMPLE-2026-12-04", "ageDays": 56, "maxAgeDays": 7 } } }
```

## POST /api/v1/batch/price

```json
{ "items": [ { "requestId": "a", "bondId": "...", "settlementDate": "...", "pricing": { ... } }, ... ] }
```
Returns `{ summary: { total, succeeded, failed, durationMicros, workerThreads }, results, metadata }`.
`results[i]` always corresponds to `items[i]` and is either
`{ index, requestId, status: "OK", result, timing }` or `{ index, requestId, status: "ERROR", error }`.
One bad item (malformed, unknown bond, invalid yield) fails alone. `data/sample/portfolio.json`
can be posted as-is.

## POST /api/v1/yield and /api/v1/spread

```json
{ "bondId": "SAMPLE-GSEC-7.10-2034", "settlementDate": "2026-12-07", "price": "101.25", "priceType": "CLEAN" }
```
returns `{ yield, iterations, valuation }`. `/spread` additionally takes `snapshotId` and
`curveId` and returns `{ zSpreadBps, iterations, valuation }`.

## POST /api/v1/demand/clearing

```json
{ "bondId": "SAMPLE-CORP-AAA-8.45-2029", "settlementDate": "2026-12-07", "issueSize": "2500",
  "model": { "scale": "995267926.384", "elasticity": "-2.8" }, "referenceYield": "0.0752" }
```
Response (200):
```json
{
  "bondId": "SAMPLE-CORP-AAA-8.45-2029",
  "model": { "scale": "995267926.384", "elasticity": "-2.80000000" },
  "estimate": null,
  "issueSize": "2500",
  "clearing": { "cleanPrice": "100.000000", "dirtyPrice": "101.898356", "yield": "0.0843362013", "modifiedDuration": "2.349422" },
  "atReferenceYield": { "yield": "0.0752", "cleanPrice": "102.221569", "demand": "2350.8282", "subscriptionRatio": "0.940331" },
  "demandSensitivity": { "percentPerBasisPoint": "0.065784",
    "explanation": "% change in quantity demanded for a +1 bp yield move = −elasticity × modified duration × 0.0001 × 100" }
}
```
Instead of `model`, send `observations: [{ price, quantity }, ...]` (3–5,000) to estimate it;
the response then includes `estimate` (elasticity, standard error, 95% CI, R², n).
