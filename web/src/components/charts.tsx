/**
 * Charts. Rules applied (dataviz method): one y-axis per chart; categorical colours from the
 * validated palette in fixed order (series-1 blue, series-2 orange, series-3 aqua, series-4
 * yellow); 2px lines; thin bars with rounded data-ends at the top; recessive grid and axes;
 * a legend whenever there are 2+ series; hover tooltips; text in ink tokens, never series colours.
 * Every chart sits next to a table with the same numbers.
 */
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CashFlow } from '../lib/types';

const axis = { stroke: 'var(--border)', tick: { fill: 'var(--ink-3)', fontSize: 11 }, tickLine: false };
const grid = <CartesianGrid stroke="var(--grid)" vertical={false} />;
// itemSorter={null}: keep series order. Recharts 3 otherwise sorts legend entries alphabetically.
const legend = <Legend iconType="circle" iconSize={8} itemSorter={null} wrapperStyle={{ fontSize: 12, color: 'var(--ink-2)' }} />;

type Row = { name: string; value: number | string; color?: string };

function TooltipBox({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="num flex items-center justify-between gap-4 text-ink-2">
          <span className="flex items-center gap-1.5">
            {r.color && <span className="inline-block h-2 w-2 rounded-full" style={{ background: r.color }} />}
            {r.name}
          </span>
          <span className="text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** The subset of Recharts' tooltip props we read (kept structural to avoid its internal generics). */
interface TooltipInput {
  active?: boolean;
  label?: unknown;
  payload?: ReadonlyArray<{ name?: unknown; value?: unknown; color?: string; payload?: { x?: unknown } }>;
}

function makeTooltip(title: (label: unknown) => string, format: (value: number, name: string) => string) {
  return function ChartTooltip({ active, payload, label }: TooltipInput) {
    if (!active || !payload?.length) return null;
    return (
      <TooltipBox
        title={title(label ?? payload[0]?.payload?.x)}
        rows={payload.map((p) => ({ name: String(p.name), value: format(Number(p.value), String(p.name)), color: String(p.color ?? '') }))}
      />
    );
  };
}

/** Coupon and principal per payment date, stacked (same currency units, one axis). */
export function CashFlowChart({ flows }: { flows: CashFlow[] }) {
  const data = flows.map((f) => ({ x: f.paymentDate, Coupon: Number(f.coupon), Principal: Number(f.principal) }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="20%">
        {grid}
        <XAxis dataKey="x" {...axis} minTickGap={24} />
        <YAxis {...axis} width={64} />
        <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={makeTooltip((l) => `Payment ${String(l)}`, (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 }))} />
        {legend}
        <Bar dataKey="Coupon" stackId="cf" fill="var(--series-1)" stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
        <Bar dataKey="Principal" stackId="cf" fill="var(--series-2)" stroke="var(--surface)" strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export interface PriceYieldPoint {
  yieldPct: number;
  exact: number;
  durationApprox: number;
}

/** Exact clean price vs yield, against the straight-line duration approximation: the gap is convexity. */
export function PriceYieldChart({ points, current }: { points: PriceYieldPoint[]; current: { yieldPct: number; price: number } }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        {grid}
        <XAxis dataKey="yieldPct" type="number" domain={['dataMin', 'dataMax']} {...axis} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
        <YAxis {...axis} width={56} domain={['auto', 'auto']} />
        <Tooltip content={makeTooltip((l) => `Yield ${Number(l).toFixed(2)}%`, (v) => v.toFixed(4))} />
        {legend}
        <Line name="Exact clean price" dataKey="exact" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line name="Duration approximation" dataKey="durationApprox" stroke="var(--series-2)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
        <ReferenceDot x={current.yieldPct} y={current.price} r={5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Dirty price = clean + accrued, as one stacked bar starting at zero. */
export function CleanDirtyBar({ clean, accrued }: { clean: number; accrued: number }) {
  const data = [{ x: 'Price per 100', Clean: clean, Accrued: accrued }];
  return (
    <ResponsiveContainer width="100%" height={96}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
        <XAxis type="number" {...axis} domain={[0, 'auto']} />
        <YAxis type="category" dataKey="x" hide />
        <Tooltip cursor={false} content={makeTooltip(() => `Dirty ${(clean + accrued).toFixed(6)}`, (v) => v.toFixed(6))} />
        {legend}
        <Bar dataKey="Clean" stackId="p" fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} barSize={22} isAnimationActive={false} />
        <Bar dataKey="Accrued" stackId="p" fill="var(--series-3)" stroke="var(--surface)" strokeWidth={2} barSize={22} radius={[0, 4, 4, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

/** Zero curves of one snapshot; colour follows the curve id's position in the snapshot, never its rank. */
export function ZeroCurveChart({ curves }: { curves: { id: string; pillars: { tenorYears: string; zeroRate: string }[] }[] }) {
  const tenors = [...new Set(curves.flatMap((c) => c.pillars.map((p) => Number(p.tenorYears))))].sort((a, b) => a - b);
  const data = tenors.map((t) => {
    const row: Record<string, number> = { x: t };
    for (const c of curves) {
      const pillar = c.pillars.find((p) => Number(p.tenorYears) === t);
      if (pillar) row[c.id] = Number(pillar.zeroRate) * 100;
    }
    return row;
  });
  return (
    <ResponsiveContainer width="100%" height={280}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        {grid}
        <XAxis dataKey="x" type="number" scale="linear" domain={[0, 'dataMax']} {...axis} tickFormatter={(v: number) => `${v}y`} />
        <YAxis {...axis} width={48} domain={['auto', 'auto']} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
        <Tooltip content={makeTooltip((l) => `Tenor ${String(l)}y`, (v) => `${v.toFixed(3)}%`)} />
        {legend}
        {curves.slice(0, 4).map((c, i) => (
          <Line key={c.id} name={c.id} dataKey={c.id} stroke={SERIES[i]} strokeWidth={2} connectNulls dot={{ r: 3, fill: SERIES[i], stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Observed bids (dots) against the fitted constant-elasticity curve (line). */
export function DemandChart({ observations, fitted }: { observations: { price: number; quantity: number }[]; fitted: { price: number; quantity: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={fitted} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        {grid}
        <XAxis dataKey="price" type="number" domain={['dataMin', 'dataMax']} {...axis} tickFormatter={(v: number) => v.toFixed(1)} />
        <YAxis dataKey="quantity" {...axis} width={56} domain={['auto', 'auto']} />
        <Tooltip content={makeTooltip(() => 'Demand', (v, name) => (name === 'price' ? v.toFixed(4) : v.toFixed(1)))} />
        {legend}
        <Scatter name="Observed bids (simulated)" data={observations} dataKey="quantity" fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} isAnimationActive={false} />
        <Line name="Fitted Q = A·P^ε" dataKey="quantity" stroke="var(--series-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
