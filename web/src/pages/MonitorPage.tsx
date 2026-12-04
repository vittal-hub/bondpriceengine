/** Live system metrics and pricing history (auto-refreshing). */
import { useEffect } from 'react';
import { Badge, Button, Card, DataTable, ErrorBanner, Stat, ms, pct, useAsync } from '../components/ui';
import { api } from '../lib/api';
import type { HistoryRecord, LatencySummary } from '../lib/types';

export function MonitorPage() {
  const metrics = useAsync(() => api.metrics());
  const history = useAsync(() => api.history(100));
  useEffect(() => {
    const id = setInterval(() => {
      metrics.reload();
      history.reload();
    }, 5000);
    return () => clearInterval(id);
  }, [metrics.reload, history.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = metrics.data;
  const routes = Object.entries(m?.routes ?? {}).sort((a, b) => b[1].count - a[1].count);
  return (
    <div className="space-y-4">
      <ErrorBanner error={metrics.error ?? history.error} />
      {m && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Uptime" value={`${Math.floor(m.uptimeSeconds / 60)} min`} hint={m.process.node} />
          <Stat label="Memory (RSS)" value={`${m.process.rssMb} MB`} hint={`heap ${m.process.heapUsedMb} MB`} />
          <Stat label="CPU time" value={`${((m.process.cpuUserMs + m.process.cpuSystemMs) / 1000).toFixed(1)} s`} />
          <Stat label="Event-loop delay p99" value={`${m.eventLoopDelayMs.p99.toFixed(1)} ms`} hint="low = server not blocked" />
          <Stat label="Schedule cache" value={pct(m.scheduleCache.hitRate, 1)} hint={`${m.scheduleCache.hits} hits, ${m.scheduleCache.size} entries`} />
          <Stat label="Worker pool" value={`${m.workerPool.threads} threads`} hint={m.workerPool.completed !== undefined ? `${m.workerPool.completed} tasks done` : 'batches run inline'} />
        </div>
      )}
      <Card title="Latency by route" subtitle="Server-side, last 4,096 requests per route." actions={<Button variant="secondary" onClick={metrics.reload}>Refresh</Button>}>
        <DataTable<[string, LatencySummary]>
          rows={routes}
          columns={[
            { key: 'r', label: 'Route', render: ([r]) => <code>{r}</code> },
            { key: 'n', label: 'Requests', align: 'right', render: ([, s]) => s.count.toLocaleString() },
            { key: 's', label: 'Statuses', render: ([, s]) => Object.entries(s.statuses).map(([k, v]) => `${k}: ${v}`).join('  ') },
            { key: 'p50', label: 'p50', align: 'right', render: ([, s]) => ms(s.latencyMicros.p50) },
            { key: 'p95', label: 'p95', align: 'right', render: ([, s]) => ms(s.latencyMicros.p95) },
            { key: 'p99', label: 'p99', align: 'right', render: ([, s]) => ms(s.latencyMicros.p99) },
            { key: 'max', label: 'max', align: 'right', render: ([, s]) => ms(s.latencyMicros.max) },
          ]}
          empty="No traffic yet"
        />
      </Card>
      <Card title="Pricing history" subtitle="Most recent first. The input hash identifies identical requests.">
        <DataTable<HistoryRecord>
          rows={history.data ?? []}
          columns={[
            { key: 't', label: 'Priced at', render: (h) => h.pricedAt.replace('T', ' ').slice(0, 19) },
            { key: 'k', label: 'Type', render: (h) => <Badge>{h.requestType}</Badge> },
            { key: 'b', label: 'Bond', render: (h) => h.bondId ?? `${h.itemCount} items` },
            { key: 'm', label: 'Method', render: (h) => h.method },
            { key: 'c', label: 'Clean', align: 'right', render: (h) => h.cleanPrice ?? '' },
            { key: 'y', label: 'Yield', align: 'right', render: (h) => (h.yield ? pct(h.yield) : '') },
            { key: 'f', label: 'Failed', align: 'right', render: (h) => (h.failedCount ? h.failedCount : '') },
            { key: 'd', label: 'Time', align: 'right', render: (h) => ms(h.computeMicros) },
            { key: 'h', label: 'Input hash', render: (h) => <code>{h.inputHash.slice(0, 10)}…</code> },
          ]}
          empty="Nothing priced yet"
        />
      </Card>
    </div>
  );
}
