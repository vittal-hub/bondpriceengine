/**
 * Bond pricer: term-sheet form → engine → results. After pricing, a 25-point batch request
 * re-prices the same bond across ±300 bp to draw the price/yield curve, so the curve and
 * the headline numbers come from the same engine code path.
 */
import { useEffect, useMemo, useState } from 'react';
import { CashFlowChart, CleanDirtyBar, PriceYieldChart, type PriceYieldPoint } from '../components/charts';
import { Badge, Button, Card, DataTable, ErrorBanner, Field, Input, Select, SampleNotice, Stat, ms, pct, useAsync } from '../components/ui';
import { api } from '../lib/api';
import type { BondInput, PriceResponse, Reference, SnapshotDetail } from '../lib/types';

const DEFAULT_SETTLEMENT = '2026-12-07';
const BLANK_BOND: BondInput = {
  kind: 'FIXED_RATE', id: 'CUSTOM-BOND', currency: 'INR', faceValue: '100', couponRate: '0.075', issueDate: '2025-01-15',
  maturityDate: '2032-01-15', frequency: 2, dayCount: 'ACT_ACT_ICMA', businessDayConvention: 'FOLLOWING', calendarId: 'IN-SAMPLE',
  stub: 'SHORT_FRONT', endOfMonth: false, accrualAdjustment: 'UNADJUSTED', redemptionPercent: '100',
};

