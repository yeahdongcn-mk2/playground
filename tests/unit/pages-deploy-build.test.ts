import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config, { resolveViteBase } from '../../vite.config';
import {
  PAGES_BASE_PATH,
  PagesDeployError,
  resolvePagesBasePath,
} from '../../scripts/lib/pages-deploy.mjs';

/**
 * Build-side half of the Pages deployment contract (Issue #1049, work0-t2).
 *
 * `vite.config.ts` delegates the `PAGES_BASE_PATH` parsing to
 * `scripts/lib/pages-deploy.mjs`; these cases pin that wiring instead of
 * duplicating the normalization rules, so Vite and the deployment checker can
 * never disagree about which base a build was produced for.
 *
 * The preview-image cases guard the one class of URLs Vite does not rewrite on
 * its own: `<meta content>` is not an asset attribute, so `index.html` has to
 * spell the base out with `%BASE_URL%` for the deployed document to stay inside
 * `/playground/`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('vite base from PAGES_BASE_PATH', () => {
  it('emits /playground/ URLs for the GitHub Pages build', () => {
    expect(PAGES_BASE_PATH).toBe('/playground/');
    expect(resolveViteBase({ PAGES_BASE_PATH })).toBe(PAGES_BASE_PATH);
  });

  it('wires the resolved base into the exported Vite config', () => {
    expect(config.base).toBe(resolvePagesBasePath(process.env));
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

describe('index.html preview image URLs', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

  it('defers og:image and twitter:image to the Vite base substitution', () => {
    expect(html).toContain(
      '<meta property="og:image" content="%BASE_URL%social-preview.png" />',
    );
    expect(html).toContain(
      '<meta name="twitter:image" content="%BASE_URL%social-preview.png" />',
    );
  });
});
