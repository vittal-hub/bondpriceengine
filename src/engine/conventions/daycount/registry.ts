import { EngineError } from '../../core/errors.js';
import { actualActualIcma } from './actual-actual-icma.js';
import { actual360, actual365Fixed } from './actual-fixed.js';
import { thirty360BondBasis, thirtyE360 } from './thirty-360.js';
import type { DayCountId, DayCounter } from './types.js';

const DAY_COUNTERS: Readonly<Record<DayCountId, DayCounter>> = Object.freeze({
  ACT_365_FIXED: actual365Fixed,
  ACT_360: actual360,
  THIRTY_360_BOND_BASIS: thirty360BondBasis,
  THIRTY_E_360: thirtyE360,
  ACT_ACT_ICMA: actualActualIcma,
});

export const DAY_COUNT_IDS = Object.freeze(Object.keys(DAY_COUNTERS) as DayCountId[]);

export function isDayCountId(value: string): value is DayCountId {
  return Object.prototype.hasOwnProperty.call(DAY_COUNTERS, value);
}

export function getDayCounter(id: string): DayCounter {
  if (!isDayCountId(id)) {
    throw new EngineError('UNKNOWN_DAY_COUNT', `Unsupported day-count convention '${id}'`, {
      supported: DAY_COUNT_IDS,
    });
  }
  return DAY_COUNTERS[id];
}
