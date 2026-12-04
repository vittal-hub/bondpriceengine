/**
 * Batch pricing on a pool of worker threads.
 *
 * Why threads: Node runs JavaScript on one thread. Pricing is pure CPU work (~0.3-1 ms per
 * bond in decimal arithmetic), so a 10,000-bond batch on the main thread would freeze the
 * server for seconds. Piscina spreads chunks over N workers; the event loop stays free.
 *
 * Order and association: each item carries its original index, results are written back
 * into a pre-sized array by that index, so output[i] always belongs to input[i] no matter
 * which worker finished first.
 *
 * Small batches run inline: posting work to a thread costs more than pricing a few bonds.
 * Both paths call the same executeBatchItems(), so results are identical.
 */
import os from 'node:os';
import { Piscina } from 'piscina';
import type { MarketSnapshotInput } from '../engine/index.js';
import type { CalendarDefinition, CalendarRegistry } from './calendar-registry.js';
import { executeBatchItems, type CoreDependencies } from './pricing-core.js';
import type { BatchItemResult, ResolvedPriceItem } from './types.js';
import type { WorkerData, WorkerTask } from './worker/pricing-worker.js';

export interface BatchServiceOptions {
  readonly threads: number;
  readonly calendars: CalendarRegistry;
  readonly scheduleCacheSize: number;
  /** Batches smaller than this run on the calling thread. */
  readonly inlineThreshold?: number;
}

// Running from TypeScript source (tsx, vitest) the worker is a .ts file and needs the tsx
// loader; from the compiled build it is plain .js.
const runningFromSource = import.meta.url.endsWith('.ts');
const workerFile = new URL(`./worker/pricing-worker.${runningFromSource ? 'ts' : 'js'}`, import.meta.url);

export class BatchService {
  private readonly pool: Piscina | null;
  private readonly inlineThreshold: number;

  constructor(
    private readonly options: BatchServiceOptions,
    private readonly inlineDeps: CoreDependencies,
  ) {
    this.inlineThreshold = options.inlineThreshold ?? 16;
    this.pool =
      options.threads > 0
        ? new Piscina({
            filename: workerFile.href,
            minThreads: Math.min(options.threads, os.availableParallelism()),
            maxThreads: options.threads,
            idleTimeout: 60_000,
            execArgv: runningFromSource ? ['--import', 'tsx'] : [],
            workerData: {
              calendars: options.calendars.customDefinitions() satisfies CalendarDefinition[],
              scheduleCacheSize: options.scheduleCacheSize,
            } satisfies WorkerData,
          })
        : null;
  }

  get threads(): number {
    return this.pool ? this.options.threads : 0;
  }

  /**
   * Prices one item on a worker when the pool exists. Single API requests use this so that
   * concurrent requests spread over all cores instead of queueing on the main thread.
   * Same executeBatchItems() as everywhere else, so the result is identical to inline pricing.
   */
  async runOne(item: ResolvedPriceItem, snapshot: { hash: string; payload: MarketSnapshotInput } | null): Promise<BatchItemResult> {
    if (!this.pool) return executeBatchItems([item], this.inlineDeps)[0]!;
    const task: WorkerTask = { items: [item], snapshots: snapshot ? { [snapshot.hash]: snapshot.payload } : {} };
    return ((await this.pool.run(task)) as BatchItemResult[])[0]!;
  }

  async run(items: readonly ResolvedPriceItem[], snapshots: ReadonlyMap<string, MarketSnapshotInput>): Promise<BatchItemResult[]> {
    if (!this.pool || items.length < this.inlineThreshold) {
      return executeBatchItems(items, this.inlineDeps);
    }
    // ~4 chunks per thread balances load (bonds differ in cost) against messaging overhead.
    const chunkSize = Math.max(1, Math.min(250, Math.ceil(items.length / (this.options.threads * 4))));
    const chunks: ResolvedPriceItem[][] = [];
    for (let i = 0; i < items.length; i += chunkSize) chunks.push(items.slice(i, i + chunkSize));

    const results: BatchItemResult[] = new Array(items.length);
    const positionOf = new Map(items.map((item, position) => [item.index, position]));
    await Promise.all(
      chunks.map(async (chunk) => {
        const needed: Record<string, MarketSnapshotInput> = {};
        for (const item of chunk) {
          if (item.pricing.method === 'CURVE') needed[item.pricing.snapshotHash] = snapshots.get(item.pricing.snapshotHash)!;
        }
        const chunkResults = (await this.pool!.run({ items: chunk, snapshots: needed } satisfies WorkerTask)) as BatchItemResult[];
        for (const result of chunkResults) results[positionOf.get(result.index)!] = result;
      }),
    );
    return results;
  }

  stats(): { threads: number; completed: number; queueSize: number; utilization: number } | { threads: 0 } {
    if (!this.pool) return { threads: 0 };
    return { threads: this.options.threads, completed: this.pool.completed, queueSize: this.pool.queueSize, utilization: this.pool.utilization };
  }

  async close(): Promise<void> {
    await this.pool?.destroy();
  }
}
