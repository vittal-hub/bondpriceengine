/**
 * Price elasticity of demand: estimate ε from (price, quantity) bids, then find the issue's
 * clearing price and yield. The fitted line is only the engine's returned model evaluated
 * for display; estimation and clearing are done by the engine.
 */
import { useEffect, useState } from 'react';
import { DemandChart } from '../components/charts';
import { Badge, Button, Card, ErrorBanner, Field, Input, Select, Stat, TextArea, pct, useAsync } from '../components/ui';
import { api } from '../lib/api';
import type { ClearingResponse, ElasticityEstimate } from '../lib/types';

function parseCsv(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !/^price/i.test(line))
    .map((line) => {
      const [price, quantity] = line.split(/[,\s]+/);
      return { price: price ?? '', quantity: quantity ?? '' };
    });
}

export function DemandPage() {
  const bonds = useAsync(() => api.bonds());
  const [csv, setCsv] = useState('');
  const [estimate, setEstimate] = useState<ElasticityEstimate | null>(null);
  const [clearing, setClearing] = useState<ClearingResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [bondId, setBondId] = useState('SAMPLE-CORP-AAA-8.45-2029');
  const [issueSize, setIssueSize] = useState('2600');
  const [referenceYield, setReferenceYield] = useState('0.0752');
  const [settlementDate, setSettlementDate] = useState('2026-12-07');

  useEffect(() => {
    api
      .sample<{ observations: { price: string; quantity: string }[] }>('demand-observations')
      .then((s) => setCsv(['price,quantity', ...s.observations.map((o) => `${o.price},${o.quantity}`)].join('\n')))
      .catch(setError);
  }, []);

  const observations = parseCsv(csv);
  async function run() {
    setError(null);
    try {
      setEstimate(await api.estimate(observations));
      setClearing(await api.clearing({ bondId, settlementDate, issueSize, observations, referenceYield: referenceYield || undefined }));
    } catch (e) {
      setError(e);
      setEstimate(null);
      setClearing(null);
    }
  }

  const points = observations.map((o) => ({ price: Number(o.price), quantity: Number(o.quantity) })).filter((o) => o.price > 0 && o.quantity > 0);
  const prices = points.map((p) => p.price);
  const fitted =
    estimate && points.length
      ? Array.from({ length: 40 }, (_, i) => {
          const lo = Math.min(...prices);
          const hi = Math.max(...prices);
          const price = lo + ((hi - lo) * i) / 39;
          return { price, quantity: Number(estimate.scale) * Math.pow(price, Number(estimate.elasticity)) };
        })
      : [];

  return (
    <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
      <div className="space-y-4">
        <Card title="Investor bids" subtitle={<><Badge>SIMULATED</Badge> price (clean, per 100), quantity (INR crore of face)</>}>
          <TextArea rows={14} value={csv} onChange={(e) => setCsv(e.target.value)} />
          <p className="mt-2 text-xs text-ink-3">{observations.length} observations · from scripts/generate-demand-sample.ts (true ε = −2.8)</p>
        </Card>
        <Card title="Issue">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Field label="Bond"><Select value={bondId} onChange={(e) => setBondId(e.target.value)} options={(bonds.data ?? []).map((b) => b.id)} /></Field>
            </div>
            <Field label="Issue size"><Input value={issueSize} onChange={(e) => setIssueSize(e.target.value)} /></Field>
            <Field label="Settlement"><Input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} /></Field>
            <div className="col-span-2">
              <Field label="Reference yield (optional)" hint="the engine prices the bond here and reports predicted demand"><Input value={referenceYield} onChange={(e) => setReferenceYield(e.target.value)} /></Field>
            </div>
          </div>
          <Button className="mt-4 w-full" onClick={run}>Estimate & clear</Button>
        </Card>
      </div>

      <div className="min-w-0 space-y-4">
        <ErrorBanner error={error} />
        {estimate && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Elasticity ε" value={estimate.elasticity} hint={`±${estimate.standardError} std. error`} />
              <Stat label="95% interval" value={`${Number(estimate.confidence95[0]).toFixed(3)} … ${Number(estimate.confidence95[1]).toFixed(3)}`} />
              <Stat label="R²" value={Number(estimate.rSquared).toFixed(4)} hint={`n = ${estimate.observations}`} />
              <Stat label="Demand slope" value={estimate.downwardSloping ? 'Downward ✓' : 'Not downward ✕'} />
            </div>
            <Card title="Demand curve" subtitle="ln Q = ln A + ε·ln P fitted by least squares. A 1% higher price changes demand by about ε%.">
              <DemandChart observations={points} fitted={fitted} />
            </Card>
          </>
        )}
        {clearing && (
          <Card title="Clearing the issue" subtitle="Where demand equals the issue size, and what that means as a yield (via the engine's yield solver).">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Clearing clean price" value={clearing.clearing.cleanPrice} hint={`dirty ${clearing.clearing.dirtyPrice}`} />
              <Stat label="Clearing yield" value={pct(clearing.clearing.yield)} hint={`mod. duration ${clearing.clearing.modifiedDuration}`} />
              <Stat label="Demand per +1 bp yield" value={`${clearing.demandSensitivity.percentPerBasisPoint}%`} hint="−ε × duration (chain rule)" />
              {clearing.atReferenceYield && (
                <Stat label={`Subscription at ${pct(clearing.atReferenceYield.yield, 2)}`} value={`${Number(clearing.atReferenceYield.subscriptionRatio).toFixed(3)}×`} hint={`fair clean ${clearing.atReferenceYield.cleanPrice}, demand ${clearing.atReferenceYield.demand}`} />
              )}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
