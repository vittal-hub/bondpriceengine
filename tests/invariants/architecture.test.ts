/**
 * Architectural invariants, enforced by the build rather than by convention:
 *  1. The engine imports nothing but its own modules and decimal.js (no express, mongoose,
 *     fs, http...), so it stays a standalone library usable from the API, CLI and workers.
 *  2. The engine never reads the clock or a random source, so it is deterministic.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ENGINE_ROOT = resolve(import.meta.dirname, '../../src/engine');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

const files = sourceFiles(ENGINE_ROOT);
const IMPORT = /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

describe('engine architecture', () => {
  it('has source files to check', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map((f) => [relative(ENGINE_ROOT, f), f]))('%s imports only engine modules and decimal.js', (_name, file) => {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2]!;
      if (specifier === 'decimal.js') continue;
      expect(specifier.startsWith('.'), `${specifier} is not a relative engine import`).toBe(true);
      const target = resolve(join(file, '..'), specifier);
      expect(target.startsWith(ENGINE_ROOT + sep), `${specifier} escapes src/engine`).toBe(true);
    }
  });

  it.each(files.map((f) => [relative(ENGINE_ROOT, f), f]))('%s does not use the clock or randomness', (_name, file) => {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // ignore comments
    expect(code).not.toMatch(/\bDate\.now\b|\bnew Date\b|\bMath\.random\b|\bperformance\.now\b|\bprocess\./);
  });
});
