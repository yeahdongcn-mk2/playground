// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
import {
  PROBE_ENVIRONMENT,
  Plan1570ProbeError,
  RESUME_PROMPT_SELECTOR,
  assertCommonCapture,
  assertNoResumePrompt,
  assertResumePrompt,
  buildCaptureEnvironment,
  buildCaptureReport,
  parseSavedRun,
  probeResumeOpening,
  type BuildCaptureReportOptions,
  type CaptureReportEnvironment,
  type ProbeButton,
  type ResumeProbeResult,
} from '../../scripts/lib/plan-1570-probe.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  Plan1570CaptureError,
  createAssertionRecorder,
} from '../../scripts/lib/plan-1570-shared.mjs';

const PROBE_MODULE_PATH = resolve(
  process.cwd(),
  'scripts/lib/plan-1570-probe.mjs',
);

const RUN_KEY = 'playground:v1:minesweeper.run';
const TITLE_SELECTOR = '#minesweeper-resume-title';
const BODY_SELECTOR = '.minesweeper-overlay-body';
const BASE_VIEWPORT = { width: 320, height: 640 };

function fakePage(): Page {
  return {
    evaluate: (fn: (arg: unknown) => unknown, arg: unknown) =>
      Promise.resolve(fn(arg)),
  } as unknown as Page;
}

function installMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches:
        query.includes('prefers-color-scheme: dark') ||
        query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function setRect(
  element: Element,
  rect: { x: number; y: number; width: number; height: number },
): void {
  element.getBoundingClientRect = () =>
    ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.y,
      left: rect.x,
      right: rect.x + rect.width,
      bottom: rect.y + rect.height,
      toJSON: () => ({}),
    }) as DOMRect;
}

function renderPrompt(): {
  prompt: HTMLElement;
  resume: HTMLButtonElement;
  discard: HTMLButtonElement;
} {
  document.body.innerHTML = `
    <div data-testid="run-resume-prompt">
      <h2 id="minesweeper-resume-title">继续上一局？</h2>
      <p class="minesweeper-overlay-body">上一局 9 × 9 · 10 雷，已用时 0:01。</p>
      <button data-testid="run-resume">继续上一局</button>
      <button data-testid="run-discard">重新开始</button>
    </div>
  `;
  const prompt = document.querySelector<HTMLElement>(
    RESUME_PROMPT_SELECTOR,
  );
  const resume = document.querySelector<HTMLButtonElement>(
    '[data-testid="run-resume"]',
  );
  const discard = document.querySelector<HTMLButtonElement>(
    '[data-testid="run-discard"]',
  );
  if (prompt === null || resume === null || discard === null) {
    throw new Error('probe fixture did not render the resume prompt');
  }
  prompt.hidden = false;
  resume.style.minHeight = '44px';
  resume.style.display = 'inline-flex';
  resume.style.visibility = 'visible';
  discard.style.minHeight = '44px';
  discard.style.display = 'inline-flex';
  discard.style.visibility = 'visible';
  setRect(resume, { x: 10, y: 10, width: 120, height: 48 });
  setRect(discard, { x: 140, y: 10, width: 120, height: 48 });
  return { prompt, resume, discard };
}

function makeButton(overrides: Partial<ProbeButton> = {}): ProbeButton {
  return {
    testid: 'run-resume',
    text: '继续上一局',
    className: '',
    hidden: false,
    disabled: false,
    rect: { x: 10, y: 10, width: 120, height: 48, right: 130, bottom: 58 },
    minHeight: '44px',
    display: 'inline-flex',
    visibility: 'visible',
    ...overrides,
  };
}

function makeDiscardButton(overrides: Partial<ProbeButton> = {}): ProbeButton {
  return makeButton({
    testid: 'run-discard',
    text: '重新开始',
    rect: {
      x: 140,
      y: 10,
      width: 120,
      height: 48,
      right: 260,
      bottom: 58,
    },
    ...overrides,
  });
}

