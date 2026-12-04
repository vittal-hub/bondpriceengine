import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../../src/version.js';

describe('versioning', () => {
  it('the engine version stamped on every result matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(ENGINE_VERSION).toBe(pkg.version);
  });

  it('every dependency is pinned to an exact version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>;
    for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      expect(range, `${name} must be pinned`).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('the Docker compile toolchain (tools/build) pins the same versions as the root package', () => {
    const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { devDependencies: Record<string, string> };
    const root = read('../../package.json').devDependencies;
    for (const [name, version] of Object.entries(read('../../tools/build/package.json').devDependencies)) {
      expect(version, name).toBe(root[name]);
    }
  });
});
