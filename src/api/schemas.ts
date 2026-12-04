/**
 * Request schemas (Zod). Two-stage validation:
 *   1. Here: shape and types (field present? string? known enum value?) → 400 with every issue.
 *   2. Engine: financial meaning (maturity after issue? date exists? yield in domain?) → 422.
 * Numbers may be sent as strings (recommended, no float rounding in JSON) or JSON numbers.
 */
import { z } from 'zod';
import {
  ACCRUAL_ADJUSTMENTS,
  BUSINESS_DAY_CONVENTIONS,
  DAY_COUNT_IDS,
  MARKET_DATA_SOURCES,
  STUB_TYPES,
} from '../engine/index.js';

const numeric = z.union([z.string().trim().min(1).max(64), z.number()]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date in YYYY-MM-DD format');
const identifier = z.string().min(1).max(64);
const tuple = <T extends string>(values: readonly T[]) => values as unknown as [T, ...T[]];

export const bondInputSchema = z.strictObject({
  kind: z.enum(['FIXED_RATE', 'ZERO_COUPON']),
  id: identifier,
  currency: z.string().length(3),
  faceValue: numeric,
  couponRate: numeric.optional(),
  issueDate: isoDate,
  maturityDate: isoDate,
  frequency: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(12)]),
  dayCount: z.enum(tuple(DAY_COUNT_IDS)),
  businessDayConvention: z.enum(tuple(BUSINESS_DAY_CONVENTIONS)),
  maturityBusinessDayConvention: z.enum(tuple(BUSINESS_DAY_CONVENTIONS)).optional(),
  calendarId: identifier,
  endOfMonth: z.boolean().optional(),
  stub: z.enum(tuple(STUB_TYPES)).optional(),
  firstCouponDate: isoDate.nullable().optional(),
  accrualAdjustment: z.enum(tuple(ACCRUAL_ADJUSTMENTS)).optional(),
  redemptionPercent: numeric.optional(),
});

const roundingSchema = z
  .strictObject({
    priceDecimals: z.number().int().min(0).max(30),
    amountDecimals: z.number().int().min(0).max(30),
    yieldDecimals: z.number().int().min(0).max(30),
    riskDecimals: z.number().int().min(0).max(30),
    factorDecimals: z.number().int().min(0).max(30),
  })
  .partial();

const bondReference = {
  bond: bondInputSchema.optional(),
  bondId: identifier.optional(),
};
const exactlyOneBond = (value: { bond?: unknown; bondId?: unknown }) => (value.bond === undefined) !== (value.bondId === undefined);
const exactlyOneBondMessage = { message: 'Provide exactly one of "bond" (inline term sheet) or "bondId" (stored term sheet)', path: ['bond'] };

const pricingSchema = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('YIELD'), yield: numeric }),
  z.strictObject({ method: z.literal('CURVE'), snapshotId: identifier, curveId: identifier, spreadBps: numeric.optional() }),
]);

export const priceRequestSchema = z
  .strictObject({
    ...bondReference,
    requestId: z.string().max(128).optional(),
    settlementDate: isoDate,
    pricing: pricingSchema,
    rounding: roundingSchema.optional(),
    allowStaleMarketData: z.boolean().optional(),
  })
  .refine(exactlyOneBond, exactlyOneBondMessage);

export const yieldRequestSchema = z
  .strictObject({
    ...bondReference,
    settlementDate: isoDate,
    price: numeric,
    priceType: z.enum(['CLEAN', 'DIRTY']),
    rounding: roundingSchema.optional(),
  })
  .refine(exactlyOneBond, exactlyOneBondMessage);

export const spreadRequestSchema = z
  .strictObject({
    ...bondReference,
    settlementDate: isoDate,
    price: numeric,
    priceType: z.enum(['CLEAN', 'DIRTY']),
    snapshotId: identifier,
    curveId: identifier,
    rounding: roundingSchema.optional(),
    allowStaleMarketData: z.boolean().optional(),
  })
  .refine(exactlyOneBond, exactlyOneBondMessage);

export const cashFlowRequestSchema = z
  .strictObject({ ...bondReference, settlementDate: isoDate.optional() })
  .refine(exactlyOneBond, exactlyOneBondMessage);

/** Items are validated individually by the service so one malformed item fails alone. */
export const batchRequestSchema = z.strictObject({
  description: z.string().max(500).optional(),
  /** SUMMARY omits per-item cash flows (~13 KB each): recommended for large batches. */
  detail: z.enum(['FULL', 'SUMMARY']).optional(),
  items: z.array(z.unknown()).min(1),
});

export const snapshotSchema = z.strictObject({
  id: identifier,
  asOf: isoDate,
  source: z.enum(tuple(MARKET_DATA_SOURCES)),
  description: z.string().max(500).optional(),
  curves: z
    .array(
      z.strictObject({
        id: identifier,
        currency: z.string().length(3),
        compounding: z.literal('CONTINUOUS').optional(),
        interpolation: z.literal('LINEAR_ZERO').optional(),
        pillars: z.array(z.strictObject({ tenorYears: numeric, zeroRate: numeric })).min(1).max(200),
      }),
    )
    .min(1)
    .max(50),
});

const observationsSchema = z.array(z.strictObject({ price: numeric, quantity: numeric })).min(3).max(5000);

export const estimateRequestSchema = z.strictObject({ observations: observationsSchema });

export const clearingRequestSchema = z
  .strictObject({
    ...bondReference,
    settlementDate: isoDate,
    issueSize: numeric,
    model: z.strictObject({ scale: numeric, elasticity: numeric }).optional(),
    observations: observationsSchema.optional(),
    referenceYield: numeric.optional(),
  })
  .refine(exactlyOneBond, exactlyOneBondMessage)
  .refine((v) => (v.model === undefined) !== (v.observations === undefined), {
    message: 'Provide exactly one of "model" or "observations"',
    path: ['model'],
  });

export const limitQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(1000).default(50) });