function makeProbe(
  overrides: Partial<ResumeProbeResult> = {},
): ResumeProbeResult {
  return {
    resumePromptPresent: true,
    resumePromptHidden: false,
    promptTitle: '继续上一局？',
    promptBody: '上一局 9 × 9 · 10 雷，已用时 0:01。',
    runResumePresent: true,
    runDiscardPresent: true,
    buttons: [makeButton(), makeDiscardButton()],
    pairs: [{ left: 'run-resume', right: 'run-discard', overlapArea: 0 }],
    saved: null,
    savedRawPresent: false,
    viewport: { ...BASE_VIEWPORT },
    document: {
      scrollWidth: 320,
      clientWidth: 320,
      scrollHeight: 700,
      clientHeight: 640,
    },
    environment: {
      prefersDark: true,
      prefersReducedMotion: true,
      locale: 'zh-CN',
      timezone: 'UTC',
    },
    ...overrides,
  };
}

function commonInput(overrides: Record<string, unknown> = {}) {
  return {
    errors: [] as string[],
    probe: makeProbe(),
    viewport: { ...BASE_VIEWPORT },
    size: { ...BASE_VIEWPORT },
    ...overrides,
  };
}

function catchCaptureError(run: () => void): Plan1570CaptureError {
  try {
    run();
  } catch (error) {
    if (error instanceof Plan1570CaptureError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected Plan1570CaptureError');
}

function countQuotedLiteral(source: string, literal: string): number {
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`['"]${escaped}['"]`, 'g'))?.length ?? 0;
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.localStorage.clear();
  installMatchMedia();
});

