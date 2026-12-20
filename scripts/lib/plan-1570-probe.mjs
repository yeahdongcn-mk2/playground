/**
 * Shared resume-prompt probe skeleton, common assertions and report schema for
 * the Issue #1570 Before / After evidence scripts (t1 Minesweeper, t2 Zhen Sha).
 *
 * The two capture scripts duplicated the same browser-side probe structure
 * (resume prompt box / title / body, button text / rect / style / hidden /
 * disabled, pairwise button overlap, raw localStorage read, document scroll
 * sizes and environment fields), the same common assertions (no console or
 * page errors, viewport, PNG size, dark reduced motion, locale / timezone, no
 * horizontal scroll, resume prompt and button touch / visibility / viewport /
 * overlap checks), the same report environment fields and the same report
 * schema. This module owns those shared pieces; each game script injects its
 * own probe fields, scenario steps, saved-state projection and specific
 * assertions.
 *
 * The browser-side probe function is self-contained so it can be passed
 * directly to Playwright's `page.evaluate`. Raw localStorage text is read in
 * the page and parsed in Node by {@link parseSavedRun}, which keeps the corrupt
 * saved path in one place and lets each script project its own game state
 * without passing a callback into the browser.
 */
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_TARGET_DPR_VAR,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from './capture-env.mjs';
import { CAPTURE_TARGET_IDS } from './capture-targets.mjs';

/** Fixed dark theme shared by both resume-prompt evidence captures. */
export const PROBE_THEME = 'dark';
/** Fixed reduced-motion mode shared by both resume-prompt evidence captures. */
export const PROBE_REDUCED_MOTION = 'reduce';
/** Fixed locale shared by both resume-prompt evidence captures. */
export const PROBE_LOCALE = 'zh-CN';
/** Fixed timezone shared by both resume-prompt evidence captures. */
export const PROBE_TIMEZONE = 'UTC';

/** Selector of the shared resume-prompt overlay box. */
export const RESUME_PROMPT_SELECTOR = '[data-testid="run-resume-prompt"]';

/** Environment defaults recorded in every resume-prompt capture report. */
export const PROBE_ENVIRONMENT = Object.freeze({
  theme: PROBE_THEME,
  reducedMotion: PROBE_REDUCED_MOTION,
  locale: PROBE_LOCALE,
  timezone: PROBE_TIMEZONE,
});

/** Raised when a shared probe, assertion or report schema value is invalid. */
export class Plan1570ProbeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'Plan1570ProbeError';
  }
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Plan1570ProbeError(`${label} must be a non-empty string.`);
  }
  return value;
}

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Plan1570ProbeError(`${label} must be an object.`);
  }
  return value;
}

function requireCommit(value, label) {
  requireNonEmptyString(value, label);
  if (!/^[0-9a-f]{40}$/.test(value)) {
    throw new Plan1570ProbeError(`${label} must be a full 40-character hex commit.`);
  }
  return value;
}

/**
 * Parse one raw localStorage run-save value into the common probe envelope.
 *
 * `raw === null` means no run save exists and returns `null`. Invalid JSON or
 * a JSON value that is not a plain object is reported as `{ corrupt: true }`,
 * mirroring the browser probe's self-healing corrupt path. A valid envelope
 * keeps the common `version` / `gameId` / `mode` / `daily` / `savedAt` fields
 * and runs the game-specific `projectState` callback (when supplied) over the
 * raw `state`; a projection failure is also reported as corrupt.
 *
 * @param {string | null} raw
 * @param {{ projectState?: (state: unknown) => unknown }} [options]
 * @returns {null | { corrupt: true } | {
 *   version: unknown,
 *   gameId: unknown,
 *   mode: unknown,
 *   daily: unknown,
 *   savedAt: unknown,
 *   state: unknown,
 * }}
 */
