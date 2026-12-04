/**
 * Errors raised by the service layer (things the pure engine cannot know about:
 * missing stored resources, conflicts, batch limits, data-freshness policy), and the
 * single place where any error is turned into a client-safe {code, message, details}.
 */
import { EngineError } from '../engine/index.js';

export type ServiceErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BATCH_TOO_LARGE'
  | 'MARKET_DATA_STALE'
  | 'INTERNAL_ERROR';

export class ServiceError extends Error {
  override readonly name = 'ServiceError';

  constructor(
    readonly code: ServiceErrorCode,
    readonly status: number,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}

export interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** An error raised while pricing on a worker thread, carried back as its serialised body. */
export class PricingItemError extends Error {
  override readonly name = 'PricingItemError';

  constructor(readonly body: ErrorBody) {
    super(body.message);
  }
}

/** Engine errors are all caused by the request's content, so they map to 422 Unprocessable. */
export function errorStatus(error: unknown): number {
  if (error instanceof ServiceError) return error.status;
  if (error instanceof EngineError) return 422;
  if (error instanceof PricingItemError) return error.body.code === 'INTERNAL_ERROR' ? 500 : 422;
  return 500;
}

/** Converts any thrown value into a safe body. Unknown errors never leak internals. */
export function toErrorBody(error: unknown): ErrorBody {
  if (error instanceof PricingItemError) return error.body;
  if (error instanceof ServiceError || error instanceof EngineError) {
    const details = Object.keys(error.details).length > 0 ? { ...error.details } : undefined;
    return { code: error.code, message: error.message, ...(details ? { details } : {}) };
  }
  return { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' };
}