describe('shared resume-prompt probe structure', () => {
  it('collects prompt, buttons, overlap, raw saved state, document and environment fields', async () => {
    renderPrompt();
    const rawSaved = JSON.stringify({
      version: 1,
      gameId: 'minesweeper',
      mode: 'normal',
      savedAt: 1234,
      state: {
        seed: 7,
        engine: {
          status: 'playing',
          elapsedMs: 1000,
          config: { rows: 9, cols: 9, mines: 10 },
          cells: [{ revealed: true }, { revealed: false }],
        },
      },
    });
    window.localStorage.setItem(RUN_KEY, rawSaved);

    const probe = await probeResumeOpening(fakePage(), {
      runKey: RUN_KEY,
      titleSelector: TITLE_SELECTOR,
      bodySelector: BODY_SELECTOR,
      projectSavedState: (state) => {
        const stateRecord = state as {
          seed?: unknown;
          engine?: { status?: unknown; elapsedMs?: unknown };
        };
        return {
          seed: stateRecord.seed ?? null,
          status: stateRecord.engine?.status ?? null,
          elapsedMs: stateRecord.engine?.elapsedMs ?? null,
        };
      },
    });

    expect(probe.resumePromptPresent).toBe(true);
    expect(probe.resumePromptHidden).toBe(false);
    expect(probe.promptTitle).toBe('继续上一局？');
    expect(probe.promptBody).toBe('上一局 9 × 9 · 10 雷，已用时 0:01。');
    expect(probe.runResumePresent).toBe(true);
    expect(probe.runDiscardPresent).toBe(true);
    expect(probe.buttons).toHaveLength(2);
    expect(probe.buttons[0]).toMatchObject({
      testid: 'run-resume',
      text: '继续上一局',
      hidden: false,
      disabled: false,
      minHeight: '44px',
      display: 'inline-flex',
      visibility: 'visible',
      rect: { x: 10, y: 10, width: 120, height: 48, right: 130, bottom: 58 },
    });
    expect(probe.buttons[1]).toMatchObject({
      testid: 'run-discard',
      text: '重新开始',
      hidden: false,
      disabled: false,
      rect: { x: 140, y: 10, width: 120, height: 48, right: 260, bottom: 58 },
    });
    expect(probe.pairs).toEqual([
      { left: 'run-resume', right: 'run-discard', overlapArea: 0 },
    ]);
    expect(probe.savedRawPresent).toBe(true);
    expect(probe.saved).toEqual({
      version: 1,
      gameId: 'minesweeper',
      mode: 'normal',
      daily: null,
      savedAt: 1234,
      state: { seed: 7, status: 'playing', elapsedMs: 1000 },
    });
    expect(probe.viewport).toEqual({
      width: window.innerWidth,
      height: window.innerHeight,
    });
    expect(probe.document).toEqual({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    });
    expect(probe.environment.prefersDark).toBe(true);
    expect(probe.environment.prefersReducedMotion).toBe(true);
    expect(probe.environment.locale).toBe(navigator.language);
    expect(probe.environment.timezone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it('measures pairwise button overlap in the page probe', async () => {
    const { resume, discard } = renderPrompt();
    setRect(resume, { x: 10, y: 10, width: 120, height: 48 });
    setRect(discard, { x: 100, y: 10, width: 120, height: 48 });

    const probe = await probeResumeOpening(fakePage(), {
      runKey: RUN_KEY,
      titleSelector: TITLE_SELECTOR,
      bodySelector: BODY_SELECTOR,
    });

    expect(probe.pairs).toEqual([
      { left: 'run-resume', right: 'run-discard', overlapArea: 30 * 48 },
    ]);
  });

  it('rejects missing probe options before evaluating the page', async () => {
    let called = false;
    const page = {
      evaluate: () => {
        called = true;
        return Promise.resolve(null);
      },
    } as unknown as Page;

    await expect(
      probeResumeOpening(page, {
        runKey: '',
        titleSelector: TITLE_SELECTOR,
        bodySelector: BODY_SELECTOR,
      }),
    ).rejects.toBeInstanceOf(Plan1570ProbeError);
    expect(called).toBe(false);
  });
});

describe('saved run parse shared corrupt path', () => {
  it('returns null for an absent save and corrupt for malformed or non-object JSON', () => {
    expect(parseSavedRun(null)).toBeNull();
    expect(parseSavedRun('{broken')).toEqual({ corrupt: true });
    expect(parseSavedRun('')).toEqual({ corrupt: true });
    expect(parseSavedRun('null')).toEqual({ corrupt: true });
    expect(parseSavedRun('[]')).toEqual({ corrupt: true });
    expect(parseSavedRun('"text"')).toEqual({ corrupt: true });
    expect(parseSavedRun('42')).toEqual({ corrupt: true });
    expect(
      parseSavedRun(JSON.stringify({ version: 1, gameId: 'minesweeper', mode: 'normal', savedAt: 1, state: {} })),
    ).toEqual({
      version: 1,
      gameId: 'minesweeper',
      mode: 'normal',
      daily: null,
      savedAt: 1,
      state: {},
    });
  });

  it('treats a failing state projection as corrupt', () => {
    const raw = JSON.stringify({
      version: 1,
      gameId: 'minesweeper',
      mode: 'normal',
      savedAt: 1,
      state: { engine: { status: 'playing' } },
    });
    expect(
      parseSavedRun(raw, {
        projectState: () => {
          throw new Error('broken projection');
        },
      }),
    ).toEqual({ corrupt: true });
  });

  it('reports corrupt stored JSON through the page probe with the raw marker present', async () => {
    renderPrompt();
    window.localStorage.setItem(RUN_KEY, '{not valid json');

    const probe = await probeResumeOpening(fakePage(), {
      runKey: RUN_KEY,
      titleSelector: TITLE_SELECTOR,
      bodySelector: BODY_SELECTOR,
    });

    expect(probe.savedRawPresent).toBe(true);
    expect(probe.saved).toEqual({ corrupt: true });
  });
});

describe('shared common capture assertions', () => {
  const COMMON_ASSERTIONS = [
    'no-console-or-page-errors',
    'viewport-matches',
    'png-matches-viewport',
    'dark-reduced-motion',
    'locale-timezone',
    'no-horizontal-scroll',
  ];

  it('records all six common assertions in order on success', () => {
    const { assert, assertions } = createAssertionRecorder('after 320x640');

    assertCommonCapture(assert, commonInput());

    expect(assertions).toEqual(COMMON_ASSERTIONS);
  });

  it('fails each common assertion with label, name and detail', () => {
    const failingInputs: Array<{
      expected: string;
      detail: string;
      input: ReturnType<typeof commonInput>;
    }> = [
      {
        expected: 'no-console-or-page-errors',
        detail: 'console: boom',
        input: commonInput({ errors: ['console: boom'] }),
      },
      {
        expected: 'viewport-matches',
        detail: JSON.stringify({ width: 321, height: 640 }),
        input: commonInput({
          probe: makeProbe({ viewport: { width: 321, height: 640 } }),
        }),
      },
      {
        expected: 'png-matches-viewport',
        detail: JSON.stringify({ width: 320, height: 641 }),
        input: commonInput({ size: { width: 320, height: 641 } }),
      },
      {
        expected: 'dark-reduced-motion',
        detail: 'false/true',
        input: commonInput({
          probe: makeProbe({
            environment: {
              prefersDark: false,
              prefersReducedMotion: true,
              locale: 'zh-CN',
              timezone: 'UTC',
            },
          }),
        }),
      },
      {
        expected: 'locale-timezone',
        detail: 'en-US / UTC',
        input: commonInput({
          probe: makeProbe({
            environment: {
              prefersDark: true,
              prefersReducedMotion: true,
              locale: 'en-US',
              timezone: 'UTC',
            },
          }),
        }),
      },
      {
        expected: 'no-horizontal-scroll',
        detail: '500 > 320',
        input: commonInput({
          probe: makeProbe({
            document: {
              scrollWidth: 500,
              clientWidth: 320,
              scrollHeight: 700,
              clientHeight: 640,
            },
          }),
        }),
      },
    ];

    for (const { expected, detail, input } of failingInputs) {
      const { assert, assertions } = createAssertionRecorder('after 320x640');
      const error = catchCaptureError(() => assertCommonCapture(assert, input));
      expect(error).toBeInstanceOf(Plan1570CaptureError);
      expect(error.name).toBe('Plan1570CaptureError');
      expect(error.message).toBe(
        `after 320x640: ${expected} failed (${detail})`,
      );
      expect(assertions).not.toContain(expected);
    }
  });
});

describe('shared resume prompt assertions', () => {
  const PROMPT_ASSERTIONS = [
    'resume-prompt-visible',
    'resume-prompt-title',
    'resume-prompt-body',
    'resume-and-discard-present',
    'resume-label',
    'discard-label',
    'touch-run-resume',
    'visible-run-resume',
    'in-viewport-run-resume',
    'touch-run-discard',
    'visible-run-discard',
    'in-viewport-run-discard',
    'no-overlap-run-resume-run-discard',
  ];

  it('records all prompt, button and overlap assertions in report order', () => {
    const { assert, assertions } = createAssertionRecorder('after 320x640');

    assertResumePrompt(assert, makeProbe(), {
      viewport: BASE_VIEWPORT,
      title: '继续上一局？',
      body: /^上一局/,
    });

    expect(assertions).toEqual(PROMPT_ASSERTIONS);
  });

  function noResumeProbe(
    overrides: Partial<ResumeProbeResult> = {},
  ): ResumeProbeResult {
    return makeProbe({
      resumePromptPresent: false,
      resumePromptHidden: null,
      promptTitle: '',
      promptBody: '',
      runResumePresent: false,
      runDiscardPresent: false,
      buttons: [],
      pairs: [],
      saved: null,
      savedRawPresent: false,
      ...overrides,
    });
  }

  it('records the Before-phase no-prompt assertions in report order', () => {
    const { assert, assertions } = createAssertionRecorder('before 320x640');

    assertNoResumePrompt(assert, noResumeProbe());

    expect(assertions).toEqual([
      'no-resume-prompt',
      'no-resume-entry',
      'no-run-save',
    ]);
  });

  it('fails the Before-phase no-resume checks when a prompt, entry or save exists', () => {
    const cases: Array<{
      expected: string;
      probe: ResumeProbeResult;
    }> = [
      {
        expected: 'no-resume-prompt',
        probe: noResumeProbe({ resumePromptPresent: true }),
      },
      {
        expected: 'no-resume-entry',
        probe: noResumeProbe({ runDiscardPresent: true }),
      },
      {
        expected: 'no-run-save',
        probe: noResumeProbe({ savedRawPresent: true }),
      },
    ];

    for (const { expected, probe } of cases) {
      const { assert, assertions } = createAssertionRecorder('before 320x640');
      const error = catchCaptureError(() => assertNoResumePrompt(assert, probe));
      expect(error).toBeInstanceOf(Plan1570CaptureError);
      expect(error.message).toBe(`before 320x640: ${expected} failed`);
      expect(assertions).not.toContain(expected);
    }
  });

  it('fails title, body, label, touch, visibility, viewport and overlap checks', () => {
    const cases: Array<{
      expected: string;
      probe: ResumeProbeResult;
      title?: string | RegExp;
      body?: string | RegExp;
    }> = [
      { expected: 'resume-prompt-title', probe: makeProbe({ promptTitle: '继续？' }) },
      { expected: 'resume-prompt-body', probe: makeProbe({ promptBody: '其他' }) },
      {
        expected: 'resume-label',
        probe: makeProbe({ buttons: [makeButton({ text: '继续' })] }),
      },
      {
        expected: 'touch-run-resume',
        probe: makeProbe({
          buttons: [
            makeButton({
              rect: { x: 10, y: 10, width: 120, height: 43, right: 130, bottom: 53 },
            }),
            makeDiscardButton(),
          ],
        }),
      },
      {
        expected: 'visible-run-resume',
        probe: makeProbe({
          buttons: [makeButton({ display: 'none' }), makeDiscardButton()],
        }),
      },
      {
        expected: 'in-viewport-run-resume',
        probe: makeProbe({
          buttons: [
            makeButton({
              rect: { x: -1, y: 10, width: 120, height: 48, right: 119, bottom: 58 },
            }),
            makeDiscardButton(),
          ],
        }),
      },
      {
        expected: 'no-overlap-run-resume-run-discard',
        probe: makeProbe({
          pairs: [{ left: 'run-resume', right: 'run-discard', overlapArea: 12 }],
        }),
      },
    ];

    for (const { expected, probe, title = '继续上一局？', body = /^上一局/ } of cases) {
      const { assert, assertions } = createAssertionRecorder('after 320x640');
      const error = catchCaptureError(() =>
        assertResumePrompt(assert, probe, {
          viewport: BASE_VIEWPORT,
          title,
          body,
        }),
      );
      expect(error).toBeInstanceOf(Plan1570CaptureError);
      expect(error.message).toContain(`after 320x640: ${expected} failed`);
      expect(assertions).not.toContain(expected);
    }
  });
});

describe('shared capture report environment and schema', () => {
  const BROWSER_VERSION = '156.0.8078.80';

  it('builds the shared environment block from the container env', () => {
    const environment = buildCaptureEnvironment({
      browserVersion: BROWSER_VERSION,
      env: {
        CAPTURE_CONTAINER: '1',
        CAPTURE_TARGET_DPR: '1',
        CAPTURE_PLATFORM: 'linux/amd64',
      },
    });

    expect(Object.keys(environment)).toEqual([
      'source',
      'target',
      'engine',
      'dpr',
      'platform',
      'expectedPlatform',
      'imageRepository',
      'imageTag',
      'imageDigest',
      'browserVersion',
      'theme',
      'reducedMotion',
      'locale',
      'timezone',
    ]);
    expect(environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: CAPTURE_PLATFORM,
      imageRepository: PLAYWRIGHT_IMAGE_REPOSITORY,
      imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: BROWSER_VERSION,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(PROBE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(PROBE_ENVIRONMENT).toBe(PLAN_1570_CAPTURE_ENVIRONMENT);
  });

  it('defines no duplicate asserter or fixed environment literals in the probe module', () => {
    const source = readFileSync(PROBE_MODULE_PATH, 'utf8');
    expect(source).not.toMatch(/createCaptureAsserter|CaptureAsserter/);
    expect(source).toContain("from './plan-1570-shared.mjs'");
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const literal of ['dark', 'reduce', 'zh-CN', 'UTC']) {
      expect(countQuotedLiteral(code, literal)).toBe(0);
    }
  });

  it('defaults host source, dpr and platform and rejects a missing browser version', () => {
    expect(
      buildCaptureEnvironment({ browserVersion: BROWSER_VERSION, env: {} }),
    ).toMatchObject({
      source: 'host',
      dpr: '1',
      platform: 'unavailable',
      expectedPlatform: CAPTURE_PLATFORM,
    });
    expect(() =>
      buildCaptureEnvironment({
        browserVersion: '',
        env: {},
      }),
    ).toThrow(Plan1570ProbeError);
  });

  function reportInput(): BuildCaptureReportOptions {
    return {
      script: 'evidence/plan-1570/t1-minesweeper/capture.mjs',
      issue: 1570,
      subtask: 't1',
      title: '重落并修复扫雷续玩',
      baselineCommit: 'a'.repeat(40),
      afterCommit: 'b'.repeat(40),
      provenance: {
        before: { root: '.plan/plan-1570-t1-before' },
        after: { root: '.plan/plan-1570-t1-after' },
      },
      environment: buildCaptureEnvironment({
        browserVersion: BROWSER_VERSION,
        env: {},
      }) as CaptureReportEnvironment,
      scenario: { url: '#/games/minesweeper', steps: ['load'], saveKey: RUN_KEY },
      captures: [{ phase: 'before', viewport: '1440x1000' }],
      assertions: {
        before: { 'before 1440x1000': ['no-console-or-page-errors'] },
        after: { 'after 1440x1000': ['resume-prompt-visible'] },
      },
    };
  }

  it('builds the unified report schema and derives command and short commits', () => {
    const input = reportInput();
    const report = buildCaptureReport(input);

    expect(Object.keys(report)).toEqual([
      'script',
      'issue',
      'subtask',
      'title',
      'captureCommand',
      'baselineCommit',
      'baselineShort',
      'afterCommit',
      'afterShort',
      'provenance',
      'environment',
      'scenario',
      'captures',
      'assertions',
    ]);
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-1570/t1-minesweeper/capture.mjs',
    );
    expect(report.baselineShort).toBe('aaaaaaaa');
    expect(report.afterShort).toBe('bbbbbbbb');
    expect(report.provenance).toBe(input.provenance);
    expect(report.environment).toBe(input.environment);
    expect(report.scenario).toBe(input.scenario);
    expect(report.captures).toBe(input.captures);
    expect(report.assertions).toBe(input.assertions);
  });

  it('rejects malformed report schema inputs', () => {
    expect(() => buildCaptureReport()).toThrow(Plan1570ProbeError);
    expect(() =>
      buildCaptureReport({ ...reportInput(), issue: 0 }),
    ).toThrow(Plan1570ProbeError);
    expect(() =>
      buildCaptureReport({ ...reportInput(), baselineCommit: 'abc' }),
    ).toThrow(Plan1570ProbeError);
    expect(() =>
      buildCaptureReport({ ...reportInput(), afterCommit: 'z'.repeat(40) }),
    ).toThrow(Plan1570ProbeError);
    expect(() =>
      buildCaptureReport(
        { ...reportInput(), captures: 'not-an-array' } as unknown as BuildCaptureReportOptions,
      ),
    ).toThrow(Plan1570ProbeError);
    expect(() =>
      buildCaptureReport({
        ...reportInput(),
        assertions: { before: {}, after: null },
      } as unknown as BuildCaptureReportOptions),
    ).toThrow(Plan1570ProbeError);
  });
});
