/**
 * Parity with QuantLib (independent C++ implementation, float64) on randomly generated
 * bonds. Fixture produced by tests/reference/generate_quantlib_fixtures.py; see that
 * file for the convention mapping and the documented scope of the comparison.
 *
 * Tolerances reflect QuantLib's double precision (~1e-15 relative), accumulated over up
 * to a few hundred cash flows, plus its yield solver accuracy (1e-15). Observed maxima on
 * the committed fixture: clean price 2.6e-12, accrued 1.1e-14, yield 2.9e-15 per 100.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createBond,
  generateSchedule,
  LocalDate,
  NULL_CALENDAR,
  priceFromYield,
  WEEKENDS_ONLY_CALENDAR,
  yieldFromPrice,
  type BondInput,
} from '../../src/engine/index.js';
import { expectClose } from '../helpers.js';

interface Flow {
  type: 'coupon' | 'principal';
  accrualStart?: string;
  accrualEnd?: string;
  paymentDate: string;
  amount: number;
}
interface Case {
  input: BondInput;
  settlementDate?: string;
  yield?: string;
  expected: {
    cashFlows: Flow[];
    cleanPrice?: number;
    dirtyPrice?: number;
    accruedInterest?: number;
    macaulayDuration?: number;
    modifiedDuration?: number;
    convexity?: number;
    quotedCleanPrice?: string;
    impliedYield?: number;
  };
}

const fixture = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/quantlib-reference.json'), 'utf8'),
) as { quantlibVersion: string; cases: Case[] };

const priceCases = fixture.cases.filter((c) => c.settlementDate);
const calendarCases = fixture.cases.filter((c) => !c.settlementDate);
const label = (c: Case) =>
  `${c.input.dayCount} f=${c.input.frequency} ${c.input.stub}${c.input.endOfMonth ? ' EOM' : ''} ${c.input.issueDate}→${c.input.maturityDate}`;

function compareSchedule(c: Case): void {
  const bond = createBond(c.input);
  const calendar = c.input.calendarId === 'NONE' ? NULL_CALENDAR : WEEKENDS_ONLY_CALENDAR;
  const flows = generateSchedule(bond, calendar).cashFlows;
  const coupons = c.expected.cashFlows.filter((f) => f.type === 'coupon');
  const principal = c.expected.cashFlows.filter((f) => f.type === 'principal');

  expect(flows.map((f) => f.accrualStart.toString())).toEqual(coupons.map((f) => f.accrualStart));
  expect(flows.map((f) => f.accrualEnd.toString())).toEqual(coupons.map((f) => f.accrualEnd));
  expect(flows.map((f) => f.paymentDate.toString())).toEqual(coupons.map((f) => f.paymentDate));
  flows.forEach((f, i) => expectClose(f.coupon, coupons[i]!.amount, '1e-11'));
  expect(principal).toHaveLength(1);
  expectClose(flows.at(-1)!.principal, principal[0]!.amount, '1e-12');
  expect(flows.at(-1)!.paymentDate.toString()).toBe(principal[0]!.paymentDate);
}

describe(`QuantLib ${fixture.quantlibVersion} parity: pricing (${priceCases.length} random bonds)`, () => {
  it.each(priceCases.map((c, i) => [i, label(c), c] as const))('#%i %s', (_i, _label, c) => {
    compareSchedule(c);
    const bond = createBond(c.input);
    const settlement = LocalDate.parse(c.settlementDate!);
    const ctx = { calendar: NULL_CALENDAR };
    const v = priceFromYield(bond, settlement, c.yield!, ctx);
    const e = c.expected;
    expectClose(v.accruedInterest, e.accruedInterest!, '1e-12');
    expectClose(v.cleanPrice, e.cleanPrice!, '1e-10');
    expectClose(v.dirtyPrice, e.dirtyPrice!, '1e-10');
    expectClose(v.risk.macaulayDuration, e.macaulayDuration!, '1e-10');
    expectClose(v.risk.modifiedDuration, e.modifiedDuration!, '1e-10');
    expectClose(v.risk.convexity, e.convexity!, '1e-9');

    const solved = yieldFromPrice(bond, settlement, e.quotedCleanPrice!, 'CLEAN', ctx);
    expectClose(solved.yield, e.impliedYield!, '1e-13');
  });
});

describe(`QuantLib ${fixture.quantlibVersion} parity: schedules with a weekend calendar (${calendarCases.length} bonds)`, () => {
  it.each(calendarCases.map((c, i) => [i, `${label(c)} ${c.input.businessDayConvention}`, c] as const))(
    '#%i %s',
    (_i, _label, c) => compareSchedule(c),
  );
});