export function parseSavedRun(raw, options = {}) {
  if (raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    return { corrupt: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { corrupt: true };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { corrupt: true };
  }
  try {
    const state =
      typeof options.projectState === 'function'
        ? options.projectState(parsed.state)
        : (parsed.state ?? null);
    return {
      version: parsed.version,
      gameId: parsed.gameId,
      mode: parsed.mode ?? null,
      daily: parsed.daily ?? null,
      savedAt: parsed.savedAt ?? null,
      state: state ?? null,
    };
  } catch {
    return { corrupt: true };
  }
}

/**
 * Browser-side probe body. Must stay self-contained: Playwright serialises it
 * into the page, so it may only use its argument and browser globals.
 */
async function collectSharedResumeProbe({
  runKey,
  reducedMotion,
  promptSelector,
  titleSelector,
  bodySelector,
}) {
  const round = (value) => Math.round(value * 100) / 100;
  const rectOf = (element) => {
    if (!(element instanceof Element)) {
      return null;
    }
    const box = element.getBoundingClientRect();
    return {
      x: round(box.x),
      y: round(box.y),
      width: round(box.width),
      height: round(box.height),
      right: round(box.right),
      bottom: round(box.bottom),
    };
  };
  const textOf = (element) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const prompt = document.querySelector(promptSelector);
  const promptButtons = Array.from(prompt?.querySelectorAll('button') ?? []);
  const buttons = promptButtons.map((button) => {
    const style = window.getComputedStyle(button);
    return {
      testid: button.getAttribute('data-testid') ?? '',
      text: textOf(button),
      className: button.className,
      hidden: button.hidden,
      disabled: button instanceof HTMLButtonElement ? button.disabled : null,
      rect: rectOf(button),
      minHeight: style.minHeight,
      display: style.display,
      visibility: style.visibility,
    };
  });
  const pairs = [];
  for (let left = 0; left < buttons.length; left += 1) {
    for (let right = left + 1; right < buttons.length; right += 1) {
      const a = buttons[left].rect;
      const b = buttons[right].rect;
      if (a === null || b === null) {
        continue;
      }
      const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x));
      const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));
      pairs.push({
        left: buttons[left].testid || buttons[left].text,
        right: buttons[right].testid || buttons[right].text,
        overlapArea: round(overlapX * overlapY),
      });
    }
  }
  const root = document.documentElement;
  return {
    resumePromptPresent: prompt !== null,
    resumePromptHidden: prompt instanceof HTMLElement ? prompt.hidden : null,
    promptTitle: textOf(document.querySelector(titleSelector)),
    promptBody: textOf(prompt?.querySelector(bodySelector) ?? null),
    runResumePresent: document.querySelector('[data-testid="run-resume"]') !== null,
    runDiscardPresent: document.querySelector('[data-testid="run-discard"]') !== null,
    buttons,
    pairs,
    savedRaw: window.localStorage.getItem(runKey),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    document: {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      scrollHeight: root.scrollHeight,
      clientHeight: root.clientHeight,
    },
    environment: {
      prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      prefersReducedMotion: window.matchMedia(
        `(prefers-reduced-motion: ${reducedMotion})`,
      ).matches,
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  };
}

/**
 * Collect the shared resume-prompt probe fields from one Playwright page.
 *
 * The game script supplies the run-save key and the prompt title / body
 * selectors, and may project the game-specific saved state through
 * `projectSavedState`. All other fields, including the raw localStorage read
 * and corrupt parse path, are shared.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{
 *   runKey: string,
 *   titleSelector: string,
 *   bodySelector: string,
 *   reducedMotion?: 'reduce' | 'no-preference',
 *   promptSelector?: string,
 *   projectSavedState?: (state: unknown) => unknown,
 * }} options
 * @returns {Promise<{
 *   resumePromptPresent: boolean,
 *   resumePromptHidden: boolean | null,
 *   promptTitle: string,
 *   promptBody: string,
 *   runResumePresent: boolean,
 *   runDiscardPresent: boolean,
 *   buttons: Array<{
 *     testid: string,
 *     text: string,
 *     className: string,
 *     hidden: boolean,
 *     disabled: boolean | null,
 *     rect: { x: number, y: number, width: number, height: number, right: number, bottom: number } | null,
 *     minHeight: string,
 *     display: string,
 *     visibility: string,
 *   }>,
 *   pairs: Array<{ left: string, right: string, overlapArea: number }>,
 *   saved: null | { corrupt: true } | {
 *     version: unknown,
 *     gameId: unknown,
 *     mode: unknown,
 *     daily: unknown,
 *     savedAt: unknown,
 *     state: unknown,
 *   },
 *   savedRawPresent: boolean,
 *   viewport: { width: number, height: number },
 *   document: { scrollWidth: number, clientWidth: number, scrollHeight: number, clientHeight: number },
 *   environment: { prefersDark: boolean, prefersReducedMotion: boolean, locale: string, timezone: string },
 * }>}
 */
