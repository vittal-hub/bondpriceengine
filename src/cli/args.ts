/** Minimal `--flag value` / `--switch` parser; avoids a dependency for two small CLIs. */
export function parseArgs(argv: readonly string[]): Map<string, string | true> {
  const args = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) throw new Error(`Unexpected argument '${token}'`);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args.set(token.slice(2), next);
      i++;
    } else {
      args.set(token.slice(2), true);
    }
  }
  return args;
}

/** Renders rows as an aligned text table. */
export function table(headers: string[], rows: (string | number)[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length)));
  const line = (cells: (string | number)[]) =>
    cells.map((c, i) => (typeof c === 'number' || /^-?[\d.]+$/.test(String(c)) ? String(c).padStart(widths[i]!) : String(c).padEnd(widths[i]!))).join('  ');
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}
