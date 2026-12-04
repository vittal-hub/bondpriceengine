import type express from 'express';
import { createApp } from '../../src/api/app.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { createContainer, readSampleJson, type Container } from '../../src/container.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryRepositories } from '../../src/infra/repositories/memory.js';

export const SETTLE = '2026-12-07';
export const FIXED_NOW = new Date('2026-12-04T10:00:00.000Z');

export interface Harness {
  app: express.Express;
  container: Container;
}

export async function startHarness(overrides: Partial<AppConfig> = {}): Promise<Harness> {
  const config = loadConfig({
    workerThreads: 0,
    mongoUri: '',
    seedSampleData: true,
    maxBatchSize: 1000,
    marketDataMaxAgeDays: 7,
    logLevel: 'silent',
    staticDir: '',
    ...overrides,
  });
  const container = await createContainer(config, {
    logger: createLogger('silent'),
    clock: () => FIXED_NOW,
    repos: createMemoryRepositories(),
  });
  return { app: createApp(container), container };
}

export const demandSample = () =>
  readSampleJson<{ observations: { price: string; quantity: string }[]; trueModel: { elasticity: number } }>('demand-observations.json');
