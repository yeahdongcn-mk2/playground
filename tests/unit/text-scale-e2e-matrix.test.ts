import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import playwrightConfig from '../../playwright.config';

/**
 * Static guard for the large / xlarge text-scale matrix from Issue #2398.
 *
 * The three Playwright projects must run the same shared module as pure wiring
 * points: if one page, state, tier, viewport or assertion is dropped from
 * `tests/e2e/text-scale-cases.ts`, or a spec starts copying / skipping cases,
 * this test fails before the slower e2e matrix can hide the drift.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const SHARED = read('tests/e2e/text-scale-cases.ts');
const WIRING = [
  'tests/e2e/text-scale.spec.ts',
  'tests/e2e/text-scale.mobile.spec.ts',
  'tests/e2e/text-scale.mobile.webkit.spec.ts',
] as const;

type ProjectPattern = string | RegExp | readonly (string | RegExp)[] | undefined;

function matches(pattern: ProjectPattern, file: string): boolean {
  if (pattern === undefined) {
    return false;
  }
  const patterns = Array.isArray(pattern) ? pattern : [pattern];
  return patterns.some((entry) =>
    entry instanceof RegExp ? entry.test(file) : file.endsWith(entry),
  );
}

function project(name: string) {
  const projects = playwrightConfig.projects ?? [];
  const found = projects.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`missing Playwright project ${name}`);
  }
  return found;
}

describe('large / xlarge text scale e2e matrix', () => {
  it('runs the shared module as pure wiring on desktop, Pixel 7 and WebKit', () => {
    expect(SHARED).toContain('export function defineTextScaleCases(');

    for (const path of WIRING) {
      const source = read(path);
      expect(source, `${path} imports the shared module`).toContain(
        "from './text-scale-cases'",
      );
      expect(source, `${path} calls the shared definition`).toContain(
        'defineTextScaleCases();',
      );
      // Any local test registration or assertion would mean the wiring file
      // stopped sharing the matrix (and could skip cases selectively).
      expect(source, `${path} only wires the shared cases`).not.toMatch(
        /\btest\s*[.(]|\b(?:page|expect)\./u,
      );
    }

    expect(
      matches(project('chromium').testIgnore, 'text-scale.spec.ts'),
      'desktop Chromium runs text-scale.spec.ts',
    ).toBe(false);
    expect(
      matches(project('mobile').testMatch, 'text-scale.mobile.spec.ts'),
      'Pixel 7 runs text-scale.mobile.spec.ts',
    ).toBe(true);
    expect(
      matches(project('mobile').testIgnore, 'text-scale.mobile.spec.ts'),
      'Pixel 7 does not ignore text-scale.mobile.spec.ts',
    ).toBe(false);
    expect(
      matches(project('mobile-webkit').testMatch, 'text-scale.mobile.webkit.spec.ts'),
      'WebKit runs text-scale.mobile.webkit.spec.ts',
    ).toBe(true);
  });

  it('keeps every required page, state, tier and viewport in the shared matrix', () => {
    for (const token of [
      "id: 'lobby'",
      "id: 'about'",
      "id: 'settings'",
      "id: 'records'",
      "id: 'achievements'",
      "id: 'daily-unplayed'",
      "id: 'daily-played'",
      "id: 'daily-invalid'",
      "id: 'ghosts-empty'",
      "id: 'ghosts-list'",
      "id: 'ghosts-confirm'",
      "id: 'report-valid'",
      "id: 'report-unavailable'",
      "id: 'unknown-route'",
      "id: 'route-loading'",
      "route: '#/'",
      "route: '#/about'",
      "route: '#/settings'",
      "route: '#/records'",
      "route: '#/achievements'",
      "route: '#/daily'",
      "route: '#/ghosts'",
      "route: '#/not-a-real-route'",
      'REPORT_ROUTE',
      "route: '#/report/snake/AAAA'",
      'normal: 16',
      'large: 20',
      'xlarge: 24',
      "{ width: 1440, height: 1000 }",
      "{ width: 320, height: 640 }",
    ]) {
      expect(SHARED, `shared matrix keeps ${token}`).toContain(token);
    }
  });

  it('runs the complete assertion set for every large and xlarge cell', () => {
    for (const hook of [
      'expectRootMirror(visitPage, tier, tierLabel);',
      'expectNoHorizontalScroll(visitPage, tierLabel);',
      'expectContainersInside(visitPage, scene.containers, tierLabel);',
      'expectSamplesNotClipped(visitPage, scene.samples, tierLabel);',
      'expectTouchTargets(visitPage, scene.targets, tierLabel);',
      'expectNoNetworkCalls(visitPage, tierLabel);',
      'expect(consoleErrors, `${scene.id} console errors`).toEqual([]);',
      'installNetworkProbe(page)',
      'verifyNetworkProbe(page)',
      "const LARGE_TIERS = ['large', 'xlarge']",
    ]) {
      expect(SHARED, `shared matrix runs ${hook}`).toContain(hook);
    }
  });
});
