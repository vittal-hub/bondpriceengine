import { pino, type Logger } from 'pino';

export type { Logger };

/** Structured JSON logs (one line per event), cheap enough to leave on in production. */
export function createLogger(level: string): Logger {
  return pino({ level, base: { service: 'bond-pricing-engine' }, timestamp: pino.stdTimeFunctions.isoTime });
}