export async function probeResumeOpening(page, options) {
  const {
    runKey,
    titleSelector,
    bodySelector,
    reducedMotion = PROBE_REDUCED_MOTION,
    promptSelector = RESUME_PROMPT_SELECTOR,
    projectSavedState,
  } = options ?? {};
  requireNonEmptyString(runKey, 'probeResumeOpening runKey');
  requireNonEmptyString(titleSelector, 'probeResumeOpening titleSelector');
  requireNonEmptyString(bodySelector, 'probeResumeOpening bodySelector');
  requireNonEmptyString(promptSelector, 'probeResumeOpening promptSelector');
  if (reducedMotion !== 'reduce' && reducedMotion !== 'no-preference') {
    throw new Plan1570ProbeError(
      `probeResumeOpening reducedMotion must be "reduce" or "no-preference"; got ${JSON.stringify(reducedMotion)}.`,
    );
  }
  const raw = await page.evaluate(collectSharedResumeProbe, {
    runKey,
    reducedMotion,
    promptSelector,
    titleSelector,
    bodySelector,
  });
  const saved = parseSavedRun(raw.savedRaw, { projectState: projectSavedState });
  return {
    resumePromptPresent: raw.resumePromptPresent,
    resumePromptHidden: raw.resumePromptHidden,
    promptTitle: raw.promptTitle,
    promptBody: raw.promptBody,
    runResumePresent: raw.runResumePresent,
    runDiscardPresent: raw.runDiscardPresent,
    buttons: raw.buttons,
    pairs: raw.pairs,
    saved,
    savedRawPresent: raw.savedRaw !== null,
    viewport: raw.viewport,
    document: raw.document,
    environment: raw.environment,
  };
}

/**
 * Create the phase assertion recorder used by the capture scripts.
 *
 * Each passing assertion is appended to `assertions` in call order; a failing
 * assertion throws {@link Plan1570ProbeError} with the same
 * `<label>: <name> failed (<detail>)` format the scripts already use.
 *
 * @param {string} label
 * @returns {{
 *   assert: (name: string, condition: unknown, detail?: string) => void,
 *   assertions: string[],
 * }}
 */
export function createCaptureAsserter(label) {
  const prefix = requireNonEmptyString(label, 'createCaptureAsserter label');
  const assertions = [];
  const assert = (name, condition, detail) => {
    if (!condition) {
      throw new Plan1570ProbeError(
        `${prefix}: ${name} failed${detail ? ` (${detail})` : ''}`,
      );
    }
    assertions.push(name);
  };
  return { assert, assertions };
}

function matchesExpected(actual, expected) {
  if (expected instanceof RegExp) {
    return new RegExp(expected.source, expected.flags).test(actual);
  }
  return actual === expected;
}

/**
 * Run the shared assertions that apply to every capture (both Before and
 * After phases, both games):
 *
 * - `no-console-or-page-errors`
 * - `viewport-matches`
 * - `png-matches-viewport`
 * - `dark-reduced-motion`
 * - `locale-timezone`
 * - `no-horizontal-scroll`
 *
 * @param {(name: string, condition: unknown, detail?: string) => void} assert
 * @param {{
 *   errors: readonly string[],
 *   probe: Awaited<ReturnType<typeof probeResumeOpening>>,
 *   viewport: { width: number, height: number },
 *   size: { width: number, height: number },
 *   locale?: string,
 *   timezone?: string,
 * }} input
 */
