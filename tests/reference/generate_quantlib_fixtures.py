"""
Generates independent reference values for the bond engine using QuantLib.

QuantLib is an open-source C++ quantitative finance library widely used in industry.
It shares no code with our TypeScript engine, so agreement between the two is evidence
that both implement the conventions correctly.

Usage (dev only; not needed to build or run the engine):
    python -m venv .venv && .venv/Scripts/pip install QuantLib==1.44
    .venv/Scripts/python tests/reference/generate_quantlib_fixtures.py

Output: tests/fixtures/quantlib-reference.json (committed, so tests need no Python).

Convention mapping, and the deliberate scope of the comparison:
  * Yield discounting uses ActualActual(ISMA) as the yield day counter. That measures
    time in notional coupon periods with actual days, i.e. our street convention.
  * Price comparisons use NullCalendar, so payment date == accrual end. (QuantLib
    discounts to the business-day-adjusted payment date, "true yield", whereas we use
    the street convention of discounting to the scheduled date.)
  * Calendar cases (WeekendsOnly) compare schedule dates, payment dates and coupons only.
  * Maturity/issue days are kept <= 28 for stubbed bonds, because QuantLib derives a
    stub's reference period as `coupon date - tenor` (clamped), while we use the regular
    grid anchored at maturity. These differ only for day-29..31 anchors without the
    end-of-month rule; that case is covered by hand-computed unit tests instead.
"""
import json
import random
from pathlib import Path

import QuantLib as ql

SEED = 20261204
PRICE_CASES = 300
CALENDAR_CASES = 100

FREQUENCIES = {1: ql.Annual, 2: ql.Semiannual, 4: ql.Quarterly, 12: ql.Monthly}
DAY_COUNTS = {
    "ACT_365_FIXED": lambda: ql.Actual365Fixed(),
    "ACT_360": lambda: ql.Actual360(),
    "THIRTY_360_BOND_BASIS": lambda: ql.Thirty360(ql.Thirty360.BondBasis),
    "THIRTY_E_360": lambda: ql.Thirty360(ql.Thirty360.European),
    "ACT_ACT_ICMA": lambda: ql.ActualActual(ql.ActualActual.ISMA),
}
CONVENTIONS = {
    "UNADJUSTED": ql.Unadjusted,
    "FOLLOWING": ql.Following,
    "MODIFIED_FOLLOWING": ql.ModifiedFollowing,
    "PRECEDING": ql.Preceding,
    "MODIFIED_PRECEDING": ql.ModifiedPreceding,
}

rng = random.Random(SEED)


def iso(date: ql.Date) -> str:
    return f"{date.year():04d}-{date.month():02d}-{date.dayOfMonth():02d}"


