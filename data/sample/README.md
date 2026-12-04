# Sample data (NOT real market data)

Everything in this folder is **illustrative or simulated**, for development, tests and the
one-command demo. None of it is real market data or an official calendar.

| File | Contents |
|---|---|
| `calendars.json` | `IN-SAMPLE`: weekends + fixed-date national holidays (26 Jan, 15 Aug, 2 Oct, 25 Dec), 2024-2040. Not an official NSE/RBI/FIMMDA list. |
| `market-snapshots.json` | Two snapshots (`SAMPLE-2026-12-04`, `SAMPLE-2026-11-27`) of invented INR/USD zero curves, `source: "SAMPLE"`. |
| `bonds.json` | Eight invented term sheets covering every supported convention (30/360, ACT/365F, ACT/ACT ICMA, 30E/360; annual to monthly; stubs; EOM; zero-coupon). |
| `portfolio.json` | The demo portfolio: each sample bond priced by yield and off a curve. |
| `demand-observations.json` | SIMULATED (price, quantity) bids from `scripts/generate-demand-sample.ts` (seeded, reproducible). |