export function assertCommonCapture(assert, input) {
  const {
    errors,
    probe,
    viewport,
    size,
    locale = PROBE_LOCALE,
    timezone = PROBE_TIMEZONE,
  } = input;
  assert('no-console-or-page-errors', errors.length === 0, errors.join('; '));
  assert(
    'viewport-matches',
    probe.viewport.width === viewport.width && probe.viewport.height === viewport.height,
    JSON.stringify(probe.viewport),
  );
  assert(
    'png-matches-viewport',
    size.width === viewport.width && size.height === viewport.height,
    JSON.stringify(size),
  );
  assert(
    'dark-reduced-motion',
    probe.environment.prefersDark && probe.environment.prefersReducedMotion,
    `${String(probe.environment.prefersDark)}/${String(probe.environment.prefersReducedMotion)}`,
  );
  assert(
    'locale-timezone',
    probe.environment.locale === locale && probe.environment.timezone === timezone,
    `${probe.environment.locale} / ${probe.environment.timezone}`,
  );
  assert(
    'no-horizontal-scroll',
    probe.document.scrollWidth <= probe.document.clientWidth + 1,
    `${probe.document.scrollWidth} > ${probe.document.clientWidth}`,
  );
}

/**
 * Run the shared Before-phase assertions: no resume prompt, no resume / discard
 * entry and no run save.
 *
 * @param {(name: string, condition: unknown, detail?: string) => void} assert
 * @param {Awaited<ReturnType<typeof probeResumeOpening>>} probe
 */
export function assertNoResumePrompt(assert, probe) {
  assert('no-resume-prompt', !probe.resumePromptPresent);
  assert('no-resume-entry', !probe.runResumePresent && !probe.runDiscardPresent);
  assert('no-run-save', !probe.savedRawPresent && probe.saved === null);
}

/**
 * Run the shared After-phase resume-prompt assertions: visible prompt, title
 * and body (string or RegExp), resume / discard entries and labels, every
 * button's touch target / visibility / viewport bounds and every pair's
 * non-overlap.
 *
 * @param {(name: string, condition: unknown, detail?: string) => void} assert
 * @param {Awaited<ReturnType<typeof probeResumeOpening>>} probe
 * @param {{
 *   viewport: { width: number, height: number },
 *   title: string | RegExp,
 *   body: string | RegExp,
 *   resumeLabel?: string,
 *   discardLabel?: string,
 * }} input
 */
export function assertResumePrompt(assert, probe, input) {
  const {
    viewport,
    title,
    body,
    resumeLabel = '继续上一局',
    discardLabel = '重新开始',
  } = input;
  assert(
    'resume-prompt-visible',
    probe.resumePromptPresent && probe.resumePromptHidden === false,
    `${String(probe.resumePromptPresent)}/${String(probe.resumePromptHidden)}`,
  );
  assert('resume-prompt-title', matchesExpected(probe.promptTitle, title), probe.promptTitle);
  assert('resume-prompt-body', matchesExpected(probe.promptBody, body), probe.promptBody);
  assert('resume-and-discard-present', probe.runResumePresent && probe.runDiscardPresent);
  const resume = probe.buttons.find((button) => button.testid === 'run-resume');
  const discard = probe.buttons.find((button) => button.testid === 'run-discard');
  assert('resume-label', resume?.text === resumeLabel, JSON.stringify(resume));
  assert('discard-label', discard?.text === discardLabel, JSON.stringify(discard));
  for (const button of probe.buttons) {
    assert(
      `touch-${button.testid}`,
      button.rect !== null && button.rect.height >= 44 && button.rect.width > 0,
      JSON.stringify(button.rect),
    );
    assert(
      `visible-${button.testid}`,
      button.hidden === false &&
        button.disabled === false &&
        button.display !== 'none' &&
        button.visibility !== 'hidden',
      JSON.stringify(button),
    );
    assert(
      `in-viewport-${button.testid}`,
      button.rect !== null &&
        button.rect.x >= -0.5 &&
        button.rect.right <= viewport.width + 0.5 &&
        button.rect.y >= -0.5 &&
        button.rect.bottom <= viewport.height + 0.5,
      JSON.stringify(button.rect),
    );
  }
  for (const pair of probe.pairs) {
    assert(
      `no-overlap-${pair.left}-${pair.right}`,
      pair.overlapArea === 0,
      String(pair.overlapArea),
    );
  }
}

/**
 * Build the shared `environment` block of `capture-report.json` from the fixed
 * capture-env contract and the current process environment.
 *
 * @param {{
 *   browserVersion: string,
 *   env?: Record<string, string | undefined>,
 *   engine?: string,
 *   target?: string,
 *   theme?: string,
 *   reducedMotion?: string,
 *   locale?: string,
 *   timezone?: string,
 * }} options
 * @returns {{
 *   source: 'host' | 'container',
 *   target: string,
 *   engine: string,
 *   dpr: string,
 *   platform: string,
 *   expectedPlatform: string,
 *   imageRepository: string,
 *   imageTag: string,
 *   imageDigest: string,
 *   browserVersion: string,
 *   theme: string,
 *   reducedMotion: string,
 *   locale: string,
 *   timezone: string,
 * }}
 */
