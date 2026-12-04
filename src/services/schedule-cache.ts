/**
 * LRU cache of generated cash-flow schedules.
 *
 * A schedule depends only on the term sheet and its calendar, never on settlement date or
 * market data, so it can be reused across every pricing of the same bond. Schedules are
 * deeply frozen by the engine, so sharing one object between requests is safe.
 * Keyed by the hash of the *normalised* term sheet, so "100" and 100 share an entry.
 * A JavaScript Map keeps insertion order, which gives LRU eviction in O(1).
 */
import type { Schedule } from '../engine/index.js';

export class ScheduleCache {
  private readonly entries = new Map<string, Schedule>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries: number) {}

  getOrCreate(key: string, create: () => Schedule): { schedule: Schedule; hit: boolean } {
    const cached = this.entries.get(key);
    if (cached) {
      this.hits++;
      this.entries.delete(key); // move to most-recently-used position
      this.entries.set(key, cached);
      return { schedule: cached, hit: true };
    }
    this.misses++;
    const schedule = create();
    if (this.maxEntries > 0) {
      this.entries.set(key, schedule);
      if (this.entries.size > this.maxEntries) {
        this.entries.delete(this.entries.keys().next().value as string);
      }
    }
    return { schedule, hit: false };
  }

  stats(): { size: number; maxEntries: number; hits: number; misses: number; hitRate: number } {
    const total = this.hits + this.misses;
    return { size: this.entries.size, maxEntries: this.maxEntries, hits: this.hits, misses: this.misses, hitRate: total ? this.hits / total : 0 };
  }
}
