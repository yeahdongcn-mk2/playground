import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveViteBase } from '../../vite.config';
import {
  PAGES_BASE_PATH,
  PAGES_BASE_PATH_ENV,
  PagesDeployError,
} from '../../scripts/lib/pages-deploy.mjs';

/**
 * Build-side half of the Pages deployment contract (Issue #1049, work0-t2).
 *
 * `vite.config.ts` delegates the `PAGES_BASE_PATH` parsing to
 * `scripts/lib/pages-deploy.mjs`; these cases pin the observed behavior instead
 * of duplicating the normalization rules, so the tests cannot silently drift
 * from the deployment contract.
 *
 * The config cases import `vite.config.ts` again after stubbing the environment,
 * so they observe the `base` the module really exports instead of comparing it
 * with the same resolver it is built from (a comparison that stays true even
 * when `base` ignores the environment). The build case then runs the real Vite
 * build into a throw-away outDir and reads the emitted `index.html`, proving
 * that the asset attributes and the preview-image meta tags stay below the
 * sub-path.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

/**
 * Import a fresh copy of `vite.config.ts` with `env` installed over
 * `process.env`.
 *
 * `vi.resetModules()` is required because a plain import is cached: the module
 * evaluates `base: resolveViteBase()` once, when it is first loaded.
 */
async function loadViteConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) {
    // Vitest deletes the variable when the value is undefined, which is how a
    // test expresses "PAGES_BASE_PATH is not set".
    vi.stubEnv(name, value);
  }
  const { default: config } = await import('../../vite.config');
  return config;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('vite base from PAGES_BASE_PATH', () => {
  it('emits /playground/ URLs for the GitHub Pages build', () => {
    expect(PAGES_BASE_PATH).toBe('/playground/');
    expect(resolveViteBase({ PAGES_BASE_PATH: ' /playground/ ' })).toBe(PAGES_BASE_PATH);
  });

  it('loads /playground/ into the exported Vite config', async () => {
    const config = await loadViteConfig({ [PAGES_BASE_PATH_ENV]: PAGES_BASE_PATH });

    // Hard-coded on purpose: comparing `config.base` with
    // `resolveViteBase(process.env)` would stay true for any implementation
    // that derives both values the same way.
    expect(config.base).toBe('/playground/');
  });

  it('keeps the exported Vite config at / when PAGES_BASE_PATH is missing or blank', async () => {
    for (const value of [undefined, '', '   ']) {
      const config = await loadViteConfig({ [PAGES_BASE_PATH_ENV]: value });
      expect(config.base, `PAGES_BASE_PATH=${JSON.stringify(value)}`).toBe('/');
    }
  });

  it('normalizes a relative PAGES_BASE_PATH before exporting it as Vite base', async () => {
    const config = await loadViteConfig({ [PAGES_BASE_PATH_ENV]: 'playground' });

    expect(config.base).toBe('/playground/');
  });

  it('refuses an invalid PAGES_BASE_PATH while loading the exported config', async () => {
    // The re-imported config loads a fresh copy of the contract module, so its
    // `PagesDeployError` class is a different identity than the statically
    // imported one; assert the exported error name instead.
    await expect(
      loadViteConfig({ [PAGES_BASE_PATH_ENV]: 'https://example.com/playground/' }),
    ).rejects.toMatchObject({
      name: 'PagesDeployError',
      message: expect.stringContaining('must be a path, not an absolute URL'),
    });
  });

  it('falls back to / when PAGES_BASE_PATH is missing or blank', () => {
    expect(resolveViteBase({})).toBe('/');
    expect(resolveViteBase({ PAGES_BASE_PATH: '' })).toBe('/');
    expect(resolveViteBase({ PAGES_BASE_PATH: '   ' })).toBe('/');
  });

  it('normalizes a relative base to a leading and trailing slash', () => {
    expect(resolveViteBase({ PAGES_BASE_PATH: 'playground' })).toBe('/playground/');
  });

  it('rejects invalid values with PagesDeployError', () => {
    const invalid = [
      'https://example.com/playground/',
      '//example.com/playground/',
      '/playground/../games/',
      '/playground?x=1',
      '\\playground\\',
    ];
    for (const value of invalid) {
      expect(() => resolveViteBase({ PAGES_BASE_PATH: value }), value).toThrow(
        PagesDeployError,
      );
    }
  });
});

describe('Vite build output under the Pages base', () => {
  it(
    'prefixes every built URL with /playground/',
    () => {
      // A real production build verifies the emitted document: the base from
      // the config prefixes Vite's asset attributes, and the preview-image meta
      // tags stay inside it. A fresh outDir needs no emptying, but
      // `--emptyOutDir` keeps Vite from warning about an outDir outside root.
      const outDir = mkdtempSync(join(tmpdir(), 'pages-build-'));
      try {
        const result = spawnSync(
          process.execPath,
          [VITE_BIN, 'build', '--outDir', outDir, '--emptyOutDir'],
          {
            cwd: ROOT,
            encoding: 'utf8',
            // Match `npm run build`, which runs without vitest's NODE_ENV=test.
            env: {
              ...process.env,
              NODE_ENV: 'production',
              [PAGES_BASE_PATH_ENV]: PAGES_BASE_PATH,
            },
            // spawnSync blocks the test, so this is the bound that turns a
            // hung build into `result.error`; the test timeout is a wider
            // backstop.
            timeout: 120_000,
          },
        );
        expect(
          result.error,
          `vite build failed: ${String(result.error)}\n${result.stdout}\n${result.stderr}`,
        ).toBeUndefined();
        expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);

        const html = readFileSync(join(outDir, 'index.html'), 'utf8');

        // An unreplaced placeholder would be served literally by Pages, so the
        // preview card would silently lose its image. `content` is not an asset
        // attribute for the generic scan below; og:image and twitter:image both
        // use this URL. The source-level `%BASE_URL%` form is pinned by
        // `tests/unit/social-preview-meta.test.ts`.
        expect(html).not.toContain('%BASE_URL%');
        expect(
          html.match(/content="\/playground\/social-preview\.png"/g) ?? [],
          'og:image and twitter:image both use the sub-path preview image',
        ).toHaveLength(2);

        const rootRelativeUrls = [
          ...html.matchAll(/\s(?:src|href)=(?:"(\/[^"]*)"|'(\/[^']*)')/g),
        ]
          .map((match) => match[1] ?? match[2])
          .filter((url): url is string => url !== undefined);
        expect(rootRelativeUrls.length).toBeGreaterThan(0);
        for (const url of rootRelativeUrls) {
          expect(url).toMatch(/^\/playground\//);
        }
      } finally {
        rmSync(outDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
