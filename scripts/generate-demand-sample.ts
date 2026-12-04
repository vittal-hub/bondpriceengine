/**
 * Generates SIMULATED investor demand observations for the elasticity demo.
 *
 * Model: Q = A · P^ε · exp(noise), with ε = −2.8, A chosen so Q(100) = 2,500 (INR crore
 * of face), noise ~ Normal(0, 3%). Seeded PRNG ⇒ the committed file is reproducible:
 *   npx tsx scripts/generate-demand-sample.ts
 * This is test data for the estimator, not a claim about real investor behaviour.
 */
import { writeFileSync } from 'node:fs';

const SEED = 20261204;
const TRUE_ELASTICITY = -2.8;
const DEMAND_AT_PAR = 2500;
const NOISE_SD = 0.03;
const COUNT = 40;

// mulberry32: tiny, well-known 32-bit seeded PRNG.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(SEED);
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()); // Box-Muller
const scale = DEMAND_AT_PAR / Math.pow(100, TRUE_ELASTICITY);

const observations = Array.from({ length: COUNT }, () => {
  const price = 96 + random() * 8; // clean prices between 96 and 104
  const quantity = scale * Math.pow(price, TRUE_ELASTICITY) * Math.exp(NOISE_SD * normal());
  return { price: price.toFixed(4), quantity: quantity.toFixed(2) };
});

const out = new URL('../data/sample/demand-observations.json', import.meta.url);
writeFileSync(
  out,
  JSON.stringify(
    {
      dataSource: 'SIMULATED',
      generator: 'scripts/generate-demand-sample.ts',
      seed: SEED,
      trueModel: { elasticity: TRUE_ELASTICITY, scale: scale.toPrecision(12), noiseSd: NOISE_SD },
      bondId: 'SAMPLE-CORP-AAA-8.45-2029',
      unit: 'quantity = INR crore of face value bid; price = clean price per 100',
      observations,
    },
    null,
    2,
  ) + '\n',
);
console.log(`wrote ${COUNT} simulated observations to ${out.pathname}`);