def random_case(with_calendar: bool) -> dict:
    frequency = rng.choice(list(FREQUENCIES))
    day_count = rng.choice(list(DAY_COUNTS))
    regular = rng.random() < 0.3  # issue exactly on the coupon grid (no stub)
    end_of_month = regular and rng.random() < 0.5
    stub = rng.choice(["SHORT_FRONT", "SHORT_BACK"])
    step = 12 // frequency
    max_periods = (15 if frequency == 12 else 30) * frequency  # keeps the fixture small

    if end_of_month:
        maturity = ql.Date.endOfMonth(ql.Date(1, rng.randint(1, 12), rng.randint(2028, 2060)))
        periods = rng.randint(1, max_periods)
        issue = ql.Date.endOfMonth(maturity - ql.Period(periods * step, ql.Months))
        stub = "SHORT_FRONT"
    else:
        anchor_day = rng.randint(1, 28)
        if stub == "SHORT_FRONT":
            maturity = ql.Date(anchor_day, rng.randint(1, 12), rng.randint(2028, 2060))
            periods = rng.randint(1, max_periods)
            issue = maturity - ql.Period(periods * step, ql.Months)
            if not regular:
                issue = issue + rng.randint(1, step * 28)
        else:
            issue = ql.Date(anchor_day, rng.randint(1, 12), rng.randint(2001, 2030))
            periods = rng.randint(1, max_periods)
            maturity = issue + ql.Period(periods * step, ql.Months)
            if not regular:
                maturity = maturity - rng.randint(1, step * 28)
    if maturity <= issue:
        return random_case(with_calendar)

    bdc_name = rng.choice(list(CONVENTIONS)) if with_calendar else "UNADJUSTED"
    calendar = ql.WeekendsOnly() if with_calendar else ql.NullCalendar()
    generation = ql.DateGeneration.Backward if stub == "SHORT_FRONT" else ql.DateGeneration.Forward
    schedule = ql.Schedule(
        issue, maturity, ql.Period(FREQUENCIES[frequency]), calendar,
        ql.Unadjusted, ql.Unadjusted, generation, end_of_month,
    )
    coupon_rate = rng.randint(0, 2000) / 10_000
    redemption = rng.choice([100.0, 100.0, 100.0, 97.5, 104.0])
    bond = ql.FixedRateBond(
        0, 100.0, schedule, [coupon_rate], DAY_COUNTS[day_count](), CONVENTIONS[bdc_name], redemption, issue,
    )

    flows = []
    for cf in bond.cashflows():
        coupon = ql.as_coupon(cf)
        if coupon is None:
            flows.append({"type": "principal", "paymentDate": iso(cf.date()), "amount": cf.amount()})
        else:
            flows.append({
                "type": "coupon",
                "accrualStart": iso(coupon.accrualStartDate()),
                "accrualEnd": iso(coupon.accrualEndDate()),
                "paymentDate": iso(cf.date()),
                "amount": cf.amount(),
            })

    life = maturity - issue
    settlement = issue + rng.randint(0, life - 1)
    case = {
        "input": {
            "kind": "FIXED_RATE",
            "id": f"QL-{'CAL' if with_calendar else 'PX'}",
            "currency": "INR",
            "faceValue": "100",
            "couponRate": f"{coupon_rate:.4f}",
            "issueDate": iso(issue),
            "maturityDate": iso(maturity),
            "frequency": frequency,
            "dayCount": day_count,
            "businessDayConvention": bdc_name,
            "calendarId": "WEEKENDS_ONLY" if with_calendar else "NONE",
            "endOfMonth": end_of_month,
            "stub": stub,
            "redemptionPercent": f"{redemption}",
        },
        "expected": {"cashFlows": flows},
    }
    if with_calendar:
        return case

    ql_frequency = FREQUENCIES[frequency]
    yield_dc = ql.ActualActual(ql.ActualActual.ISMA)
    ytm = rng.randint(-50, 2500) / 10_000
    ql.Settings.instance().evaluationDate = settlement
    clean = ql.BondFunctions.cleanPrice(bond, ytm, yield_dc, ql.Compounded, ql_frequency, settlement)
    accrued = ql.BondFunctions.accruedAmount(bond, settlement)
    macaulay = ql.BondFunctions.duration(bond, ytm, yield_dc, ql.Compounded, ql_frequency, ql.Duration.Macaulay, settlement)
    modified = ql.BondFunctions.duration(bond, ytm, yield_dc, ql.Compounded, ql_frequency, ql.Duration.Modified, settlement)
    convexity = ql.BondFunctions.convexity(bond, ytm, yield_dc, ql.Compounded, ql_frequency, settlement)

    quoted_clean = round(clean + rng.uniform(-3, 3), 4)
    implied = ql.BondFunctions.bondYield(
        bond, ql.BondPrice(quoted_clean, ql.BondPrice.Clean), yield_dc, ql.Compounded, ql_frequency, settlement, 1e-15, 1000,
    )
    case.update({
        "settlementDate": iso(settlement),
        "yield": f"{ytm:.4f}",
    })
    case["expected"].update({
        "cleanPrice": clean,
        "dirtyPrice": clean + accrued,
        "accruedInterest": accrued,
        "macaulayDuration": macaulay,
        "modifiedDuration": modified,
        "convexity": convexity,
        "quotedCleanPrice": f"{quoted_clean:.4f}",
        "impliedYield": implied,
    })
    return case


def main() -> None:
    cases = [random_case(False) for _ in range(PRICE_CASES)] + [random_case(True) for _ in range(CALENDAR_CASES)]
    out = Path(__file__).resolve().parents[1] / "fixtures" / "quantlib-reference.json"
    out.write_text(json.dumps({
        "generator": "tests/reference/generate_quantlib_fixtures.py",
        "quantlibVersion": ql.__version__,
        "seed": SEED,
        "cases": cases,
    }, separators=(",", ":")))
    print(f"wrote {len(cases)} cases to {out}")


if __name__ == "__main__":
    main()
