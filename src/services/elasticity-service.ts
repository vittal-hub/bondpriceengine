/**
 * Demand-side analytics for a bond issue, connecting the demand model to the pricing engine:
 *
 *   1. Elasticity model: given explicitly, or estimated from (price, quantity) observations.
 *   2. Clearing price P* = (S/A)^(1/ε) for issue size S, then the yield solver converts P*
 *      into the clearing yield: "the issue is exactly fully subscribed at this yield".
 *   3. Optionally, at a reference yield: the engine's fair clean price, the demand the model
 *      predicts at that price, and the subscription ratio (demand / issue size).
 *   4. Demand sensitivity to yield (chain rule): −ε × modified duration, per basis point.
 *
 * Quantities are in whatever unit the caller uses (e.g. INR crore of face). Prices are
 * clean prices per 100 of face.
 */
import {
  clearingPrice,
  createBond,
  createDemandModel,
  demandAt,
  demandYieldSensitivity,
  estimateConstantElasticity,
  LocalDate,
  parseObservations,
  priceFromYield,
  toDecimal,
  yieldFromPrice,
  type BondInput,
  type ConstantElasticityDemand,
  type ElasticityEstimate,
} from '../engine/index.js';
import type { CalendarRegistry } from './calendar-registry.js';
import { ServiceError } from './errors.js';
import type { BondReference, NumericInput } from './types.js';

export interface EstimateRequest {
  observations: { price: NumericInput; quantity: NumericInput }[];
}

export interface ClearingRequest extends BondReference {
  settlementDate: string;
  issueSize: NumericInput;
  model?: { scale: NumericInput; elasticity: NumericInput };
  observations?: { price: NumericInput; quantity: NumericInput }[];
  referenceYield?: NumericInput;
}

const D = 8; // decimals for model statistics in responses

function formatEstimate(e: ElasticityEstimate) {
  return {
    elasticity: e.model.elasticity.toFixed(D),
    scale: e.model.scale.toSignificantDigits(16).toString(),
    standardError: e.standardError.toFixed(D),
    confidence95: [e.confidence95[0].toFixed(D), e.confidence95[1].toFixed(D)],
    rSquared: e.rSquared.toFixed(D),
    observations: e.observations,
    downwardSloping: e.downwardSloping,
    method: 'OLS on ln(quantity) = ln(A) + elasticity * ln(price)',
  };
}

export class ElasticityService {
  constructor(
    private readonly calendars: CalendarRegistry,
    private readonly resolveBond: (ref: BondReference) => Promise<BondInput>,
  ) {}

  estimate(request: EstimateRequest) {
    return formatEstimate(estimateConstantElasticity(parseObservations(request.observations)));
  }

  async clearing(request: ClearingRequest) {
    const hasModel = request.model !== undefined;
    const hasObservations = request.observations !== undefined;
    if (hasModel === hasObservations) {
      throw new ServiceError('VALIDATION_ERROR', 400, 'Provide exactly one of "model" or "observations"');
    }
    let model: ConstantElasticityDemand;
    let estimate: ReturnType<typeof formatEstimate> | null = null;
    if (hasModel) {
      model = createDemandModel(request.model!.scale, request.model!.elasticity);
    } else {
      const fitted = estimateConstantElasticity(parseObservations(request.observations!));
      model = fitted.model;
      estimate = formatEstimate(fitted);
    }

    const bond = createBond(await this.resolveBond(request));
    const settlement = LocalDate.parse(request.settlementDate);
    const context = { calendar: this.calendars.get(bond.calendarId) };
    const issueSize = toDecimal(request.issueSize, 'issueSize');

    const clearingClean = clearingPrice(model, issueSize);
    const clearing = yieldFromPrice(bond, settlement, clearingClean, 'CLEAN', context);
    const modifiedDuration = clearing.valuation.risk.modifiedDuration;

    let atReference = null;
    if (request.referenceYield !== undefined) {
      const fair = priceFromYield(bond, settlement, request.referenceYield, context);
      const demand = demandAt(model, fair.cleanPrice);
      atReference = {
        yield: toDecimal(request.referenceYield, 'referenceYield').toString(),
        cleanPrice: fair.cleanPrice.toFixed(6),
        demand: demand.toFixed(4),
        subscriptionRatio: demand.div(issueSize).toFixed(6),
      };
    }

    return {
      bondId: bond.id,
      model: { scale: model.scale.toSignificantDigits(16).toString(), elasticity: model.elasticity.toFixed(D) },
      estimate,
      issueSize: issueSize.toString(),
      clearing: {
        cleanPrice: clearing.valuation.cleanPrice.toFixed(6),
        dirtyPrice: clearing.valuation.dirtyPrice.toFixed(6),
        yield: clearing.yield.toFixed(10),
        modifiedDuration: modifiedDuration.toFixed(6),
      },
      atReferenceYield: atReference,
      demandSensitivity: {
        percentPerBasisPoint: demandYieldSensitivity(model.elasticity, modifiedDuration).times('0.01').toFixed(6),
        explanation: '% change in quantity demanded for a +1 bp yield move = −elasticity × modified duration × 0.0001 × 100',
      },
    };
  }
}
