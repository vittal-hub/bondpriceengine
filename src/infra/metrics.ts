/**
 * In-process metrics: request counts, status classes and latency percentiles per route,
 * plus event-loop delay (which shows whether CPU work is blocking the server).
 * Latencies are kept in a fixed-size ring buffer per route, so memory is bounded and
 * percentiles reflect recent traffic.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

const RING_SIZE = 4096;

class RouteStats {
  count = 0;
  readonly statuses: Record<string, number> = {};
  private readonly ring = new Float64Array(RING_SIZE);
  private filled = 0;
  private next = 0;

  record(status: number, micros: number): void {
    this.count++;
    const statusClass = `${Math.floor(status / 100)}xx`;
    this.statuses[statusClass] = (this.statuses[statusClass] ?? 0) + 1;
    this.ring[this.next] = micros;
    this.next = (this.next + 1) % RING_SIZE;
    this.filled = Math.min(this.filled + 1, RING_SIZE);
  }

  summary() {
    const sorted = Array.from(this.ring.subarray(0, this.filled)).sort((a, b) => a - b);
    const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]! : 0);
    const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
    return {
      count: this.count,
      statuses: this.statuses,
      latencyMicros: { samples: sorted.length, mean: Math.round(mean), p50: pct(50), p95: pct(95), p99: pct(99), max: sorted.at(-1) ?? 0 },
    };
  }
}

export class Metrics {
  private readonly routes = new Map<string, RouteStats>();
  private readonly loopDelay = monitorEventLoopDelay({ resolution: 10 });
  private readonly startedAt = Date.now();

  constructor() {
    this.loopDelay.enable();
  }

  record(route: string, status: number, micros: number): void {
    let stats = this.routes.get(route);
    if (!stats) this.routes.set(route, (stats = new RouteStats()));
    stats.record(status, micros);
  }

  snapshot() {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      routes: Object.fromEntries([...this.routes].map(([route, stats]) => [route, stats.summary()])),
      eventLoopDelayMs: {
        p50: this.loopDelay.percentile(50) / 1e6,
        p99: this.loopDelay.percentile(99) / 1e6,
        max: this.loopDelay.max / 1e6,
      },
      process: {
        rssMb: +(memory.rss / 1048576).toFixed(1),
        heapUsedMb: +(memory.heapUsed / 1048576).toFixed(1),
        cpuUserMs: Math.round(cpu.user / 1000),
        cpuSystemMs: Math.round(cpu.system / 1000),
        node: process.version,
      },
    };
  }

  close(): void {
    this.loopDelay.disable();
  }
}
