/**
 * Vite preload dependency-table contract (Issue #2290/t5).
 *
 * Vite 8 emits a per-chunk `const __vite__mapDeps = ...` table whenever a
 * chunk has dynamic imports. The dedup assessment recorded in `vite.config.ts`
 * concluded that no lossless configuration centralises those tables, so the
 * build keeps the default inline tables and full module preloading. These
 * cases pin that decision and verify the emitted preload output instead of
 * trusting an unverified comment:
 *
 * - the exported config does not switch to a lossy preload mode;
 * - a real build keeps every table self-contained in the chunk that uses it;
 * - every table entry resolves to an emitted asset and every call index stays
 *   inside its table;
 * - `index.html` still emits modulepreload links.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../../vite.config';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const MAP_DEPS_DEFINITION = /const __vite__mapDeps=\([^;]+\);/g;
const MAP_DEPS_TABLE = /m\.f=(\[[^\]]*\])/;
const MAP_DEPS_CALL = /__vite__mapDeps\(\[([^\]]*)\]\)/g;

function buildFailure(result: ReturnType<typeof spawnSync>): string {
  return [
    `vite build failed: ${String(result.error)}`,
    String(result.stdout),
    String(result.stderr),
  ].join('\n');
}

describe('Vite preload dependency table contract', () => {
  it('keeps module preloading enabled and avoids lossy dedupe options', () => {
    const modulePreload = config.build?.modulePreload;
    expect(modulePreload).not.toBe(false);
    if (modulePreload !== undefined && typeof modulePreload === 'object') {
      expect(modulePreload.polyfill).not.toBe(false);
      // Filtering dependencies changes preload semantics, so it cannot be the
      // lossless dedupe strategy this config skipped.
      expect(modulePreload.resolveDependencies).toBeUndefined();
    }
    // Both options were evaluated and rejected: chunkImportMap does not shrink
    // the inline tables, and renderBuiltUrl leaves them inline as well.
    expect(config.build?.chunkImportMap).toBeFalsy();
    expect(config.experimental?.renderBuiltUrl).toBeUndefined();
  });

  it('records the dedupe assessment next to the build configuration', () => {
    const source = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    expect(source).toContain('__vite__mapDeps');
    expect(source).toContain('modulePreload');
    expect(source).toContain('chunkImportMap');
  });

  it(
    'emits self-contained preload tables and modulepreload links',
    () => {
      const outDir = mkdtempSync(join(tmpdir(), 'vite-preload-deps-'));
      try {
        const result = spawnSync(
          process.execPath,
          [VITE_BIN, 'build', '--outDir', outDir, '--emptyOutDir'],
          {
            cwd: ROOT,
            encoding: 'utf8',
            // Match `npm run build`, which runs without vitest's NODE_ENV=test,
            // and pin the default base so a caller's deployment base cannot
            // change the emitted table URLs this case validates.
            env: { ...process.env, NODE_ENV: 'production', PAGES_BASE_PATH: '' },
            timeout: 120_000,
          },
        );
        expect(result.error, buildFailure(result)).toBeUndefined();
        expect(result.status, buildFailure(result)).toBe(0);

        const assetsDir = join(outDir, 'assets');
        const emitted = new Set(readdirSync(assetsDir));
        const chunks = readdirSync(assetsDir).filter((name) =>
          name.endsWith('.js'),
        );
        let tableCount = 0;
        let callCount = 0;

        for (const chunkName of chunks) {
          const code = readFileSync(join(assetsDir, chunkName), 'utf8');
          const definitions = code.match(MAP_DEPS_DEFINITION) ?? [];
          const calls = [...code.matchAll(MAP_DEPS_CALL)];

          if (calls.length === 0) {
            expect(definitions, chunkName).toEqual([]);
            continue;
          }

          // The tables stay inline per chunk: no shared runtime table exists
          // to hoist them into, and a chunk must never reference a table it
          // does not define.
          expect(
            definitions,
            `${chunkName} must define its own inline preload table`,
          ).toHaveLength(1);
          const table = definitions[0]?.match(MAP_DEPS_TABLE);
          expect(table, chunkName).not.toBeNull();
          const tableJson = table?.[1];
          expect(tableJson, chunkName).toBeDefined();
          const urls = JSON.parse(tableJson ?? '[]') as string[];
          expect(urls.length, chunkName).toBeGreaterThan(0);
          for (const url of urls) {
            expect(
              emitted.has(url.replace(/^assets\//, '')),
              `${chunkName} preloads a missing asset: ${url}`,
            ).toBe(true);
          }

          for (const call of calls) {
            const rawIndices = call[1];
            expect(rawIndices, chunkName).toBeDefined();
            const indices =
              rawIndices === undefined || rawIndices === ''
                ? []
                : rawIndices.split(',').map(Number);
            expect(indices.length, chunkName).toBeGreaterThan(0);
            for (const index of indices) {
              expect(
                Number.isInteger(index) && index >= 0 && index < urls.length,
                `${chunkName} preload index ${index} is outside ${urls.length} entries`,
              ).toBe(true);
            }
          }

          tableCount += definitions.length;
          callCount += calls.length;
        }

        expect(tableCount).toBeGreaterThan(0);
        expect(callCount).toBeGreaterThan(0);

        const html = readFileSync(join(outDir, 'index.html'), 'utf8');
        expect(html).toMatch(/<link rel="modulepreload"[^>]*>/);
      } finally {
        rmSync(outDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
