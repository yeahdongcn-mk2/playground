import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import playwrightConfig from '../../playwright.config';

/**
 * Static guard for the large / xlarge game text-scale matrix from Issue #2399.
 *
 * The desktop Chromium, Pixel 7 and mobile-webkit projects must run the same
 * shared module as pure wiring points. This guard fails before the slower e2e
 * matrix can hide a dropped game, state, tier, viewport, route or assertion.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const SHARED = read('tests/e2e/game-text-scale-cases.ts');
const WIRING = [
  'tests/e2e/game-text-scale.spec.ts',
  'tests/e2e/game-text-scale.mobile.spec.ts',
  'tests/e2e/game-text-scale.mobile.webkit.spec.ts',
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

describe('large / xlarge game text scale e2e matrix', () => {
  it('runs the shared module as pure wiring on desktop, Pixel 7 and WebKit', () => {
    expect(SHARED).toContain('export function defineGameTextScaleCases(');

    for (const path of WIRING) {
      const source = read(path);
      expect(source, `${path} imports the shared module`).toContain(
        "from './game-text-scale-cases'",
      );
      expect(source, `${path} calls the shared definition`).toContain(
        'defineGameTextScaleCases();',
      );
      // Any local test registration or assertion would mean the wiring file
      // stopped sharing the matrix and could skip cases selectively.
      expect(source, `${path} only wires the shared cases`).not.toMatch(
        /\btest\s*[.(]|\b(?:page|expect)\./u,
      );
    }

    expect(
      SHARED,
      'the shared matrix never skips, focuses or marks cases fixme',
    ).not.toMatch(/\b(?:test|it|describe)(?:\.describe)?\.(?:skip|only|fixme)\b/u);

    expect(
      matches(project('chromium').testIgnore, 'game-text-scale.spec.ts'),
      'desktop Chromium runs game-text-scale.spec.ts',
    ).toBe(false);
    expect(
      matches(project('chromium').testIgnore, 'game-text-scale.mobile.spec.ts'),
      'desktop Chromium ignores the Pixel 7 wiring',
    ).toBe(true);
    expect(
      matches(project('mobile').testMatch, 'game-text-scale.mobile.spec.ts'),
      'Pixel 7 runs game-text-scale.mobile.spec.ts',
    ).toBe(true);
    expect(
      matches(project('mobile').testIgnore, 'game-text-scale.mobile.spec.ts'),
      'Pixel 7 does not ignore game-text-scale.mobile.spec.ts',
    ).toBe(false);
    expect(
      matches(
        project('mobile-webkit').testMatch,
        'game-text-scale.mobile.webkit.spec.ts',
      ),
      'WebKit runs game-text-scale.mobile.webkit.spec.ts',
    ).toBe(true);
  });

  it('keeps all six games, the online room and every state in the shared matrix', () => {
    for (const token of [
      "id: 'snake'",
      "id: 'tetris'",
      "id: '2048'",
      "id: 'breakout'",
      "id: 'minesweeper'",
      "id: 'zhen-sha'",
      "route: '#/games/snake'",
      "route: '#/games/tetris'",
      "route: '#/games/2048'",
      "route: '#/games/breakout'",
      "route: '#/games/minesweeper'",
      "route: '#/games/zhen-sha'",
      "const ONLINE_ROUTE = '#/online/minesweeper';",
      "id: 'snake-ready'",
      "id: 'snake-playing'",
      "id: 'snake-paused'",
      "id: 'snake-resume'",
      "id: 'snake-settlement'",
      "id: 'tetris-ready'",
      "id: 'tetris-playing'",
      "id: 'tetris-paused'",
      "id: 'tetris-resume'",
      "id: 'tetris-settlement'",
      "id: '2048-ready'",
      "id: '2048-playing'",
      "id: '2048-resume'",
      "id: '2048-settlement'",
      "id: 'breakout-ready'",
      "id: 'breakout-playing'",
      "id: 'breakout-resume'",
      "id: 'breakout-settlement'",
      "id: 'minesweeper-ready'",
      "id: 'minesweeper-playing'",
      "id: 'minesweeper-resume'",
      "id: 'minesweeper-settlement'",
      "id: 'zhen-sha-playing'",
      "id: 'zhen-sha-resume'",
      "id: 'zhen-sha-settlement'",
      "id: 'online-room-entry'",
      "id: 'online-waiting'",
      "id: 'online-playing'",
      "id: 'online-series'",
      "id: 'online-settlement'",
    ]) {
      expect(SHARED, `shared matrix keeps ${token}`).toContain(token);
    }
  });

  it('locks the tier, viewport, helper and selector contract', () => {
    for (const token of [
      "const VIEWPORTS = [",
      '{ width: 1440, height: 1000 }',
      '{ width: 320, height: 640 }',
      'normal: 16',
      'large: 20',
      'xlarge: 24',
      "const LARGE_TIERS = ['large', 'xlarge']",
      "const MATRIX_TIERS = ['normal', ...LARGE_TIERS]",
      'openSnake(',
      'openTetris(',
      'open2048(',
      'openBreakout(',
      'openMinesweeper(',
      'openDebugGame(',
      'openOnlineRoom(',
      'createOnlineRoom(',
      'joinOnlineRoom(',
      'setOnlineReady(',
      'startOnlineMatch(',
      'revealCell(',
      'waitForMatchEnd(',
      'waitForSeriesScore(',
      'waitForSeriesRound(',
      'expectSettlementNotOccluded(',
      '[data-testid="difficulty-selector"] [data-difficulty]',
      '[data-testid="difficulty-presets"] [data-difficulty]',
      '[data-testid="custom-difficulty-submit"]',
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
      '[data-testid="overlay-actions"] .button',
      '[data-testid="overlay"] .button',
      '[data-testid="online-board-flag-mode"]',
      '[data-testid="toggle-ready"]',
      '[data-testid="start-match"]',
      '[data-testid="rematch"]',
      '[data-testid="finished-lobby"]',
      "selector: '[data-testid=\"snake-board\"] canvas'",
      "selector: '[data-testid=\"tetris-board\"] canvas'",
      "selector: '[data-testid=\"2048-board\"] canvas'",
      "selector: '[data-testid=\"breakout-board\"] canvas'",
      "selector: '[data-testid=\"zhen-sha-canvas\"]'",
      "selector: '[data-testid=\"settlement-canvas\"]'",
      '[data-testid="online-board"] .online-board__cell',
      "if (tier === 'normal')",
      'comparePixels: true',
      'comparePixels: false',
    ]) {
      expect(SHARED, `shared matrix keeps ${token}`).toContain(token);
    }
  });

  it('runs the complete assertion set for every large and xlarge cell', () => {
    for (const hook of [
      'await expectRootMirror(page, tier, label);',
      'await expectNoHorizontalScroll(page, label);',
      'await expectFirstScreenTargets(',
      'await expectContainersInside(page, spec.containers, label);',
      'await expectSamplesNotClipped(page, spec.samples, label);',
      'await expectNoTargetOverlap(',
      'await expectTouchTargets(page, targetSelectors, label);',
      'if (viewport.width === 320)',
      'expectCanvasMatchesBaseline(spec, baseline, metrics, label);',
      'Math.abs(after.cssWidth - before.cssWidth)',
      'Math.abs(after.cssHeight - before.cssHeight)',
      'compareCssBox: false',
      'await expectNoNetworkCalls(page, label);',
      'expect(consoleErrors, `${sceneId}: console errors`).toEqual([]);',
      'expect(pageErrors, `${sceneId}: page errors`).toEqual([]);',
      'installNetworkProbe(page)',
      'verifyNetworkProbe(page)',
      'resetNetworkProbe(page)',
    ]) {
      expect(SHARED, `shared matrix runs ${hook}`).toContain(hook);
    }
  });
});
