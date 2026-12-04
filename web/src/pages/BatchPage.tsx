/** Batch pricing: paste/upload requests or generate a random stress set, run on the worker pool. */
import { useState } from 'react';
import { Badge, Button, Card, DataTable, ErrorBanner, Field, Select, Stat, TextArea, ms, pct } from '../components/ui';
import { api } from '../lib/api';
import type { BatchResponse, BatchResult, StoredBond } from '../lib/types';

const SETTLEMENT = '2026-12-07';

/** Random but valid requests over the stored bonds: half by yield, half off the sample curves. */
function randomItems(count: number, bonds: StoredBond[]) {
  return Array.from({ length: count }, (_, i) => {
    const bond = bonds[Math.floor(Math.random() * bonds.length)]!;
    const requestId = `gen-${i}`;
    if (Math.random() < 0.5) {
      return { requestId, bondId: bond.id, settlementDate: SETTLEMENT, pricing: { method: 'YIELD', yield: (0.03 + Math.random() * 0.09).toFixed(4) } };
    }
    const curveId = bond.payload.currency === 'USD' ? 'USD-UST' : 'INR-GSEC';
    return { requestId, bondId: bond.id, settlementDate: SETTLEMENT, pricing: { method: 'CURVE', snapshotId: 'SAMPLE-2026-12-04', curveId, spreadBps: String(Math.round(Math.random() * 300)) } };
  });
}

export function BatchPage() {
  const [text, setText] = useState('');
  const [size, setSize] = useState('1000');
  const [response, setResponse] = useState<BatchResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [wallMs, setWallMs] = useState(0);

  const loadSample = async () => {
    const sample = await api.sample<{ items: unknown[] }>('portfolio');
    setText(JSON.stringify(sample.items, null, 2));
  };
  const generate = async () => {
    const bonds = await api.bonds();
    setText(JSON.stringify(randomItems(Number(size), bonds), null, 2));
  };
  const upload = async (file: File | undefined) => {
    if (file) setText(await file.text());
  };

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const parsed = JSON.parse(text) as unknown;
      const items = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown[] }).items;
      if (!Array.isArray(items)) throw new Error('Expected a JSON array of price requests, or {"items": [...]}');
      const started = performance.now();
      setResponse(await api.batch(items, 'SUMMARY')); // the table shows no cash flows, so skip them
      setWallMs(performance.now() - started);
    } catch (e) {
      setError(e instanceof SyntaxError ? new Error(`Invalid JSON: ${e.message}`) : e);
    } finally {
      setBusy(false);
    }
  }

  const download = () => {
    const blob = new Blob([JSON.stringify(response, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'batch-results.json' });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const s = response?.summary;
  const shown = response?.results.slice(0, 500) ?? [];
  return (
    <div className="space-y-4">
      <Card
        title="Batch request"
        subtitle="Each item has the same shape as POST /api/v1/price. Items are priced independently: one bad item fails alone."
        actions={
          <>
            <Button variant="secondary" onClick={loadSample}>Load sample portfolio</Button>
            <label className="cursor-pointer rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
              Upload JSON
              <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
            </label>
          </>
        }
      >
        <TextArea rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder='[{ "bondId": "SAMPLE-ZERO-2029", "settlementDate": "2026-12-07", "pricing": { "method": "YIELD", "yield": "0.07" } }]' />
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="w-40">
            <Field label="Random stress set"><Select value={size} onChange={(e) => setSize(e.target.value)} options={['100', '1000', '5000', '10000']} /></Field>
          </div>
          <Button variant="secondary" onClick={generate}>Generate</Button>
          <Button onClick={run} disabled={busy || !text.trim()}>{busy ? 'Pricing…' : 'Run batch'}</Button>
          {response && <Button variant="secondary" onClick={download}>Download results</Button>}
        </div>
      </Card>

      <ErrorBanner error={error} />

      {s && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Items" value={s.total.toLocaleString()} />
            <Stat label="Succeeded" value={s.succeeded.toLocaleString()} />
            <Stat label="Failed" value={s.failed.toLocaleString()} />
            <Stat label="Server time" value={ms(s.durationMicros)} hint="pricing, excl. network" />
            <Stat label="Throughput" value={`${Math.round(s.total / (s.durationMicros / 1e6)).toLocaleString()}/s`} hint={`round trip ${wallMs.toFixed(0)} ms`} />
            <Stat label="Worker threads" value={s.workerThreads} />
          </div>
          <Card title="Results" subtitle={response!.results.length > 500 ? `Showing the first 500 of ${response!.results.length}; download for all.` : 'Output order always matches input order.'}>
            <DataTable<BatchResult>
              rows={shown}
              columns={[
                { key: 'i', label: '#', align: 'right', render: (r) => r.index },
                { key: 'id', label: 'Request id', render: (r) => r.requestId ?? '' },
                { key: 'st', label: 'Status', render: (r) => (r.status === 'OK' ? <Badge tone="good">✓ OK</Badge> : <Badge tone="critical">✕ {r.error.code}</Badge>) },
                { key: 'b', label: 'Bond', render: (r) => (r.status === 'OK' ? r.result.valuation.bondId : <span className="text-ink-2">{r.error.message.slice(0, 80)}</span>) },
                { key: 'm', label: 'Method', render: (r) => (r.status === 'OK' ? (r.result.curve ? `curve ${r.result.curve.curveId}` : 'yield') : '') },
                { key: 'c', label: 'Clean', align: 'right', render: (r) => (r.status === 'OK' ? r.result.valuation.cleanPrice : '') },
                { key: 'a', label: 'Accrued', align: 'right', render: (r) => (r.status === 'OK' ? r.result.valuation.accruedInterest : '') },
                { key: 'd', label: 'Dirty', align: 'right', render: (r) => (r.status === 'OK' ? r.result.valuation.dirtyPrice : '') },
                { key: 'y', label: 'Yield', align: 'right', render: (r) => (r.status === 'OK' ? pct(r.result.valuation.yield) : '') },
                { key: 'md', label: 'Mod dur', align: 'right', render: (r) => (r.status === 'OK' ? r.result.valuation.risk.modifiedDuration : '') },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}
