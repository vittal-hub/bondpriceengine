/**
 * Every failure inside the engine is an EngineError with a stable, machine-readable
 * code. The API layer maps codes to HTTP statuses; the engine never knows about HTTP.
 */
export type EngineErrorCode =
  | 'INVALID_DATE'
  | 'INVALID_INTERVAL'
  | 'INVALID_NUMBER'
  | 'INVALID_TERM_SHEET'
  | 'INVALID_SETTLEMENT'
  | 'INVALID_YIELD'
  | 'INVALID_PRICE'
  | 'UNKNOWN_DAY_COUNT'
  | 'UNKNOWN_CALENDAR'
  | 'MISSING_REFERENCE_PERIOD'
  | 'SCHEDULE_GENERATION_FAILED'
  | 'NO_BUSINESS_DAY'
  | 'SOLVER_FAILED'
  | 'INVALID_MARKET_DATA'
  | 'MARKET_DATA_MISSING'
  | 'INVALID_DEMAND_DATA';

export class EngineError extends Error {
  override readonly name = 'EngineError';

  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}