export function PricerPage() {
  const reference = useAsync(() => api.reference());
  const bonds = useAsync(() => api.bonds());
  const snapshots = useAsync(() => api.snapshots());

  const [bondId, setBondId] = useState('SAMPLE-GSEC-7.10-2034');
  const [bond, setBond] = useState<BondInput>(BLANK_BOND);
  const [settlementDate, setSettlementDate] = useState(DEFAULT_SETTLEMENT);
  const [method, setMethod] = useState<'YIELD' | 'CURVE'>('YIELD');
  const [yieldText, setYieldText] = useState('0.0695');
  const [snapshotId, setSnapshotId] = useState('SAMPLE-2026-12-04');
  const [curveId, setCurveId] = useState('INR-GSEC');
  const [spreadBps, setSpreadBps] = useState('0');
  const [allowStale, setAllowStale] = useState(false);

  const [result, setResult] = useState<PriceResponse | null>(null);
  const [curvePoints, setCurvePoints] = useState<PriceYieldPoint[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const snapshot = useAsync<SnapshotDetail | null>(() => (snapshotId ? api.snapshot(snapshotId) : Promise.resolve(null)), [snapshotId]);
  const curveOptions = snapshot.data?.payload.curves.filter((c) => c.currency === bond.currency).map((c) => c.id) ?? [];

  // Selecting a stored bond loads its term sheet into the (editable) form.
  useEffect(() => {
    const stored = bonds.data?.find((b) => b.id === bondId);
    if (stored) setBond({ ...BLANK_BOND, ...stored.payload });
  }, [bondId, bonds.data]);
  useEffect(() => {
    if (curveOptions.length && !curveOptions.includes(curveId)) setCurveId(curveOptions[0]!);
  }, [curveOptions.join(','), curveId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof BondInput>(key: K, value: BondInput[K]) => setBond((b) => ({ ...b, [key]: value }));
  const cleanBond = (): BondInput => {
    const copy: BondInput = { ...bond };
    if (copy.kind === 'ZERO_COUPON') {
      delete copy.couponRate;
      delete copy.stub;
      delete copy.firstCouponDate;
      delete copy.accrualAdjustment;
    }
    if (!copy.firstCouponDate) delete copy.firstCouponDate;
    return copy;
  };

  async function price() {
    setBusy(true);
    setError(null);
    try {
      const inline = cleanBond();
      const pricing = method === 'YIELD' ? { method, yield: yieldText } : { method, snapshotId, curveId, spreadBps };
      const response = await api.price({ bond: inline, settlementDate, pricing, allowStaleMarketData: allowStale || undefined });
      setResult(response);

      // Price/yield curve: ±300 bp around the (equivalent) yield, one batch call.
      const center = Number(response.result.valuation.yield);
      const yields = Array.from({ length: 25 }, (_, i) => Math.max(-0.01, center + (i - 12) * 0.0025));
      const batch = await api.batch(yields.map((y) => ({ bond: inline, settlementDate, pricing: { method: 'YIELD', yield: y.toFixed(6) } })), 'SUMMARY');
      const p0 = Number(response.result.valuation.cleanPrice);
      const dirty0 = Number(response.result.valuation.dirtyPrice);
      const md = Number(response.result.valuation.risk.modifiedDuration);
      setCurvePoints(
        batch.results.flatMap((r, i) =>
          r.status === 'OK'
            ? [{ yieldPct: yields[i]! * 100, exact: Number(r.result.valuation.cleanPrice), durationApprox: p0 - md * dirty0 * (yields[i]! - center) }]
            : [],
        ),
      );
    } catch (e) {
      setError(e);
      setResult(null);
      setCurvePoints([]);
    } finally {
      setBusy(false);
    }
  }

  const ref: Reference | null = reference.data;
  const v = result?.result.valuation;

  return (
    <div className="grid gap-4 xl:grid-cols-[400px_1fr]">
      <div className="space-y-4">
        <Card title="Term sheet" subtitle="Load a stored bond, then edit any field. Every field is validated by the engine.">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Field label="Stored bond">
                <Select value={bondId} onChange={(e) => setBondId(e.target.value)} options={[{ value: '', label: '— custom —' }, ...(bonds.data ?? []).map((b) => b.id)]} />
              </Field>
            </div>
            <Field label="Bond id"><Input value={bond.id} onChange={(e) => set('id', e.target.value)} /></Field>
            <Field label="Kind"><Select value={bond.kind} onChange={(e) => set('kind', e.target.value as BondInput['kind'])} options={['FIXED_RATE', 'ZERO_COUPON']} /></Field>
            <Field label="Currency"><Input value={bond.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} maxLength={3} /></Field>
            <Field label="Face value"><Input value={bond.faceValue} onChange={(e) => set('faceValue', e.target.value)} /></Field>
            <Field label="Coupon rate" hint={bond.kind === 'ZERO_COUPON' ? 'zero-coupon: no coupons' : asPercentHint(bond.couponRate)}><Input value={bond.couponRate ?? ''} disabled={bond.kind === 'ZERO_COUPON'} onChange={(e) => set('couponRate', e.target.value)} /></Field>
            <Field label="Redemption %"><Input value={bond.redemptionPercent ?? '100'} onChange={(e) => set('redemptionPercent', e.target.value)} /></Field>
            <Field label="Issue date"><Input type="date" value={bond.issueDate} onChange={(e) => set('issueDate', e.target.value)} /></Field>
            <Field label="Maturity date"><Input type="date" value={bond.maturityDate} onChange={(e) => set('maturityDate', e.target.value)} /></Field>
            <Field label="Frequency"><Select value={String(bond.frequency)} onChange={(e) => set('frequency', Number(e.target.value))} options={[{ value: '1', label: 'Annual' }, { value: '2', label: 'Semi-annual' }, { value: '4', label: 'Quarterly' }, { value: '12', label: 'Monthly' }]} /></Field>
            <Field label="Day count"><Select value={bond.dayCount} onChange={(e) => set('dayCount', e.target.value)} options={ref?.dayCounts ?? [bond.dayCount]} /></Field>
            <Field label="Business day rule"><Select value={bond.businessDayConvention} onChange={(e) => set('businessDayConvention', e.target.value)} options={ref?.businessDayConventions ?? [bond.businessDayConvention]} /></Field>
            <Field label="Calendar"><Select value={bond.calendarId} onChange={(e) => set('calendarId', e.target.value)} options={ref?.calendars.map((c) => c.id) ?? [bond.calendarId]} /></Field>
            <Field label="Stub"><Select value={bond.stub ?? 'SHORT_FRONT'} disabled={bond.kind === 'ZERO_COUPON'} onChange={(e) => set('stub', e.target.value)} options={ref?.stubTypes ?? ['SHORT_FRONT']} /></Field>
            <Field label="Accrual"><Select value={bond.accrualAdjustment ?? 'UNADJUSTED'} disabled={bond.kind === 'ZERO_COUPON'} onChange={(e) => set('accrualAdjustment', e.target.value)} options={ref?.accrualAdjustments ?? ['UNADJUSTED']} /></Field>
            <label className="col-span-2 flex items-center gap-2 text-xs text-ink-2">
              <input type="checkbox" checked={bond.endOfMonth ?? false} onChange={(e) => set('endOfMonth', e.target.checked)} /> End-of-month rule
            </label>
          </div>
        </Card>

        <Card title="Market inputs">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Settlement date"><Input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} /></Field>
            <Field label="Pricing method"><Select value={method} onChange={(e) => setMethod(e.target.value as 'YIELD' | 'CURVE')} options={[{ value: 'YIELD', label: 'Yield' }, { value: 'CURVE', label: 'Curve + spread' }]} /></Field>
            {method === 'YIELD' ? (
              <div className="col-span-2"><Field label="Yield (annual, compounded at coupon frequency)" hint={asPercentHint(yieldText)}><Input value={yieldText} onChange={(e) => setYieldText(e.target.value)} /></Field></div>
            ) : (
              <>
                <Field label="Snapshot"><Select value={snapshotId} onChange={(e) => setSnapshotId(e.target.value)} options={(snapshots.data ?? []).map((s) => s.id)} /></Field>
                <Field label="Curve"><Select value={curveId} onChange={(e) => setCurveId(e.target.value)} options={curveOptions.length ? curveOptions : ['(no curve in this currency)']} /></Field>
                <Field label="Spread (bp)"><Input value={spreadBps} onChange={(e) => setSpreadBps(e.target.value)} /></Field>
                <label className="flex items-end gap-2 pb-2 text-xs text-ink-2">
                  <input type="checkbox" checked={allowStale} onChange={(e) => setAllowStale(e.target.checked)} /> Allow stale data
                </label>
              </>
            )}
          </div>
          <Button className="mt-4 w-full" onClick={price} disabled={busy}>{busy ? 'Pricing…' : 'Price bond'}</Button>
          <div className="mt-3"><SampleNotice /></div>
        </Card>

        {v && <InversePanel bond={cleanBond()} settlementDate={settlementDate} snapshotId={snapshotId} curveId={curveId} allowStale={allowStale} cleanPrice={v.cleanPrice} />}
      </div>

      <div className="min-w-0 space-y-4">
        <ErrorBanner error={error} />
        {!v && !error && (
          <Card><p className="py-10 text-center text-sm text-ink-3">Choose a bond and press <b>Price bond</b>.</p></Card>
        )}
        {v && result && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Clean price" value={v.cleanPrice} hint="per 100 face" />
              <Stat label="Accrued interest" value={v.accruedInterest} hint={`${v.accrual.daysAccrued} days accrued`} />
              <Stat label="Dirty price" value={v.dirtyPrice} hint={`${v.dirtyAmount} ${v.currency} for ${v.faceValue}`} />
              <Stat label={result.result.curve ? 'Equivalent yield' : 'Yield'} value={pct(v.yield)} hint={`compounded ${v.compoundingFrequency}×/yr`} />
              <Stat label="Modified duration" value={v.risk.modifiedDuration} hint={`Macaulay ${v.risk.macaulayDuration} yrs`} />
              <Stat label="Convexity" value={v.risk.convexity} />
              <Stat label="DV01" value={v.risk.dv01} hint="price change per 1 bp" />
              <Stat label="Compute time" value={ms(result.metadata.computeMicros)} hint={`schedule cache ${result.metadata.scheduleCache}`} />
            </div>

            <Card title="Clean vs dirty price" subtitle="Dirty (what the buyer pays) = clean (the quoted price) + accrued interest owed to the seller.">
              <CleanDirtyBar clean={Number(v.cleanPrice)} accrued={Number(v.accruedInterest)} />
            </Card>

            <div className="grid gap-4 2xl:grid-cols-2">
              <Card title="Future cash flows" subtitle={`${v.cashFlows.length} payments after settlement, in ${v.currency}`}>
                <CashFlowChart flows={v.cashFlows} />
              </Card>
              <Card title="Price / yield sensitivity" subtitle="Exact engine prices vs the duration straight line; the gap between them is convexity.">
                {curvePoints.length > 0 && <PriceYieldChart points={curvePoints} current={{ yieldPct: Number(v.yield) * 100, price: Number(v.cleanPrice) }} />}
              </Card>
            </div>

            <Card title="Cash-flow schedule" subtitle="Table view of the chart above, with discounting detail.">
              <DataTable
                rows={v.cashFlows}
                columns={[
                  { key: 'pay', label: 'Payment', render: (r) => r.paymentDate },
                  { key: 'acc', label: 'Accrual period', render: (r) => `${r.accrualStart} → ${r.accrualEnd}` },
                  { key: 'yf', label: 'Year fraction', align: 'right', render: (r) => Number(r.yearFraction).toFixed(6) },
                  { key: 'c', label: 'Coupon', align: 'right', render: (r) => r.coupon },
                  { key: 'p', label: 'Principal', align: 'right', render: (r) => r.principal },
                  { key: 't', label: 'Periods', align: 'right', render: (r) => Number(r.periodsFromSettlement).toFixed(4) },
                  { key: 'df', label: 'Discount factor', align: 'right', render: (r) => Number(r.discountFactor).toFixed(8) },
                  { key: 'pv', label: 'Present value', align: 'right', render: (r) => r.presentValue },
                  { key: 's', label: '', render: (r) => (r.isStub ? <Badge tone="accent">stub</Badge> : null) },
                ]}
              />
            </Card>

            <Card title="Audit metadata" subtitle="Identical inputs always produce the same input hash and an identical result.">
              <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                <Meta k="Input hash" v={<code className="break-all">{result.metadata.inputHash}</code>} />
                <Meta k="Engine version" v={result.metadata.engineVersion} />
                <Meta k="Priced at" v={result.metadata.pricedAt} />
                <Meta k="Market data" v={result.metadata.marketData ? `${result.metadata.marketData.snapshotId} (${result.metadata.marketData.source}, as of ${result.metadata.marketData.asOf}${result.metadata.marketData.staleOverride ? ', STALE OVERRIDE' : ''})` : 'none (yield input)'} />
                <Meta k="Conventions" v={`${v.bond.dayCount}, ${v.bond.businessDayConvention}, ${v.bond.calendarId}, stub ${v.bond.stub ?? 'n/a'}`} />
                <Meta k="Rounding" v="half-even; dirty = clean + accrued after rounding" />
              </dl>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

/** Live reading of a decimal-rate field, so "0.071" is visibly 7.1% (and "7.1" visibly wrong). */
function asPercentHint(value: string | undefined): string {
  const n = Number(value);
  return value && Number.isFinite(n) ? `decimal ${value} = ${(n * 100).toFixed(4)}%` : 'enter a decimal, e.g. 0.0725 = 7.25%';
}

function Meta({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex gap-2 py-0.5">
      <dt className="w-28 shrink-0 text-ink-3">{k}</dt>
      <dd className="min-w-0 text-ink">{v}</dd>
    </div>
  );
}

/** Inverse problems: market price → yield to maturity, and → Z-spread over a curve. */
function InversePanel(props: { bond: BondInput; settlementDate: string; snapshotId: string; curveId: string; allowStale: boolean; cleanPrice: string }) {
  const [price, setPrice] = useState(props.cleanPrice);
  const [priceType, setPriceType] = useState<'CLEAN' | 'DIRTY'>('CLEAN');
  const [out, setOut] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => setPrice(props.cleanPrice), [props.cleanPrice]);
  const base = useMemo(() => ({ bond: props.bond, settlementDate: props.settlementDate, price, priceType }), [props.bond, props.settlementDate, price, priceType]);

  const run = async (kind: 'yield' | 'spread') => {
    setError(null);
    setOut(null);
    try {
      if (kind === 'yield') {
        const r = await api.yield(base);
        setOut(`Yield to maturity ${pct(r.result.yield, 6)} (${r.result.iterations} solver evaluations)`);
      } else {
        const r = await api.spread({ ...base, snapshotId: props.snapshotId, curveId: props.curveId, allowStaleMarketData: props.allowStale || undefined });
        setOut(`Z-spread ${Number(r.result.zSpreadBps).toFixed(4)} bp over ${props.curveId} (${r.result.iterations} evaluations)`);
      }
    } catch (e) {
      setError(e);
    }
  };

  return (
    <Card title="From a market price" subtitle="Solve for the yield or the Z-spread that reproduces a quoted price.">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Price per 100"><Input value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Quote type"><Select value={priceType} onChange={(e) => setPriceType(e.target.value as 'CLEAN' | 'DIRTY')} options={['CLEAN', 'DIRTY']} /></Field>
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={() => run('yield')}>Solve yield</Button>
        <Button variant="secondary" onClick={() => run('spread')}>Solve Z-spread</Button>
      </div>
      {out && <p className="num mt-3 text-sm text-ink">{out}</p>}
      <div className="mt-3"><ErrorBanner error={error} /></div>
    </Card>
  );
}
