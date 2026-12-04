/**
 * Worker-thread entry point for batch pricing (run by Piscina).
 *
 * Each worker owns its calendars, parsed-snapshot cache and schedule cache: nothing is
 * shared with other threads, so there is no shared mutable state to corrupt. Tasks carry
 * plain JSON only. The pricing itself is the same executeBatchItems() the main thread uses.
 */
import { workerData } from 'node:worker_threads';
import { createMarketSnapshot, type MarketSnapshot, type MarketSnapshotInput } from '../../engine/index.js';
import { CalendarRegistry, type CalendarDefinition } from '../calendar-registry.js';
import { executeBatchItems } from '../pricing-core.js';
import { ScheduleCache } from '../schedule-cache.js';
import type { BatchItemResult, ResolvedPriceItem } from '../types.js';

export interface WorkerData {
  calendars: CalendarDefinition[];
  scheduleCacheSize: number;
}

export interface WorkerTask {
  items: ResolvedPriceItem[];
  /** Snapshot payloads by content hash, only those this task needs. */
  snapshots: Record<string, MarketSnapshotInput>;
}

const config = workerData as WorkerData;
const calendars = new CalendarRegistry(config.calendars);
const scheduleCache = new ScheduleCache(config.scheduleCacheSize);
const snapshots = new Map<string, MarketSnapshot>();

export default function priceTask(task: WorkerTask): BatchItemResult[] {
  for (const [hash, payload] of Object.entries(task.snapshots)) {
    if (!snapshots.has(hash)) snapshots.set(hash, createMarketSnapshot(payload));
  }
  return executeBatchItems(task.items, {
    calendars,
    scheduleCache,
    snapshotByHash: (hash) => {
      const snapshot = snapshots.get(hash);
      if (!snapshot) throw new Error(`Snapshot ${hash} missing from worker task`);
      return snapshot;
    },
  });
}
