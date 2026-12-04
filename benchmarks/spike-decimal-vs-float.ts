/**
 * Spike: what does decimal arithmetic cost compared with float64 for the same formula?
 *
 * Prices a 10-year semi-annual bond (20 cash flows) at a settlement between coupon dates:
 *   A. full engine path: schedule generation + pricing + risk (decimal)
 *   B. engine with a pre-generated schedule (decimal) — what a schedule cache would give
 *   C. YTM solve (decimal)
 *   D. the same discounting formula in float64 (no schedule work), as a lower bound
 *
 * Run: npm run spike:decimal
 */
import os from 'node:os';
import {
  createBond,
  generateSchedule,
  LocalDate,
  prepareBond,
  priceFromYield,
  valueAtYield,
  WEEKENDS_ONLY_CALENDAR,
  yieldFromPrice,
} from '../src/engine/index.js';

const bond = createBond({
  kind: 'FIXED_RATE',
  id: 'SPIKE-10Y',
  currency: 'INR',
  faceValue: '100',
  couponRate: '0.0785',
  issueDate: '2024-03-15',
  maturityDate: '2034-03-15',
  frequency: 2,
  dayCount: 'ACT_ACT_ICMA',
  businessDayConvention: 'FOLLOWING',
  calendarId: 'WEEKENDS_ONLY',
});
const settlement = LocalDate.parse('2026-12-07');
const context = { calendar: WEEKENDS_ONLY_CALENDAR };

function time(label: string, iterations: number, fn: () => unknown): number {
  for (let i = 0; i < Math.min(200, iterations); i++) fn(); // warm-up for the JIT
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) fn();
  const nsPerOp = Number(process.hrtime.bigint() - start) / iterations;
  console.log(`${label.padEnd(48)} ${(nsPerOp / 1000).toFixed(2).padStart(10)} µs/op  ${Math.round(1e9 / nsPerOp).toLocaleString('en-US').padStart(10)} ops/s`);
  return nsPerOp;
}

// Float64 version of the same discounting formula, reusing the engine's period offsets.
const prepared = prepareBond(bond, settlement, context);
const periods = prepared.periods.map((p) => p.toNumber());
const amounts = prepared.amounts.map((a) => a.toNumber());
function floatDirty(y: number): number {
  const v = 1 / (1 + y / 2);
  let total = 0;
  let df = Math.pow(v, periods[0]!);
  for (let i = 0; i < amounts.length; i++) {
    if (i > 0) df *= Math.pow(v, periods[i]! - periods[i - 1]!);
    total += amounts[i]! * df;
  }
  return total;
}

console.log(`Node ${process.version} | ${os.cpus()[0]?.model} | ${os.cpus().length} logical CPUs | ${os.platform()}`);
console.log(`Bond: ${bond.id}, ${prepared.futureFlows.length} future cash flows, settlement ${settlement}\n`);

const schedule = generateSchedule(bond, WEEKENDS_ONLY_CALENDAR);
const a = time('A. decimal: schedule + price + risk', 5_000, () => priceFromYield(bond, settlement, '0.0725', context));
const b = time('B. decimal: cached schedule, price + risk', 5_000, () =>
  priceFromYield(bond, settlement, '0.0725', { ...context, schedule }),
);
time('   decimal: discounting only (prepared bond)', 5_000, () => valueAtYield(prepared, '0.0725'));
time('C. decimal: YTM solve from clean price', 1_000, () => yieldFromPrice(bond, settlement, '101.25', 'CLEAN', context));
const d = time('D. float64: discounting only', 1_000_000, () => floatDirty(0.0725));

const decimalDirty = valueAtYield(prepared, '0.0725').dirtyAmount;
const diff = decimalDirty.minus(floatDirty(0.0725)).abs();
console.log(`\nDecimal dirty: ${decimalDirty.toFixed(20)}`);
console.log(`Float   dirty: ${floatDirty(0.0725).toFixed(20)}`);
console.log(`|difference| per 100 face: ${diff.toExponential(3)}`);
console.log(`Decimal full path is ${(a / d).toFixed(0)}x float discounting; cached schedule saves ${(((a - b) / a) * 100).toFixed(0)}%`);
