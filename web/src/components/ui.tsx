import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';

export function Card({ title, subtitle, actions, children, className = '' }: { title?: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <div className="text-xs text-ink-3">{label}</div>
      <div className="num mt-1 text-lg font-semibold text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-ink-3">{hint}</div>}
    </div>
  );
}

export function Button({ variant = 'primary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' }) {
  const styles =
    variant === 'primary'
      ? 'bg-accent text-accent-ink hover:opacity-90'
      : 'border border-line bg-surface text-ink hover:bg-surface-2';
  return (
    <button
      {...props}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
    />
  );
}

const control = 'w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${control} num ${props.className ?? ''}`} />;
}

export function Select({ options, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: (string | { value: string; label: string })[] }) {
  return (
    <select {...props} className={`${control} ${props.className ?? ''}`}>
      {options.map((o) => {
        const { value, label } = typeof o === 'string' ? { value: o, label: o } : o;
        return (
          <option key={value} value={value}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${control} font-mono text-xs ${props.className ?? ''}`} />;
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'good' | 'critical' | 'accent'; children: ReactNode }) {
  const styles = {
    neutral: 'bg-surface-2 text-ink-2',
    good: 'bg-good-bg text-good',
    critical: 'bg-critical-bg text-critical',
    accent: 'bg-surface-2 text-accent',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${styles}`}>{children}</span>;
}

/** Shows an API error with its code and every validation issue (Zod paths or engine fields). */
export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const body = error instanceof ApiError ? error.body : { code: 'ERROR', message: String((error as Error)?.message ?? error) };
  const issues = (body.details?.issues as { path?: string; field?: string; message: string }[] | undefined) ?? [];
  return (
    <div role="alert" className="rounded-lg border border-critical/40 bg-critical-bg p-3 text-sm text-ink">
      <div className="flex items-center gap-2">
        <Badge tone="critical">✕ {body.code}</Badge>
        <span>{body.message}</span>
      </div>
      {issues.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-ink-2">
          {issues.map((issue, i) => (
            <li key={i}>
              <code>{issue.path ?? issue.field}</code>: {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  render: (row: T) => ReactNode;
}

export function DataTable<T>({ columns, rows, maxHeight = 420, empty = 'No rows' }: { columns: Column<T>[]; rows: T[]; maxHeight?: number; empty?: string }) {
  return (
    <div className="overflow-auto rounded-lg border border-line" style={{ maxHeight }}>
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-surface-2">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`whitespace-nowrap px-2.5 py-2 font-medium text-ink-2 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-2.5 py-6 text-center text-ink-3">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-line hover:bg-surface-2">
              {columns.map((c) => (
                <td key={c.key} className={`num whitespace-nowrap px-2.5 py-1.5 text-ink ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SampleNotice({ children }: { children?: ReactNode }) {
  return (
    <p className="text-xs text-ink-3">
      <Badge>SAMPLE</Badge> {children ?? 'Sample bonds, curves and calendars are illustrative, not real market data.'}
    </p>
  );
}

/** Loads data on mount (and on reload()), tracking loading and error state. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(() => {
    setLoading(true);
    run()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, [run]);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

export const pct = (decimal: string | number, digits = 4) => `${(Number(decimal) * 100).toFixed(digits)}%`;
export const ms = (micros: number) => (micros >= 1000 ? `${(micros / 1000).toFixed(1)} ms` : `${micros} µs`);
