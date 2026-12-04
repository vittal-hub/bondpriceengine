import { Badge, Card, DataTable, ErrorBanner, SampleNotice, Stat, ms, pct, useAsync } from '../components/ui';
import { api } from '../lib/api';
import type { HistoryRecord } from '../lib/types';

const FEATURES = [
  ['Day counts', 'ACT/365F, ACT/360, 30/360 Bond Basis, 30E/360, ACT/ACT ICMA'],
  ['Schedules', 'Annual to monthly, short/long front and back stubs, end-of-month, holiday calendars'],
  ['Pricing', 'Yield (street convention) or zero curve + spread; clean, dirty, accrued, duration, convexity, DV01'],
  ['Inverse', 'Yield to maturity and Z-spread from a market price (safeguarded Newton)'],
  ['Demand', 'Constant-elasticity model, OLS estimate with 95% CI, clearing price and yield'],
  ['Guarantees', '34-digit decimal maths, deterministic results, immutable market data, QuantLib-verified'],
];

export function OverviewPage({ go }: { go: (page: string) => void }) {
  const health = useAsync(() => api.health());
  const metrics = useAsync(() => api.metrics());
  const bonds = useAsync(() => api.bonds());
  const snapshots = useAsync(() => api.snapshots());
  const history = useAsync(() => api.history(8));
  const priceRoute = metrics.data?.routes['POST /api/v1/price'];

  return (
    <div className="space-y-4">
      <ErrorBanner error={health.error} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Engine" value={health.data ? <Badge tone="good">● {health.data.status}</Badge> : '…'} hint={health.data ? `v${health.data.engineVersion}` : undefined} />
        <Stat label="Persistence" value={health.data?.persistence ?? '…'} />
        <Stat label="Worker threads" value={health.data?.workerThreads ?? '…'} />
        <Stat label="Stored bonds" value={bonds.data?.length ?? '…'} />
        <Stat label="Market snapshots" value={snapshots.data?.length ?? '…'} />
        <Stat label="Price p99 latency" value={priceRoute ? ms(priceRoute.latencyMicros.p99) : '—'} hint={priceRoute ? `${priceRoute.count} requests` : 'no requests yet'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="What this engine does" subtitle="Every number in this dashboard is computed by the engine API; the browser does no pricing.">
          <dl className="space-y-2 text-sm">
            {FEATURES.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[100px_1fr] gap-3">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4"><SampleNotice /></div>
        </Card>
        <Card title="Start here">
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ['pricer', 'Price a bond', 'Term sheet → clean/dirty price, risk, cash flows'],
              ['batch', 'Batch pricing', 'Thousands of bonds on the worker pool'],
              ['market', 'Market data', 'Zero curves and immutable snapshots'],
              ['demand', 'Demand elasticity', 'Estimate ε and clear an issue'],
            ].map(([id, title, text]) => (
              <button key={id} onClick={() => go(id!)} className="rounded-lg border border-line p-3 text-left hover:border-accent hover:bg-surface-2">
                <div className="text-sm font-medium text-ink">{title} →</div>
                <div className="mt-0.5 text-xs text-ink-3">{text}</div>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <Card title="Recent pricing">
        <DataTable<HistoryRecord>
          rows={history.data ?? []}
          columns={[
            { key: 't', label: 'Priced at', render: (h) => h.pricedAt.replace('T', ' ').slice(0, 19) },
            { key: 'k', label: 'Type', render: (h) => <Badge>{h.requestType}</Badge> },
            { key: 'b', label: 'Bond', render: (h) => h.bondId ?? `${h.itemCount} items` },
            { key: 'c', label: 'Clean', align: 'right', render: (h) => h.cleanPrice ?? '' },
            { key: 'y', label: 'Yield', align: 'right', render: (h) => (h.yield ? pct(h.yield) : '') },
            { key: 'd', label: 'Time', align: 'right', render: (h) => ms(h.computeMicros) },
          ]}
          empty="Nothing priced yet. Try the pricer."
        />
      </Card>
    </div>
  );
}
