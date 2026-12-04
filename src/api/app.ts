/**
 * HTTP API. Thin by design: validate the shape, call one service method, return JSON.
 * No financial logic lives here.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { readSampleJson, type Container } from '../container.js';
import {
  ACCRUAL_ADJUSTMENTS,
  BUSINESS_DAY_CONVENTIONS,
  COUPON_FREQUENCIES,
  DAY_COUNT_IDS,
  DEFAULT_ROUNDING,
  STUB_TYPES,
} from '../engine/index.js';
import { errorStatus, ServiceError, toErrorBody } from '../services/errors.js';
import type { PriceRequest } from '../services/types.js';
import { ENGINE_VERSION } from '../version.js';
import {
  batchRequestSchema,
  bondInputSchema,
  cashFlowRequestSchema,
  clearingRequestSchema,
  estimateRequestSchema,
  limitQuerySchema,
  priceRequestSchema,
  snapshotSchema,
  spreadRequestSchema,
  yieldRequestSchema,
} from './schemas.js';

/** Parses with Zod; on failure throws a 400 listing every issue with its JSON path. */
export function validate<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ServiceError('VALIDATION_ERROR', 400, 'Request validation failed', {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message })),
    });
  }
  return parsed.data;
}

export function createApp(container: Container): express.Express {
  const { pricing, marketData, elasticity, calendars, metrics, logger, config, repos, batch, scheduleCache } = container;
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');

  // Request id + latency metrics for every request.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = process.hrtime.bigint();
    const requestId = (req.get('x-request-id') ?? randomUUID()).slice(0, 128);
    res.setHeader('x-request-id', requestId);
    res.on('finish', () => {
      const micros = Number((process.hrtime.bigint() - started) / 1000n);
      const route = req.route?.path ? `${req.method} ${req.baseUrl}${req.route.path}` : `${req.method} (unmatched)`;
      metrics.record(route, res.statusCode, micros);
      logger.debug({ requestId, route, status: res.statusCode, micros }, 'request');
    });
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  const api = express.Router();

  // ---- system ----
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok', engineVersion: ENGINE_VERSION, persistence: repos.kind, workerThreads: batch.threads });
  });
  api.get('/v1/metrics', (_req, res) => {
    res.json({
      ...metrics.snapshot(),
      // Workers keep their own caches (per-request hits appear in metadata.scheduleCache).
      scheduleCache: { ...scheduleCache.stats(), scope: batch.threads > 0 ? 'main thread only; workers cache separately' : 'all pricing' },
      workerPool: batch.stats(),
    });
  });
  api.get('/v1/reference', (_req, res) => {
    res.json({
      engineVersion: ENGINE_VERSION,
      dayCounts: DAY_COUNT_IDS,
      businessDayConventions: BUSINESS_DAY_CONVENTIONS,
      frequencies: COUPON_FREQUENCIES,
      stubTypes: STUB_TYPES,
      accrualAdjustments: ACCRUAL_ADJUSTMENTS,
      calendars: calendars.list().map(({ id, description, source }) => ({ id, description, source })),
      defaultRounding: DEFAULT_ROUNDING,
      limits: { maxBatchSize: config.maxBatchSize, marketDataMaxAgeDays: config.marketDataMaxAgeDays },
    });
  });

  // ---- pricing ----
  api.post('/v1/price', async (req, res) => {
    res.json(await pricing.price(validate(priceRequestSchema, req.body) as PriceRequest));
  });
  api.post('/v1/yield', async (req, res) => {
    res.json(await pricing.yield(validate(yieldRequestSchema, req.body)));
  });
  api.post('/v1/spread', async (req, res) => {
    res.json(await pricing.spread(validate(spreadRequestSchema, req.body)));
  });
  api.post('/v1/cashflows', async (req, res) => {
    res.json(await pricing.cashflows(validate(cashFlowRequestSchema, req.body)));
  });
  api.post('/v1/batch/price', async (req, res) => {
    const items = (req.body as { items?: unknown })?.items;
    if (Array.isArray(items) && items.length > config.maxBatchSize) {
      throw new ServiceError('BATCH_TOO_LARGE', 413, `Batch of ${items.length} exceeds the limit of ${config.maxBatchSize}`, {
        maxBatchSize: config.maxBatchSize,
      });
    }
    const body = validate(batchRequestSchema, req.body);
    // Validate each item on its own: a malformed item becomes an ERROR result, not a 400 for all.
    const checked = body.items.map((item) => {
      const parsed = priceRequestSchema.safeParse(item);
      return parsed.success ? (parsed.data as PriceRequest) : parsed.error;
    });
    const valid = checked.flatMap((c, index) => (c instanceof Error ? [] : [{ index, request: c }]));
    const outcome = valid.length > 0 ? await pricing.batch(valid.map((v) => v.request), body.detail ?? 'FULL') : null;
    const results = new Array(checked.length);
    valid.forEach((v, i) => (results[v.index] = { ...outcome!.results[i]!, index: v.index }));
    checked.forEach((c, index) => {
      if (c instanceof Error) {
        const issues = (c as z.ZodError).issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message }));
        results[index] = { index, status: 'ERROR', error: { code: 'VALIDATION_ERROR', message: 'Item validation failed', details: { issues } } };
      }
    });
    const failed = results.filter((r: { status: string }) => r.status === 'ERROR').length;
    res.json({
      summary: {
        total: results.length,
        succeeded: results.length - failed,
        failed,
        durationMicros: outcome?.summary.durationMicros ?? 0,
        workerThreads: batch.threads,
      },
      results,
      metadata: outcome?.metadata ?? null,
    });
  });

  // ---- term sheets ----
  api.post('/v1/bonds', async (req, res) => {
    const { created, bond } = await pricing.registerBond(validate(bondInputSchema, req.body));
    res.status(created ? 201 : 200).json(bond);
  });
  api.get('/v1/bonds', async (req, res) => {
    res.json(await pricing.listBonds(validate(limitQuerySchema, req.query).limit));
  });
  api.get('/v1/bonds/:id', async (req, res) => {
    res.json(await pricing.getBond(req.params.id as string));
  });

  // ---- market data ----
  api.post('/v1/market-data/snapshots', async (req, res) => {
    const { created, stored } = await marketData.create(validate(snapshotSchema, req.body));
    res.status(created ? 201 : 200).json(stored);
  });
  api.get('/v1/market-data/snapshots', async (req, res) => {
    const list = await marketData.list(validate(limitQuerySchema, req.query).limit);
    res.json(list.map(({ payload: _payload, ...summary }) => summary)); // listing omits curve data
  });
  api.get('/v1/market-data/snapshots/:id', async (req, res) => {
    res.json(await marketData.get(req.params.id as string));
  });

  // ---- demand / elasticity ----
  api.post('/v1/demand/estimate', (req, res) => {
    res.json(elasticity.estimate(validate(estimateRequestSchema, req.body)));
  });
  api.post('/v1/demand/clearing', async (req, res) => {
    res.json(await elasticity.clearing(validate(clearingRequestSchema, req.body)));
  });

  // ---- sample data (read-only, whitelisted; all clearly labelled SAMPLE/SIMULATED) ----
  const SAMPLE_FILES: Record<string, string> = {
    portfolio: 'portfolio.json',
    bonds: 'bonds.json',
    'demand-observations': 'demand-observations.json',
  };
  api.get('/v1/samples/:name', (req, res) => {
    const file = SAMPLE_FILES[req.params.name as string];
    if (!file) throw new ServiceError('NOT_FOUND', 404, `No sample named '${req.params.name}'`, { available: Object.keys(SAMPLE_FILES) });
    res.json(readSampleJson(file));
  });

  // ---- history ----
  api.get('/v1/pricing-history', async (req, res) => {
    res.json(await pricing.history(validate(limitQuerySchema, req.query).limit));
  });

  app.use('/api', api);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such API endpoint' } });
  });

  // Built dashboard (Phase 4), served from the same origin when present.
  const staticDir = config.staticDir ? resolve(config.staticDir) : '';
  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: 'index.html', maxAge: '1h' }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(resolve(staticDir, 'index.html')));
  }

  // Single error handler: every error becomes { error: { code, message, details? } }.
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    void _next;
    const parserType = (error as { type?: string })?.type;
    if (parserType === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON' } });
      return;
    }
    if (parserType === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds 25 MB' } });
      return;
    }
    const status = errorStatus(error);
    if (status >= 500) logger.error({ err: error, path: req.path }, 'unhandled error');
    res.status(status).json({ error: toErrorBody(error) });
  });

  return app;
}