export function buildCaptureEnvironment(options = {}) {
  const {
    browserVersion,
    env = process.env,
    engine = 'chromium',
    target = CAPTURE_TARGET_IDS.DESKTOP,
    theme = PROBE_THEME,
    reducedMotion = PROBE_REDUCED_MOTION,
    locale = PROBE_LOCALE,
    timezone = PROBE_TIMEZONE,
  } = options;
  requireNonEmptyString(browserVersion, 'buildCaptureEnvironment browserVersion');
  return {
    source: env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
    target,
    engine,
    dpr: env[CAPTURE_TARGET_DPR_VAR] ?? '1',
    platform: env[CAPTURE_PLATFORM_VAR] ?? 'unavailable',
    expectedPlatform: CAPTURE_PLATFORM,
    imageRepository: PLAYWRIGHT_IMAGE_REPOSITORY,
    imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
    imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
    browserVersion,
    theme,
    reducedMotion,
    locale,
    timezone,
  };
}

/**
 * Build the shared `capture-report.json` schema for one resume-prompt evidence
 * script. `captureCommand`, `baselineShort` and `afterShort` are derived from
 * the script path and fixed commits so each game script only supplies its
 * commits, provenance, environment, scenario, captures and assertions.
 *
 * @param {{
 *   script: string,
 *   issue: number,
 *   subtask: string,
 *   title: string,
 *   baselineCommit: string,
 *   afterCommit: string,
 *   provenance: Record<string, unknown>,
 *   environment: Record<string, unknown>,
 *   scenario: Record<string, unknown>,
 *   captures: unknown[],
 *   assertions: { before: Record<string, string[]>, after: Record<string, string[]> },
 * }} options
 * @returns {{
 *   script: string,
 *   issue: number,
 *   subtask: string,
 *   title: string,
 *   captureCommand: string,
 *   baselineCommit: string,
 *   baselineShort: string,
 *   afterCommit: string,
 *   afterShort: string,
 *   provenance: Record<string, unknown>,
 *   environment: Record<string, unknown>,
 *   scenario: Record<string, unknown>,
 *   captures: unknown[],
 *   assertions: { before: Record<string, string[]>, after: Record<string, string[]> },
 * }}
 */
export function buildCaptureReport(options = {}) {
  const {
    script,
    issue,
    subtask,
    title,
    baselineCommit,
    afterCommit,
    provenance,
    environment,
    scenario,
    captures,
    assertions,
  } = options;
  requireNonEmptyString(script, 'buildCaptureReport script');
  if (!Number.isInteger(issue) || issue <= 0) {
    throw new Plan1570ProbeError(
      `buildCaptureReport issue must be a positive integer; got ${JSON.stringify(issue)}.`,
    );
  }
  requireNonEmptyString(subtask, 'buildCaptureReport subtask');
  requireNonEmptyString(title, 'buildCaptureReport title');
  requireCommit(baselineCommit, 'buildCaptureReport baselineCommit');
  requireCommit(afterCommit, 'buildCaptureReport afterCommit');
  requireRecord(provenance, 'buildCaptureReport provenance');
  requireRecord(environment, 'buildCaptureReport environment');
  requireRecord(scenario, 'buildCaptureReport scenario');
  if (!Array.isArray(captures)) {
    throw new Plan1570ProbeError('buildCaptureReport captures must be an array.');
  }
  requireRecord(assertions, 'buildCaptureReport assertions');
  requireRecord(assertions.before, 'buildCaptureReport assertions.before');
  requireRecord(assertions.after, 'buildCaptureReport assertions.after');
  return {
    script,
    issue,
    subtask,
    title,
    captureCommand: `npm run screenshots:container -- ${script}`,
    baselineCommit,
    baselineShort: baselineCommit.slice(0, 8),
    afterCommit,
    afterShort: afterCommit.slice(0, 8),
    provenance,
    environment,
    scenario,
    captures,
    assertions,
  };
}
