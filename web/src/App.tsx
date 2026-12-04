import { useEffect, useState } from 'react';
import { BatchPage } from './pages/BatchPage';
import { DemandPage } from './pages/DemandPage';
import { MarketDataPage } from './pages/MarketDataPage';
import { MonitorPage } from './pages/MonitorPage';
import { OverviewPage } from './pages/OverviewPage';
import { PricerPage } from './pages/PricerPage';

const PAGES = [
  { id: 'overview', label: 'Overview' },
  { id: 'pricer', label: 'Bond pricer' },
  { id: 'batch', label: 'Batch pricing' },
  { id: 'market', label: 'Market data' },
  { id: 'demand', label: 'Demand elasticity' },
  { id: 'monitor', label: 'Metrics & history' },
] as const;
type PageId = (typeof PAGES)[number]['id'];

const fromHash = (): PageId => {
  const id = window.location.hash.slice(1);
  return (PAGES.find((p) => p.id === id)?.id ?? 'overview') as PageId;
};

function readTheme(): 'light' | 'dark' | null {
  try {
    const t = localStorage.getItem('theme');
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
}

export function App() {
  const [page, setPage] = useState<PageId>(fromHash);
  const [theme, setTheme] = useState<'light' | 'dark' | null>(readTheme);

  useEffect(() => {
    const onHash = () => setPage(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try {
      if (theme) localStorage.setItem('theme', theme);
    } catch {
      /* storage unavailable: the theme still applies for this session */
    }
  }, [theme]);

  const go = (id: string) => (window.location.hash = id);
  const isDark = theme === 'dark' || (theme === null && window.matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-accent-ink">
              <svg viewBox="0 0 32 32" className="h-5 w-5"><path d="M7 22 L13 15 L18 19 L25 10" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
            <div>
              <div className="text-sm font-semibold text-ink">Bond Pricing Engine</div>
              <div className="text-xs text-ink-3">Deterministic · 34-digit decimal</div>
            </div>
          </div>
          <nav className="ml-4 hidden gap-1 lg:flex">
            {PAGES.map((p) => (
              <button
                key={p.id}
                onClick={() => go(p.id)}
                className={`rounded-lg px-3 py-1.5 text-sm ${page === p.id ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
              >
                {p.label}
              </button>
            ))}
          </nav>
          <button
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
            className="ml-auto rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink-2 hover:bg-surface-2"
            aria-label="Toggle colour theme"
          >
            {isDark ? '☀ Light' : '☾ Dark'}
          </button>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-4 pb-2 lg:hidden">
          {PAGES.map((p) => (
            <button key={p.id} onClick={() => go(p.id)} className={`shrink-0 rounded-lg px-3 py-1.5 text-sm ${page === p.id ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2'}`}>
              {p.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 py-5">
        {page === 'overview' && <OverviewPage go={go} />}
        {page === 'pricer' && <PricerPage />}
        {page === 'batch' && <BatchPage />}
        {page === 'market' && <MarketDataPage />}
        {page === 'demand' && <DemandPage />}
        {page === 'monitor' && <MonitorPage />}
      </main>
    </div>
  );
}
