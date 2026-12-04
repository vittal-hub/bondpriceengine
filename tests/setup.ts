import fc from 'fast-check';

// Property tests run with a fixed seed so CI failures are reproducible.
// Override with FC_SEED / FC_RUNS to explore further, e.g. FC_RUNS=5000 npm test.
fc.configureGlobal({
  seed: Number(process.env.FC_SEED ?? 20261204),
  numRuns: Number(process.env.FC_RUNS ?? 200),
});
