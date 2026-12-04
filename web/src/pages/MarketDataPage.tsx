/** Market-data snapshots: list, inspect curves, and create new (immutable) snapshots. */
import { useEffect, useState } from 'react';
import { ZeroCurveChart } from '../components/charts';
import { Badge, Button, Card, DataTable, ErrorBanner, TextArea, useAsync } from '../components/ui';
import { api } from '../lib/api';
import type { SnapshotSummary } from '../lib/types';

const TEMPLATE = JSON.stringify(
  {
    id: 'MY-SNAPSHOT-1',
    asOf: '2026-12-04',
    source: 'USER',
    description: 'Hand-entered curve',
    curves: [{ id: 'INR-GSEC', currency: 'INR', pillars: [{ tenorYears: '1', zeroRate: '0.0660' }, { tenorYears: '5', zeroRate: '0.0680' }, { tenorYears: '10', zeroRate: '0.0695' }] }],
  },
  null,
  2,
);

export function MarketDataPage() {
  // Newest market date first (the API lists by storage time).
  const list = useAsync(async () => (await api.snapshots()).sort((a, b) => b.asOf.localeCompare(a.asOf) || a.id.localeCompare(b.id)));
  const [selected, setSelected] = useState<string>('');
  const detail = useAsync(() => (selected ? api.snapshot(selected) : Promise.resolve(null)), [selected]);
  const [draft, setDraft] = useState(TEMPLATE);
  const [createError, setCreateError] = useState<unknown>(null);
  const [created, setCreated] = useState<string | null>(null);

  useEffect(() => {
    if (!selected && list.data?.[0]) setSelected(list.data[0].id);
  }, [list.data, selected]);

  async function create() {
    setCreateError(null);
    setCreated(null);
    try {
      const result = await api.createSnapshot(JSON.parse(draft));
      setCreated(`Stored ${result.id} (hash ${result.contentHash.slice(0, 12)}…)`);
      list.reload();
    } catch (e) {
      setCreateError(e instanceof SyntaxError ? new Error(`Invalid JSON: ${e.message}`) : e);
    }
  }

  const curves = detail.data?.payload.curves ?? [];
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <div className="min-w-0 space-y-4">
        <Card title="Snapshots" subtitle="Immutable: a changed curve needs a new snapshot id. Pricing always names its snapshot explicitly.">
          <ErrorBanner error={list.error} />
          <DataTable<SnapshotSummary>
            rows={list.data ?? []}
            columns={[
              { key: 'id', label: 'Snapshot', render: (s) => (
                <button className={`text-left ${s.id === selected ? 'font-semibold text-accent' : 'text-ink'}`} onClick={() => setSelected(s.id)}>{s.id}</button>
              ) },
              { key: 'asOf', label: 'As of', render: (s) => s.asOf },
              { key: 'src', label: 'Source', render: (s) => <Badge tone={s.source === 'SAMPLE' ? 'neutral' : 'accent'}>{s.source}</Badge> },
              { key: 'c', label: 'Curves', render: (s) => s.curveIds.join(', ') },
              { key: 'h', label: 'Content hash', render: (s) => <code>{s.contentHash.slice(0, 12)}…</code> },
            ]}
          />
        </Card>
        {detail.data && (
          <>
            <Card title={`Zero curves: ${detail.data.id}`} subtitle={detail.data.description}>
              <ZeroCurveChart curves={curves} />
            </Card>
            <Card title="Pillars" subtitle="Continuously-compounded zero rates; linear interpolation between pillars, flat beyond.">
              <DataTable
                rows={[...new Set(curves.flatMap((c) => c.pillars.map((p) => p.tenorYears)))].sort((a, b) => Number(a) - Number(b))}
                columns={[
                  { key: 't', label: 'Tenor (years)', align: 'right', render: (t) => t },
                  ...curves.map((c) => ({
                    key: c.id,
                    label: `${c.id} (${c.currency})`,
                    align: 'right' as const,
                    render: (t: string) => {
                      const p = c.pillars.find((x) => x.tenorYears === t);
                      return p ? `${(Number(p.zeroRate) * 100).toFixed(3)}%` : '–';
                    },
                  })),
                ]}
              />
            </Card>
          </>
        )}
      </div>
      <Card title="Create a snapshot" subtitle="Validated by the engine: increasing tenors, rates as decimals, ISO currency, no duplicate curves.">
        <TextArea rows={18} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Button className="mt-3 w-full" onClick={create}>Store snapshot</Button>
        {created && <p className="mt-3 text-sm text-good">✓ {created}</p>}
        <div className="mt-3"><ErrorBanner error={createError} /></div>
      </Card>
    </div>
  );
}
