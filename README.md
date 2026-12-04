# High-Precision Bond Pricing Engine

Yubi Engineering Campus Challenge, Problem Statement 1.

A deterministic, high-throughput engine that prices fixed-rate bonds from their term sheets.
It handles market data (zero curves), market conventions (day counts, business-day rules,
stubs, end-of-month), cash-flow schedules, yields, Z-spreads, risk measures and the price
elasticity of investor demand. It ships as a TypeScript library, a REST API, a CLI and a
web dashboard, and one command builds and runs it in Docker on the sample data.

```bash
docker compose up --build        # then open http://localhost:8080
```

> If port 8080 is already in use on your machine: `APP_PORT=8088 docker compose up --build`
> (PowerShell: `$env:APP_PORT=8088; docker compose up --build`).

Contents: [Problem](#problem-statement) · [Features](#features) · [Architecture](#architecture) ·
[Stack](#technology-stack) · [Running](#running-it) · [Configuration](#environment-variables) ·
[API](#api) · [Tests](#testing) · [Benchmarks](#benchmarks) · [Limitations](#known-limitations)

---

## Problem statement

Pricing a bond means turning a term sheet ("₹100 face, 7.10% coupon paid half-yearly,
30/360, matures 8 Apr 2034") and a market input (a yield, or a curve plus a spread) into a
price. Every step has a convention that changes the answer: which days count as a year,
what happens when a coupon falls on a Sunday, how a short first period is treated, and
how the accrued interest a buyer owes the seller is computed. The task asks for an engine
that applies these conventions exactly, gives the same answer every time, is fast enough
for portfolio-scale batches, and is engineered so that the correctness claims can be
checked: pinned dependencies, invariant tests and no hard-coded or overfitted logic.

A one-minute glossary for the numbers below:

| Term | Meaning (example) |
|---|---|
| **Clean price** | Quoted price without accrued interest (`100.844047` per 100 face) |
| **Accrued interest** | Coupon earned since the last payment date, owed by the buyer (`1.163611`) |
| **Dirty price** | What actually changes hands: clean + accrued (`102.007658`) |
| **Yield (YTM)** | The single discount rate that makes the cash flows' present value equal the dirty price |
| **Day count** | How a period is turned into a year fraction (30/360, ACT/365F, ACT/ACT ICMA, ...) |
| **Modified duration** | % price change for a 1-point (100 bp) yield change (`5.59` → ≈ 5.59% for 1%) |
| **DV01** | Price change for a 1 bp yield change |
| **Z-spread** | Constant spread over a zero curve that reproduces a market price |
| **Price elasticity of demand** | % change in quantity demanded per 1% change in price (`−2.8`) |

## Features

**Pricing engine** (`src/engine`, pure functions, depends only on `decimal.js`)
- Fixed-rate and zero-coupon bonds; annual, semi-annual, quarterly and monthly coupons.
- Day counts: 30/360 Bond Basis (ISDA), 30E/360, ACT/365 Fixed, ACT/360, ACT/ACT ICMA
  (with notional periods for stubs).
- Business-day rules: Unadjusted, Following, Modified Following, Preceding,
  Modified Preceding. Holiday calendars are **data**, not code.
- Schedules: short/long front/back stubs, explicit first coupon date, end-of-month rule,
  adjusted or unadjusted accrual.
- Yield → price, price → yield (safeguarded Newton solver), accrued interest, Macaulay
  and modified duration, convexity, DV01.
- Curve pricing off a zero curve plus a spread, and Z-spread from a price.
- Price elasticity of demand: log-log OLS fit with standard error, 95% confidence interval
  and R², a market-clearing price/yield for an issue size, and demand sensitivity to yield.
- 34-significant-digit decimal arithmetic with banker's rounding, applied only at output;
  the displayed dirty price always equals displayed clean + displayed accrued.

**Service layer**
- REST API (Express 5, Zod validation), with batch pricing of up to 10,000 items per request.
  Batches run on a worker-thread pool, and one bad item fails alone.
- Immutable, content-hashed market-data snapshots. Stale data is rejected unless the
  request explicitly allows it.
- Every result carries the engine version and a SHA-256 hash of its canonical input.
  Identical inputs give byte-identical results.
- In-memory storage by default; MongoDB with one extra compose file.
- Per-route latency percentiles and event-loop delay at `/api/v1/metrics`.

**Dashboard** (`web/`, React + Recharts): portfolio overview, single-bond pricer with a
price/yield curve, batch runner, market-data curves, demand estimation and a live monitor.

![Pricer page, dark theme](docs/images/pricer-dark.png)

| Demand elasticity and issue clearing | Market-data snapshots and zero curves |
|---|---|
| ![Demand page](docs/images/demand-dark.png) | ![Market data page](docs/images/market-data.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    UI[Dashboard<br/>React + Recharts]
    CLI[CLI<br/>demo, price-file]
    EXT[HTTP clients]
  end
  subgraph Server["Node.js process"]
    API[Express API<br/>Zod schemas]
    SVC[Services<br/>pricing, market data,<br/>elasticity]
    CACHE[(Schedule<br/>LRU cache)]
    POOL[Piscina<br/>worker pool]
    REPO[(Repositories<br/>memory or MongoDB)]
  end
  subgraph Engine["src/engine (pure, decimal.js only)"]
    CONV[Conventions<br/>day count, calendars,<br/>business days]
    SCHED[Schedule<br/>generator]
    PRICE[Pricing<br/>yield, curve, risk,<br/>solvers]
    ELAS[Elasticity]
  end
  UI --> API
  EXT --> API
  CLI --> SVC
  API --> SVC
  SVC --> POOL
  SVC --> REPO
  POOL --> CORE[executePriceItem]
  SVC --> CORE
  CORE --> CACHE
  CORE --> SCHED
  CORE --> PRICE
  SVC --> ELAS
  SCHED --> CONV
  PRICE --> CONV
```

**Request path for `POST /api/v1/price`:** Zod validates the shape → the service resolves the
bond (stored or inline), the calendar and the market-data snapshot, and applies the staleness
rule → the item runs on a worker thread → `executePriceItem` builds or reuses the schedule
and prices it → the result is rounded at output, stamped with `engineVersion` and
`inputHash`, and stored in the pricing history.

Design decisions that matter for the review:

- **The engine is pure.** `src/engine` imports nothing except `decimal.js`, never reads the
  clock and never uses randomness. Settlement date and market data are always explicit
  inputs. A test (`tests/invariants/architecture.test.ts`) fails the build if that changes.
- **One pricing path.** The HTTP API, batches, worker threads and the CLI all call the same
  `executePriceItem`, so a batch result is identical to a single-request result.
- **Decimal, not float.** IEEE doubles cannot represent 0.071 exactly. All money and rates
  use 34-digit decimals (the IEEE decimal128 precision) and round half-even, at output only.
- **Workers instead of more infrastructure.** Pricing is CPU-bound, so a worker-thread pool
  is used instead of extra services or queues. Worker scaling is measured in [Benchmarks](#benchmarks).
- **Market data is immutable.** A snapshot can never be edited. A price is reproducible
  from its `snapshotId` and `contentHash`.

The conventions and formulas, with the reason for each choice, are in
[docs/CONVENTIONS.md](docs/CONVENTIONS.md).

```
src/
  engine/        pure pricing library (no I/O): core, conventions, instruments,
                 schedule, pricing, market, elasticity
  services/      pricing, batch (worker pool), market data, elasticity, schedule cache
  api/           Express app and Zod request schemas
  infra/         logger, metrics, memory + MongoDB repositories
  cli/           demo (sample evaluation) and price-file
tests/           unit, property, invariants, reference (QuantLib), integration
benchmarks/      engine, worker scaling, HTTP; results/ holds the generated report
web/             dashboard (separate package)
data/sample/     sample bonds, calendars, curves, demand observations (all illustrative)
docs/            conventions, API, AI audit log
tools/build/     pinned TypeScript toolchain used only inside the Docker build
```

## Technology stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 5.9 (strict, `noUncheckedIndexedAccess`), Node.js 22 LTS | Type safety at module boundaries; one language from engine to UI |
| Arithmetic | decimal.js 10.6 (34 digits, half-even) | Exact decimal money arithmetic; deterministic across platforms |
| API | Express 5.3, Zod 4 | Small, well-known; strict schemas reject unknown keys |
| Parallelism | Piscina 5 (worker threads) | CPU-bound pricing needs cores, not more processes or services |
| Storage | In-memory, or MongoDB 8 via Mongoose 9 | Insert-only repositories behind one interface, tested against both |
| Logging | pino 10 | Structured JSON logs, low overhead |
| Dashboard | React 19, Vite 8, Tailwind 4, Recharts 3 | Fast static build served by the API |
| Tests | Vitest 4, fast-check 4, Supertest 7, QuantLib 1.44 (reference data only) | Unit, property, fuzz, parity and HTTP tests |
| Benchmarks | Custom harness, autocannon 9 | Seeded out-of-sample bonds; HTTP load |
| Packaging | Docker (base images pinned by digest), Docker Compose | One-command build and run |

Every dependency is pinned to an exact version (`.npmrc` `save-exact`, committed lockfiles,
and a test that fails on any version range).

## Running it

### One command (Docker)

```bash
docker compose up --build
```

This builds the image, runs the **sample evaluation** (it prices the 16-item sample
portfolio, solves a yield and a Z-spread, fits the elasticity model and checks 5 invariants;
the output is printed in the container log), then serves the API and dashboard on
<http://localhost:8080>. Measured on the development laptop with no Docker cache, over a
slow (~1 MB/s) connection: **87 s to build and 18 s until the server reports healthy.**

Other container modes:

```bash
docker compose run --rm app demo                      # sample evaluation only; exit code = pass/fail
docker compose -f docker-compose.yml -f docker-compose.mongo.yml up --build   # with MongoDB persistence
```

### Locally (Node.js 22.12+)

```bash
npm ci                       # engine + API (+ dev tooling)
npm run demo                 # sample evaluation in the terminal
npm run dev                  # API on http://localhost:8080 (auto-reload)

npm run web:install && npm run web:build && npm run build && npm start
                             # production build: API + dashboard on :8080
npm run web:dev              # dashboard dev server with hot reload (proxies /api to :8080)
```

Price a file of requests without a server (same input format as the batch endpoint):

```bash
npm run price-file -- --input data/sample/portfolio.json --out out.json [--summary]
```

## Environment variables

All are optional. Invalid values stop the process at startup instead of being ignored.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port inside the process/container |
| `HOST` | `0.0.0.0` | Bind address |
| `APP_PORT` | `8080` | Host port published by `docker compose` |
| `MONGODB_URI` | *(empty)* | MongoDB connection string; empty = in-memory storage |
| `WORKER_THREADS` | CPUs − 1 (1–8); compose sets 4 | Batch worker threads; `0` = run on the main thread |
| `MAX_BATCH_SIZE` | `10000` | Maximum items per batch request |
| `MARKET_DATA_MAX_AGE_DAYS` | `7` | Snapshots older than this (vs settlement) are rejected unless `allowStaleMarketData` |
| `SCHEDULE_CACHE_SIZE` | `10000` | Cash-flow schedules kept in the LRU cache; `0` disables it |
| `SEED_SAMPLE_DATA` | `true` | Load sample bonds and snapshots at startup |
| `LOG_LEVEL` | `info` | pino log level |
| `STATIC_DIR` | `web/dist` | Built dashboard to serve; empty disables it |

## API

Base path `/api`. Numbers are sent as strings (`"0.0695"`) so they are never rounded by a
JSON parser. JSON numbers are also accepted. Full reference with real captured responses:
[docs/API.md](docs/API.md).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness, version, storage backend, worker threads |
| GET | `/api/v1/reference` | Supported conventions, calendars, rounding defaults, limits |
| GET | `/api/v1/metrics` | Latency percentiles, event-loop delay, cache and pool stats |
| POST | `/api/v1/price` | Price from a yield, or from a curve + spread |
| POST | `/api/v1/yield` | Yield to maturity from a clean or dirty price |
| POST | `/api/v1/spread` | Z-spread over a curve from a price |
| POST | `/api/v1/cashflows` | Cash-flow schedule |
| POST | `/api/v1/batch/price` | Up to 10,000 price requests; `detail: "SUMMARY"` omits cash flows |
| POST/GET | `/api/v1/bonds` | Register and read term sheets (insert-only) |
| POST/GET | `/api/v1/market-data/snapshots` | Create and read immutable market-data snapshots |
| POST | `/api/v1/demand/estimate`, `/api/v1/demand/clearing` | Elasticity fit; clearing price for an issue |
| GET | `/api/v1/pricing-history` | Recent pricing records |

### Sample request and response

```bash
curl -s localhost:8080/api/v1/price -H 'content-type: application/json' -d '{
  "bondId": "SAMPLE-GSEC-7.10-2034", "settlementDate": "2026-12-07",
  "pricing": { "method": "YIELD", "yield": "0.0695" } }'
```

```json
{
  "result": {
    "valuation": {
      "bondId": "SAMPLE-GSEC-7.10-2034", "settlementDate": "2026-12-07", "yield": "0.0695000000",
      "cleanPrice": "100.844047", "accruedInterest": "1.163611", "dirtyPrice": "102.007658",
      "accrual": { "accrualStart": "2026-10-08", "accrualEnd": "2027-04-08", "daysAccrued": 59 },
      "risk": { "macaulayDuration": "5.784974", "modifiedDuration": "5.590697",
                "convexity": "38.986734", "dv01": "0.057029" },
      "cashFlows": [ "... one entry per future flow with discount factor and present value ..." ]
    },
    "curve": null
  },
  "metadata": { "engineVersion": "0.3.0", "inputHash": "ae677ec1…", "marketData": null,
                "pricedAt": "…", "computeMicros": 18964, "scheduleCache": "MISS" }
}
```

Errors always have the shape `{ "error": { "code", "message", "details"? } }`: `400` for a
malformed request, `422` for a well-formed but financially invalid one (for example
`INVALID_SETTLEMENT`, `MARKET_DATA_STALE`), `409` for changing an immutable resource.

## Testing

```bash
npm test             # full suite
npm run typecheck    # strict TypeScript over src, tests, benchmarks
```

| Suite | What it proves |
|---|---|
| `tests/unit` | Day counts, calendars, schedules, pricing, curves and elasticity against hand-computed values |
| `tests/property` | fast-check (fixed seed) invariants on random bonds: contiguous accrual periods, principal repaid once, coupon = face × rate × year fraction, 0 ≤ accrued ≤ coupon, dirty = clean + accrued, price strictly decreasing and convex in yield, yield → price → yield round-trip to 1e-18, bit-identical repeat valuations, solver fast path = full computation |
| `tests/invariants` | Engine purity (imports only `decimal.js`; no clock or randomness), fuzzed junk inputs always give a typed engine error, never a crash, exact version pins |
| `tests/reference` | Parity with **QuantLib 1.44** on 400 random bonds: schedules, accrued, clean and dirty price, durations, convexity and implied yield; max clean-price difference 2.6 × 10⁻¹² |
| `tests/integration` | HTTP API end to end, concurrency (parallel requests = sequential results), repository contract for memory and MongoDB |

The MongoDB contract tests run when `MONGODB_URI` is set, for example:

```bash
docker run -d --rm -p 27019:27017 --name bond-mongo mongo:8.0.15
MONGODB_URI=mongodb://localhost:27019/bond_test npm test
```

The QuantLib fixtures are committed, so Python is not needed to run the tests. To
regenerate them: `python -m venv .venv && .venv/Scripts/pip install QuantLib==1.44 && npm run reference:generate`.

## Benchmarks

```bash
npm run build                # the HTTP benchmark starts the compiled server
npm run bench:engine         # single-thread engine throughput and latency
npm run bench:workers        # batch throughput vs number of worker threads
npm run bench:http           # single requests vs batch over HTTP (autocannon)
npm run bench:report         # writes benchmarks/results/REPORT.md from the JSON results
```

Bonds are generated from a fixed seed and are **not** the sample bonds, so the engine
cannot be tuned to them. Each scenario has a time-based warm-up, runs several times, and
reports the median with the min–max spread. All numbers in the report are written by
`bench:report` from the JSON results, never typed by hand.

Results on the development laptop: Intel i5-1335U (15 W, 12 threads), on AC power, Node 22.21.
The bonds average about 40 future cash flows each.

| Measurement | Result |
|---|---|
| Price from yield, one thread, schedule cached | **2,123 bonds/s**, p50 336 µs, p99 4.3 ms (10,000 bonds) |
| Price from yield, one thread, schedule built each time | 1,475 bonds/s, p50 419 µs |
| Yield from price (Newton solver), one thread | 549 bonds/s, p50 1.28 ms |
| Price off a zero curve + spread, one thread | 211 bonds/s, p50 3.3 ms |
| Batch of 10,000, worker threads 1 → 2 → 4 → 8 | 968 → 1,630 → 2,423 → **3,235 bonds/s** (×2.9 vs the main thread) |
| HTTP, 10,000 single `/price` requests, 16 connections | 1,819 requests/s, p50 7 ms, p99 21 ms, 0 errors |
| HTTP, 10,000 items as 10 batch requests (`SUMMARY`) | **4,350 bonds/s** (`FULL` with every cash flow: 2,493/s) |

Decimal arithmetic is the main cost: pricing the same bond's cash flows with doubles is
about 1,000× faster (`npm run spike:decimal`: 162.6 µs vs 0.17 µs), but differs from the
exact result by 1.7 × 10⁻¹³ per 100 face. This engine keeps exactness and gets throughput
from caching and worker threads. Worker scaling flattens after 8 threads because this
15 W CPU lowers its clock under all-core load.

Full results: [benchmarks/results/REPORT.md](benchmarks/results/REPORT.md).

## Known limitations

- Fixed-rate and zero-coupon bullets only. No floating-rate, amortising, callable/putable
  or inflation-linked bonds.
- No ex-coupon (record-date) periods, so no negative accrued interest.
- ACT/ACT ISDA and 30/360 US (SIA February rule) are not implemented.
- Yield pricing discounts to scheduled coupon dates (the street convention). Curve pricing
  discounts to business-day-adjusted payment dates.
- Zero curves are interpolated linearly on zero rates with flat extrapolation. There is no
  curve bootstrapping from par instruments.
- The sample holiday calendar is illustrative, not an official NSE/RBI/FIMMDA calendar, and
  all sample market data is invented (see [data/sample/README.md](data/sample/README.md)).
- Throughput is measured on one 15 W laptop CPU. Worker scaling flattens there because of
  power limits, not lock contention (see the benchmark report).
- No authentication or rate limiting. The API is meant to run behind a gateway that adds them.

## Submission

[SUBMISSION.md](SUBMISSION.md) · AI assistance audit log: [docs/AI_AUDIT_LOG.md](docs/AI_AUDIT_LOG.md)
