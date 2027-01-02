import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  resetNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';
import { cleanContextOptions } from './difficulty-e2e';
import * as snake from './snake-helpers';
import * as tetris from './tetris-helpers';
import * as game2048 from './2048-helpers';
import * as breakout from './breakout-helpers';
import * as minesweeper from './minesweeper-helpers';
import * as zhenSha from './zhen-sha-helpers';
import {
  createOnlineRoom,
  openOnlineRoom,
  revealCell,
  waitForMatchEnd,
  waitForMyTurn,
  waitForRoomPhase,
  waitForSeriesRound,
  waitForSeriesScore,
} from './minesweeper-online-helpers';
import { ONLINE_ROOM_MANAGER_OPTIONS } from './online-room-server';
import { getDifficulty } from '../../src/games/minesweeper/difficulty';
import { createMatchEngine } from '../../src/games/minesweeper/online/adapter';
import { SAVE_FILE_KEY_PREFIX } from '../../src/share/save-file';
import { SETTINGS_STORAGE_KEYS } from '../../src/share/settings';

/**
 * Issue #2399 large / xlarge game text-scale matrix, shared by the desktop
 * Chromium, Pixel 7 and mobile-webkit projects.
 *
 * Every single-player game (`snake`, `tetris`, `2048`, `breakout`,
 * `minesweeper`, `zhen-sha`) and the online Minesweeper entry / waiting /
 * playing / series / finished surfaces run through the same matrix at both
 * `large` (20px root) and `xlarge` (24px root), in both the 1440x1000 and
 * 320x640 viewports. Each tier is compared against the real `normal` (16px
 * root) render of the same state and viewport, so a stylesheet that ignores the
 * tier or shrinks text cannot satisfy the assertions:
 *
 * - `html[data-text-scale]` mirrors the seeded setting and the computed root /
 *   body font sizes are exactly 16 / 20 / 24px;
 * - representative text on each game state reports a strictly larger computed
 *   `font-size` than the previous tier;
 * - the document never scrolls horizontally, key containers stay inside the
 *   viewport without clipping content, and sampled text keeps its full box;
 * - overlay actions and the other key controls (start, continue, replay,
 *   difficulty, ready, room entry) are at least 44x44, fit inside the viewport
 *   and keep an uncovered hit point without overlapping each other;
 * - canvas-backed games keep the exact logical canvas size, CSS box and pixel
 *   signature measured on the normal tier, except the Zhen Sha settlement
 *   seal, which keeps its logical size and pixels but deliberately scales its
 *   CSS box down at `large` / `xlarge` to keep the actions on the first
 *   screen; DOM boards keep their cell count;
 * - single-player flows and the online entry land with zero fetch / XHR /
 *   WebSocket calls, and no state emits a console or page error.
 *
 * The existing normal-tier cases are not edited; the `normal` pass here only
 * measures the baseline each `large` / `xlarge` pass must exceed.
 *
 * `game-text-scale.spec.ts` (desktop Chromium),
 * `game-text-scale.mobile.spec.ts` (Pixel 7) and
 * `game-text-scale.mobile.webkit.spec.ts` (WebKit phone) only wire
 * `defineGameTextScaleCases()` in.
 */

test.use({ timezoneId: 'UTC', serviceWorkers: 'block' });

/** Viewports the matrix covers in every Playwright project. */
const VIEWPORTS = [
  { width: 1440, height: 1000 },
  { width: 320, height: 640 },
] as const;

type Tier = 'normal' | 'large' | 'xlarge';

/** Root font size contract for each tier (settings.textScale). */
const TIER_ROOT_PX: Readonly<Record<Tier, number>> = {
  normal: 16,
  large: 20,
  xlarge: 24,
};

const LARGE_TIERS = ['large', 'xlarge'] as const satisfies readonly Tier[];
const MATRIX_TIERS = ['normal', ...LARGE_TIERS] as const satisfies readonly Tier[];

/** Allowed sub-pixel slack for layout and scroll comparisons. */
const SLACK_PX = 1;

/** Allowed sub-pixel slack when comparing a canvas CSS box across tiers. */
const CSS_BOX_TOLERANCE_PX = 0.5;

/** Minimum touch target in CSS pixels. */
const MIN_TOUCH_TARGET_PX = 44;

/** Shell key that stores the selected text scale. */
const TEXT_SCALE_KEY = `${SAVE_FILE_KEY_PREFIX}${SETTINGS_STORAGE_KEYS.textScale}`;

/** Minimum computed font-size growth between consecutive tiers. */
const MIN_FONT_GROWTH_PX = 0.25;

const MINESWEEPER_RUN_KEY = 'playground:v1:minesweeper.run';
const ZHEN_SHA_RUN_KEY = 'playground:v1:zhen-sha.run';

interface Viewport {
  readonly width: number;
  readonly height: number;
}

interface CanvasExpectation {
  readonly selector: string;
  /** Compare the backing-store pixel hash against the normal-tier baseline. */
  readonly comparePixels: boolean;
  /**
   * Compare the CSS box against the normal-tier baseline. Defaults to true;
   * the Zhen Sha settlement seal opts out because its large / xlarge rules
   * deliberately shrink it to keep the actions on the first screen.
   */
  readonly compareCssBox?: boolean;
}

interface StateSpec {
  readonly id: string;
  readonly containers: readonly string[];
  readonly samples: readonly string[];
  /** Controls that may be below the fold but must fit when scrolled into view. */
  readonly targets?: readonly string[];
  /** Overlay actions that must be fully inside the viewport without scrolling. */
  readonly firstScreenTargets?: readonly string[];
  readonly canvases?: readonly CanvasExpectation[];
  /** Exact visible element count, fixed across every tier. */
  readonly counts?: Readonly<Record<string, number>>;
  /** Defaults to true; only the live online room states opt out. */
  readonly noNetwork?: boolean;
}

interface CanvasMetrics {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly signature: string | null;
}

interface StateMetrics {
  readonly canvases: Readonly<Record<string, CanvasMetrics>>;
  readonly counts: Readonly<Record<string, number>>;
}

interface FlowContext {
  readonly page: Page;
  readonly tier: Tier;
  readonly viewport: Viewport;
  readonly label: string;
  record(stateId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Shared assertion helpers
// ---------------------------------------------------------------------------

/** WebKit can keep stale computed styles after a root attribute change. */
async function settleStyles(page: Page): Promise<void> {
  const browserName = page.context().browser()?.browserType().name();
  if (browserName !== 'webkit') {
    return;
  }
  await page.evaluate(() => {
    const root = document.documentElement;
    // The root recalc fixes the root size, but WebKit can keep body's rem
    // value cached from the previous tier until body itself is repainted.
    root.style.display = 'none';
    void root.offsetHeight;
    root.style.removeProperty('display');
    void document.body.offsetHeight;
    document.body.style.display = 'none';
    void document.body.offsetHeight;
    document.body.style.removeProperty('display');
    void root.offsetHeight;
  });
}

/** Seed only the text-scale setting for one matrix cell. */
async function seedTextScale(page: Page, tier: Tier): Promise<void> {
  await page.evaluate(
    ({ key, value }) => {
      localStorage.clear();
      localStorage.setItem(key, value);
    },
    { key: TEXT_SCALE_KEY, value: tier },
  );
}

/** Read the root mirror attributes and the computed root / body font sizes. */
async function expectRootMirror(
  page: Page,
  tier: Tier,
  label: string,
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          attribute: document.documentElement.dataset.textScale,
          rootPx: Number.parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ),
          bodyPx: Number.parseFloat(getComputedStyle(document.body).fontSize),
        })),
      { message: `${label}: html[data-text-scale] and root/body font-size` },
    )
    .toEqual({
      attribute: tier,
      rootPx: TIER_ROOT_PX[tier],
      bodyPx: TIER_ROOT_PX[tier],
    });
}

/** Measured computed font size per sample selector on the current state. */
async function measureFontSizes(
  page: Page,
  selectors: readonly string[],
): Promise<Record<string, number>> {
  return page.evaluate((list) => {
    const sizes: Record<string, number> = {};
    for (const selector of list) {
      const elements = Array.from(
        document.querySelectorAll<HTMLElement>(selector),
      );
      const visible = elements.find((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0
        );
      });
      if (visible === undefined) {
        throw new Error(`the matrix found no visible text for ${selector}`);
      }
      sizes[selector] = Number.parseFloat(getComputedStyle(visible).fontSize);
    }
    return sizes;
  }, [...selectors]);
}

/** Assert the document does not scroll horizontally at the active viewport. */
async function expectNoHorizontalScroll(
  page: Page,
  label: string,
): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: documentElement.scrollWidth ${overflow.scrollWidth} must fit window.innerWidth ${overflow.innerWidth}`,
  ).toBeLessThanOrEqual(overflow.innerWidth + SLACK_PX);
  expect(
    overflow.scrollWidth,
    `${label}: documentElement.scrollWidth ${overflow.scrollWidth} must fit clientWidth ${overflow.clientWidth}`,
  ).toBeLessThanOrEqual(overflow.clientWidth + SLACK_PX);
}

/** Assert every key container stays horizontally inside the viewport. */
async function expectContainersInside(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  const failures = await page.evaluate(
    ({ list, slack }) => {
      const problems: string[] = [];
      for (const selector of list) {
        const elements = Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        ).filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
        if (elements.length === 0) {
          problems.push(`${selector}: no visible container`);
          continue;
        }
        for (const [index, element] of elements.entries()) {
          const rect = element.getBoundingClientRect();
          if (rect.left < -slack) {
            problems.push(
              `${selector}[${index}]: left ${rect.left.toFixed(2)} is outside the viewport`,
            );
          }
          if (rect.right > window.innerWidth + slack) {
            problems.push(
              `${selector}[${index}]: right ${rect.right.toFixed(2)} exceeds ${window.innerWidth}`,
            );
          }
          const style = getComputedStyle(element);
          const scrollable =
            style.overflowX === 'auto' || style.overflowX === 'scroll';
          if (!scrollable && element.scrollWidth > element.clientWidth + slack) {
            problems.push(
              `${selector}[${index}]: content width ${element.scrollWidth} exceeds its ${element.clientWidth}px box`,
            );
          }
        }
      }
      return problems;
    },
    { list: [...selectors], slack: SLACK_PX },
  );
  expect(failures, `${label}: key containers`).toEqual([]);
}

/** Assert sampled text and buttons keep their whole content box (no clipping). */
async function expectSamplesNotClipped(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  const failures = await page.evaluate(
    ({ list, slack }) => {
      const problems: string[] = [];
      for (const selector of list) {
        const elements = Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        ).filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
        if (elements.length === 0) {
          problems.push(`${selector}: no visible text`);
          continue;
        }
        for (const [index, element] of elements.entries()) {
          const rect = element.getBoundingClientRect();
          if (rect.left < -slack) {
            problems.push(
              `${selector}[${index}]: text box starts at ${rect.left.toFixed(2)} outside the viewport`,
            );
          }
          if (rect.right > window.innerWidth + slack) {
            problems.push(
              `${selector}[${index}]: text box ends at ${rect.right.toFixed(2)} beyond ${window.innerWidth}`,
            );
          }
          const style = getComputedStyle(element);
          if (style.display === 'inline') {
            continue;
          }
          if (
            style.overflowX !== 'visible' &&
            element.scrollWidth > element.clientWidth + slack
          ) {
            problems.push(
              `${selector}[${index}]: text width ${element.scrollWidth} exceeds its ${element.clientWidth}px box`,
            );
          }
          if (
            style.overflowY !== 'visible' &&
            element.scrollHeight > element.clientHeight + slack
          ) {
            problems.push(
              `${selector}[${index}]: text height ${element.scrollHeight} exceeds its ${element.clientHeight}px box`,
            );
          }
        }
      }
      return problems;
    },
    { list: [...selectors], slack: SLACK_PX },
  );
  expect(failures, `${label}: clipped text`).toEqual([]);
}

/** Assert the visible target boxes do not overlap each other. */
async function expectNoTargetOverlap(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  if (selectors.length === 0) {
    return;
  }
  const failures = await page.evaluate(
    ({ list, slack }) => {
      const problems: string[] = [];
      const seen = new Set<HTMLElement>();
      const boxes: Array<{ name: string; rect: DOMRect }> = [];
      for (const selector of list) {
        for (const element of Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        )) {
          if (seen.has(element)) {
            continue;
          }
          seen.add(element);
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            rect.width <= 0 ||
            rect.height <= 0
          ) {
            continue;
          }
          boxes.push({ name: selector, rect });
        }
      }
      for (let left = 0; left < boxes.length; left += 1) {
        for (let right = left + 1; right < boxes.length; right += 1) {
          const a = boxes[left];
          const b = boxes[right];
          if (a === undefined || b === undefined) {
            continue;
          }
          const overlapX =
            Math.min(a.rect.right, b.rect.right) -
            Math.max(a.rect.left, b.rect.left);
          const overlapY =
            Math.min(a.rect.bottom, b.rect.bottom) -
            Math.max(a.rect.top, b.rect.top);
          if (overlapX > slack && overlapY > slack) {
            problems.push(
              `${a.name} overlaps ${b.name} by ${overlapX.toFixed(1)}x${overlapY.toFixed(1)}px`,
            );
          }
        }
      }
      return problems;
    },
    { list: [...selectors], slack: SLACK_PX },
  );
  expect(failures, `${label}: overlapping controls`).toEqual([]);
}

/** Assert key controls are >=44x44 and fully inside the first viewport. */
async function expectFirstScreenTargets(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  if (selectors.length === 0) {
    return;
  }
  const failures = await page.evaluate(
    ({ list, slack, minimum }) => {
      const problems: string[] = [];
      for (const selector of list) {
        const elements = Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        ).filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
        if (elements.length === 0) {
          problems.push(`${selector}: no visible first-screen target`);
          continue;
        }
        for (const [index, element] of elements.entries()) {
          const name = `${selector}[${index}]`;
          const rect = element.getBoundingClientRect();
          if (rect.width < minimum) {
            problems.push(
              `${name}: width ${rect.width.toFixed(1)} is below ${minimum}px`,
            );
          }
          if (rect.height < minimum) {
            problems.push(
              `${name}: height ${rect.height.toFixed(1)} is below ${minimum}px`,
            );
          }
          if (rect.left < -slack) {
            problems.push(
              `${name}: left ${rect.left.toFixed(1)} is outside the viewport`,
            );
          }
          if (rect.top < -slack) {
            problems.push(
              `${name}: top ${rect.top.toFixed(1)} is outside the viewport`,
            );
          }
          if (rect.right > window.innerWidth + slack) {
            problems.push(
              `${name}: right ${rect.right.toFixed(1)} exceeds ${window.innerWidth}`,
            );
          }
          if (rect.bottom > window.innerHeight + slack) {
            problems.push(
              `${name}: bottom ${rect.bottom.toFixed(1)} exceeds ${window.innerHeight}`,
            );
          }
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          if (
            x < 0 ||
            y < 0 ||
            x > window.innerWidth ||
            y > window.innerHeight
          ) {
            continue;
          }
          const hit = document.elementFromPoint(x, y);
          if (hit === null || !(hit === element || element.contains(hit))) {
            problems.push(
              `${name}: center is covered by ${hit === null ? '<none>' : `${hit.tagName.toLowerCase()}.${String(hit.className)}`}`,
            );
          }
        }
      }
      return problems;
    },
    {
      list: [...selectors],
      slack: SLACK_PX,
      minimum: MIN_TOUCH_TARGET_PX,
    },
  );
  expect(failures, `${label}: first-screen controls`).toEqual([]);
}

/** Assert key controls are >=44x44, inside the viewport once scrolled and uncovered. */
async function expectTouchTargets(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count();
    let visible = 0;
    for (let index = 0; index < count; index += 1) {
      const target = locator.nth(index);
      if (!(await target.isVisible())) {
        continue;
      }
      visible += 1;
      // Centre the control in the viewport so the sticky shell header cannot
      // shadow it during the elementFromPoint check.
      await target.evaluate((element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      const box = await target.boundingBox();
      const targetLabel = `${label}: ${selector}[${index}]`;
      expect(box, `${targetLabel} must render a box`).not.toBeNull();
      if (box === null) {
        continue;
      }
      const viewport = page.viewportSize();
      const viewportWidth = viewport?.width ?? 0;
      const viewportHeight = viewport?.height ?? 0;
      expect(
        box.width,
        `${targetLabel} must be at least ${MIN_TOUCH_TARGET_PX}px wide`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
      expect(
        box.height,
        `${targetLabel} must be at least ${MIN_TOUCH_TARGET_PX}px tall`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
      expect(
        box.x,
        `${targetLabel} starts inside the viewport`,
      ).toBeGreaterThanOrEqual(-SLACK_PX);
      expect(
        box.x + box.width,
        `${targetLabel} ends inside the viewport`,
      ).toBeLessThanOrEqual(viewportWidth + SLACK_PX);
      expect(
        box.y,
        `${targetLabel} top is inside the viewport`,
      ).toBeGreaterThanOrEqual(-SLACK_PX);
      expect(
        box.y + box.height,
        `${targetLabel} bottom is inside the viewport`,
      ).toBeLessThanOrEqual(viewportHeight + SLACK_PX);

      const hitCheck = await target.evaluate((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const left = Math.max(rect.left + 1, 1);
        const right = Math.min(rect.right - 1, window.innerWidth - 1);
        const top = Math.max(rect.top + 1, 1);
        const bottom = Math.min(rect.bottom - 1, window.innerHeight - 1);
        if (right <= left || bottom <= top) {
          return { inViewport: false, covered: false, hit: '' };
        }
        const hit = document.elementFromPoint(
          (left + right) / 2,
          (top + bottom) / 2,
        );
        const covered =
          hit !== null && !(hit === element || element.contains(hit));
        return {
          inViewport: true,
          covered,
          hit:
            hit === null
              ? '<none>'
              : `${hit.tagName.toLowerCase()}.${String(hit.className)}`,
          hidden: Number(style.opacity) === 0,
        };
      });
      expect(
        hitCheck.inViewport,
        `${targetLabel} must have a visible point inside the viewport`,
      ).toBe(true);
      if (!('hidden' in hitCheck && hitCheck.hidden)) {
        expect(
          hitCheck.covered,
          `${targetLabel} must not be covered by ${hitCheck.hit}`,
        ).toBe(false);
      }
    }
    expect(
      visible,
      `${label}: ${selector} must render at least one visible target`,
    ).toBeGreaterThan(0);
  }
}

// ---------------------------------------------------------------------------
// Canvas / DOM board invariance
// ---------------------------------------------------------------------------

async function readCanvasMetrics(
  page: Page,
  selector: string,
  comparePixels: boolean,
): Promise<CanvasMetrics> {
  return page.evaluate(
    ({ canvasSelector, pixels }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(canvasSelector);
      if (canvas === null) {
        throw new Error(`the matrix found no canvas for ${canvasSelector}`);
      }
      const rect = canvas.getBoundingClientRect();
      let signature: string | null = null;
      if (pixels) {
        const context = canvas.getContext('2d');
        if (context === null) {
          throw new Error(`the matrix could not read 2D pixels for ${canvasSelector}`);
        }
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let hash = 2166136261;
        for (let index = 0; index < data.length; index += 1) {
          hash ^= data[index] ?? 0;
          hash = Math.imul(hash, 16777619);
        }
        signature = `${canvas.width}x${canvas.height}:${(hash >>> 0).toString(16)}`;
      }
      return {
        logicalWidth: canvas.width,
        logicalHeight: canvas.height,
        cssWidth: rect.width,
        cssHeight: rect.height,
        signature,
      };
    },
    { canvasSelector: selector, pixels: comparePixels },
  );
}

/** Wait for two consecutive equal canvas reads so a first frame is not sampled. */
async function waitForStableCanvas(
  page: Page,
  selector: string,
  comparePixels: boolean,
): Promise<CanvasMetrics> {
  let previous: CanvasMetrics | null = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const current = await readCanvasMetrics(page, selector, comparePixels);
    if (
      previous !== null &&
      previous.logicalWidth === current.logicalWidth &&
      previous.logicalHeight === current.logicalHeight &&
      Math.abs(previous.cssWidth - current.cssWidth) <= CSS_BOX_TOLERANCE_PX &&
      Math.abs(previous.cssHeight - current.cssHeight) <= CSS_BOX_TOLERANCE_PX &&
      previous.signature === current.signature
    ) {
      return current;
    }
    previous = current;
    await page.waitForTimeout(50);
  }
  throw new Error(`canvas ${selector} did not stabilize`);
}

async function collectMetrics(
  page: Page,
  spec: StateSpec,
): Promise<StateMetrics> {
  const canvases: Record<string, CanvasMetrics> = {};
  for (const expectation of spec.canvases ?? []) {
    canvases[expectation.selector] = await waitForStableCanvas(
      page,
      expectation.selector,
      expectation.comparePixels,
    );
  }
  const counts: Record<string, number> = {};
  for (const [selector, expected] of Object.entries(spec.counts ?? {})) {
    const actual = await page.locator(selector).count();
    expect(actual, `${spec.id}: ${selector} count`).toBe(expected);
    counts[selector] = actual;
  }
  return { canvases, counts };
}

function expectCanvasMatchesBaseline(
  spec: StateSpec,
  base: StateMetrics,
  current: StateMetrics,
  label: string,
): void {
  for (const expectation of spec.canvases ?? []) {
    const before = base.canvases[expectation.selector];
    const after = current.canvases[expectation.selector];
    expect(
      before,
      `${label}: ${expectation.selector} must have a normal baseline`,
    ).toBeDefined();
    expect(
      after,
      `${label}: ${expectation.selector} must be readable`,
    ).toBeDefined();
    if (before === undefined || after === undefined) {
      continue;
    }
    expect(
      after.logicalWidth,
      `${label}: ${expectation.selector} logical width`,
    ).toBe(before.logicalWidth);
    expect(
      after.logicalHeight,
      `${label}: ${expectation.selector} logical height`,
    ).toBe(before.logicalHeight);
    if (expectation.compareCssBox !== false) {
      expect(
        Math.abs(after.cssWidth - before.cssWidth),
        `${label}: ${expectation.selector} CSS width`,
      ).toBeLessThanOrEqual(CSS_BOX_TOLERANCE_PX);
      expect(
        Math.abs(after.cssHeight - before.cssHeight),
        `${label}: ${expectation.selector} CSS height`,
      ).toBeLessThanOrEqual(CSS_BOX_TOLERANCE_PX);
    }
    if (expectation.comparePixels) {
      expect(
        after.signature,
        `${label}: ${expectation.selector} pixel signature`,
      ).toBe(before.signature);
    }
  }
  expect(current.counts, `${label}: DOM board counts`).toEqual(base.counts);
}

// ---------------------------------------------------------------------------
// Game flows
// ---------------------------------------------------------------------------

const SNAKE_COMMON_SAMPLES = [
  '.eyebrow',
  '.snake-stat dt',
  '.snake-stat dd',
  '.snake-panel h2',
  '.snake-hint',
] as const;

const TETRIS_COMMON_SAMPLES = [
  '.eyebrow',
  '.tetris-stat dt',
  '.tetris-stat dd',
  '.tetris-panel h2',
  '.tetris-hint',
] as const;

const GAME_2048_COMMON_SAMPLES = [
  '.eyebrow',
  '.game-2048-stat dt',
  '.game-2048-stat dd',
  '.game-2048-panel h2',
  '.game-2048-hint',
] as const;

const BREAKOUT_COMMON_SAMPLES = [
  '.eyebrow',
  '.breakout-stat dt',
  '.breakout-stat dd',
  '.breakout-panel h2',
  '.breakout-hint',
] as const;

const MINESWEEPER_COMMON_SAMPLES = [
  '.eyebrow',
  '.minesweeper-stat dt',
  '.minesweeper-stat dd',
  '.minesweeper-panel h2',
  '.minesweeper-summary span',
  '.minesweeper-summary strong',
  '.minesweeper-hint',
] as const;

const ZHEN_SHA_COMMON_SAMPLES = [
  '.eyebrow',
  '.zhen-sha-stat dt',
  '.zhen-sha-stat dd',
  '.zhen-sha-panel h2',
  '.zhen-sha-row strong',
  '.zhen-sha-gesture-note',
  '.zhen-sha-note',
] as const;

const ONLINE_COMMON_SAMPLES = [
  '.eyebrow',
  '.online-room__card .panel-kicker',
  '.online-room__hint',
] as const;

const SNAKE_STATES: Readonly<Record<string, StateSpec>> = {
  ready: {
    id: 'snake-ready',
    containers: [
      '[data-testid="snake-game"]',
      '.snake-layout',
      '.snake-main',
      '.snake-stage',
      '.snake-panel',
      '[data-testid="overlay"]',
      '.snake-overlay-card',
    ],
    samples: [
      ...SNAKE_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
    canvases: [
      { selector: '[data-testid="snake-board"] canvas', comparePixels: true },
    ],
  },
  playing: {
    id: 'snake-playing',
    containers: [
      '[data-testid="snake-game"]',
      '.snake-layout',
      '.snake-main',
      '.snake-stage',
      '.snake-panel',
      '.snake-difficulty',
    ],
    samples: [...SNAKE_COMMON_SAMPLES, '.snake-row strong'],
    targets: [
      '[data-testid="difficulty-selector"] [data-difficulty]',
      '[data-testid="snake-game"] [data-action="pause"]',
      '[data-testid="snake-game"] [data-action="restart"]',
    ],
  },
  paused: {
    id: 'snake-paused',
    containers: [
      '[data-testid="snake-game"]',
      '.snake-layout',
      '.snake-main',
      '.snake-stage',
      '.snake-panel',
      '[data-testid="overlay"]',
      '.snake-overlay-card',
    ],
    samples: [
      ...SNAKE_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
  resume: {
    id: 'snake-resume',
    containers: [
      '[data-testid="snake-game"]',
      '.snake-layout',
      '.snake-main',
      '.snake-stage',
      '.snake-panel',
      '[data-testid="overlay"]',
      '.snake-overlay-card',
    ],
    samples: [
      ...SNAKE_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: 'snake-settlement',
    containers: [
      '[data-testid="snake-game"]',
      '.snake-layout',
      '.snake-main',
      '.snake-stage',
      '.snake-panel',
      '[data-testid="overlay"]',
      '.snake-overlay-card',
    ],
    samples: [
      ...SNAKE_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
      '[data-testid="overlay-score"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
};

const TETRIS_STATES: Readonly<Record<string, StateSpec>> = {
  ready: {
    id: 'tetris-ready',
    containers: [
      '[data-testid="tetris-game"]',
      '.tetris-layout',
      '.tetris-main',
      '.tetris-stage',
      '.tetris-panel',
      '[data-testid="overlay"]',
      '.tetris-overlay-card',
    ],
    samples: [
      ...TETRIS_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
    canvases: [
      { selector: '[data-testid="tetris-board"] canvas', comparePixels: true },
    ],
  },
  playing: {
    id: 'tetris-playing',
    containers: [
      '[data-testid="tetris-game"]',
      '.tetris-layout',
      '.tetris-main',
      '.tetris-stage',
      '.tetris-panel',
      '.tetris-difficulty',
    ],
    samples: [...TETRIS_COMMON_SAMPLES, '.tetris-row strong'],
    targets: [
      '[data-testid="difficulty-selector"] [data-difficulty]',
      '[data-testid="pause-button"]',
      '[data-testid="restart-button"]',
    ],
  },
  paused: {
    id: 'tetris-paused',
    containers: [
      '[data-testid="tetris-game"]',
      '.tetris-layout',
      '.tetris-main',
      '.tetris-stage',
      '.tetris-panel',
      '[data-testid="overlay"]',
      '.tetris-overlay-card',
    ],
    samples: [
      ...TETRIS_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
  resume: {
    id: 'tetris-resume',
    containers: [
      '[data-testid="tetris-game"]',
      '.tetris-layout',
      '.tetris-main',
      '.tetris-stage',
      '.tetris-panel',
      '[data-testid="overlay"]',
      '.tetris-overlay-card',
    ],
    samples: [
      ...TETRIS_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: 'tetris-settlement',
    containers: [
      '[data-testid="tetris-game"]',
      '.tetris-layout',
      '.tetris-main',
      '.tetris-stage',
      '.tetris-panel',
      '[data-testid="overlay"]',
      '.tetris-overlay-card',
    ],
    samples: [
      ...TETRIS_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
};

const GAME_2048_STATES: Readonly<Record<string, StateSpec>> = {
  ready: {
    id: '2048-ready',
    containers: [
      '[data-testid="2048-game"]',
      '.game-2048-layout',
      '.game-2048-main',
      '.game-2048-stage',
      '.game-2048-panel',
      '[data-testid="overlay"]',
      '.game-2048-overlay-card',
    ],
    samples: [
      ...GAME_2048_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
    canvases: [
      { selector: '[data-testid="2048-board"] canvas', comparePixels: true },
    ],
  },
  playing: {
    id: '2048-playing',
    containers: [
      '[data-testid="2048-game"]',
      '.game-2048-layout',
      '.game-2048-main',
      '.game-2048-stage',
      '.game-2048-panel',
      '.game-2048-difficulty',
    ],
    samples: [...GAME_2048_COMMON_SAMPLES, '.game-2048-row strong'],
    targets: [
      '[data-testid="difficulty-selector"] [data-difficulty]',
      '[data-testid="restart-button"]',
    ],
  },
  resume: {
    id: '2048-resume',
    containers: [
      '[data-testid="2048-game"]',
      '.game-2048-layout',
      '.game-2048-main',
      '.game-2048-stage',
      '.game-2048-panel',
      '[data-testid="overlay"]',
      '.game-2048-overlay-card',
    ],
    samples: [
      ...GAME_2048_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: '2048-settlement',
    containers: [
      '[data-testid="2048-game"]',
      '.game-2048-layout',
      '.game-2048-main',
      '.game-2048-stage',
      '.game-2048-panel',
      '[data-testid="overlay"]',
      '.game-2048-overlay-card',
    ],
    samples: [
      ...GAME_2048_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
};

const BREAKOUT_SETTLE_BRICKS = [
  { row: 0, col: 0 },
  { row: 7, col: 0 },
] as const;

const BREAKOUT_SLOW_BALL = {
  ...breakout.BALL_UNDER_FIRST_BRICK,
  vy: -100,
} as const;

const BREAKOUT_STATES: Readonly<Record<string, StateSpec>> = {
  ready: {
    id: 'breakout-ready',
    containers: [
      '[data-testid="breakout-game"]',
      '.breakout-layout',
      '.breakout-main',
      '.breakout-stage',
      '.breakout-panel',
      '[data-testid="overlay"]',
      '.breakout-overlay-card',
    ],
    samples: [
      ...BREAKOUT_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
    canvases: [
      { selector: '[data-testid="breakout-board"] canvas', comparePixels: true },
    ],
  },
  playing: {
    id: 'breakout-playing',
    containers: [
      '[data-testid="breakout-game"]',
      '.breakout-layout',
      '.breakout-main',
      '.breakout-stage',
      '.breakout-panel',
      '.breakout-difficulty',
    ],
    samples: [...BREAKOUT_COMMON_SAMPLES, '.breakout-row strong'],
    targets: [
      '[data-testid="difficulty-selector"] [data-difficulty]',
      '[data-testid="restart-button"]',
    ],
  },
  resume: {
    id: 'breakout-resume',
    containers: [
      '[data-testid="breakout-game"]',
      '.breakout-layout',
      '.breakout-main',
      '.breakout-stage',
      '.breakout-panel',
      '[data-testid="overlay"]',
      '.breakout-overlay-card',
    ],
    samples: [
      ...BREAKOUT_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: 'breakout-settlement',
    containers: [
      '[data-testid="breakout-game"]',
      '.breakout-layout',
      '.breakout-main',
      '.breakout-stage',
      '.breakout-panel',
      '[data-testid="overlay"]',
      '.breakout-overlay-card',
    ],
    samples: [
      ...BREAKOUT_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay-actions"] .button'],
  },
};

const MINESWEEPER_STATES: Readonly<Record<string, StateSpec>> = {
  ready: {
    id: 'minesweeper-ready',
    containers: [
      '[data-testid="minesweeper-game"]',
      '.minesweeper-layout',
      '.minesweeper-main',
      '.minesweeper-stage',
      '.minesweeper-panel',
      '.minesweeper-difficulty',
    ],
    samples: [...MINESWEEPER_COMMON_SAMPLES, '.minesweeper-preset'],
    targets: [
      '[data-testid="difficulty-presets"] [data-difficulty]',
      '[data-testid="custom-rows"]',
      '[data-testid="custom-cols"]',
      '[data-testid="custom-mines"]',
      '[data-testid="custom-difficulty-submit"]',
      '[data-testid="restart-button"]',
    ],
    counts: {
      '[data-testid="minesweeper-board"] [data-cell]': 81,
    },
  },
  playing: {
    id: 'minesweeper-playing',
    containers: [
      '[data-testid="minesweeper-game"]',
      '.minesweeper-layout',
      '.minesweeper-main',
      '.minesweeper-stage',
      '.minesweeper-panel',
      '.minesweeper-difficulty',
    ],
    samples: [...MINESWEEPER_COMMON_SAMPLES, '.minesweeper-preset'],
    targets: [
      '[data-testid="difficulty-presets"] [data-difficulty]',
      '[data-testid="custom-rows"]',
      '[data-testid="custom-cols"]',
      '[data-testid="custom-mines"]',
      '[data-testid="custom-difficulty-submit"]',
      '[data-testid="restart-button"], [data-testid="mobile-restart-button"]',
    ],
    counts: {
      '[data-testid="minesweeper-board"] [data-cell]': 81,
    },
  },
  resume: {
    id: 'minesweeper-resume',
    containers: [
      '[data-testid="minesweeper-game"]',
      '.minesweeper-layout',
      '.minesweeper-main',
      '.minesweeper-stage',
      '.minesweeper-panel',
      '[data-testid="run-resume-prompt"]',
      '.minesweeper-resume-card',
    ],
    samples: [
      ...MINESWEEPER_COMMON_SAMPLES,
      '[data-testid="run-resume-prompt"] h2',
      '.minesweeper-resume-card .minesweeper-overlay-body',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: 'minesweeper-settlement',
    containers: [
      '[data-testid="minesweeper-game"]',
      '.minesweeper-layout',
      '.minesweeper-main',
      '.minesweeper-stage',
      '.minesweeper-panel',
      '[data-testid="overlay"]',
      '.minesweeper-overlay-card',
    ],
    samples: [
      ...MINESWEEPER_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '[data-testid="overlay-body"]',
    ],
    firstScreenTargets: ['[data-testid="overlay"] .button'],
  },
};

const ZHEN_SHA_STATES: Readonly<Record<string, StateSpec>> = {
  playing: {
    id: 'zhen-sha-playing',
    containers: [
      '[data-testid="zhen-sha-game"]',
      '.zhen-sha-layout',
      '.zhen-sha-main',
      '.zhen-sha-stage',
      '.zhen-sha-panel',
    ],
    samples: [...ZHEN_SHA_COMMON_SAMPLES, '.zhen-sha-hints li'],
    targets: ['[data-testid="restart-button"]'],
    canvases: [
      { selector: '[data-testid="zhen-sha-canvas"]', comparePixels: false },
    ],
  },
  resume: {
    id: 'zhen-sha-resume',
    containers: [
      '[data-testid="zhen-sha-game"]',
      '.zhen-sha-layout',
      '.zhen-sha-main',
      '.zhen-sha-stage',
      '.zhen-sha-panel',
      '[data-testid="run-resume-prompt"]',
      '.zhen-sha-resume-card',
    ],
    samples: [
      ...ZHEN_SHA_COMMON_SAMPLES,
      '[data-testid="run-resume-prompt"] h2',
      '.zhen-sha-resume-card .zhen-sha-overlay-body',
      '[data-testid="run-resume"]',
    ],
    firstScreenTargets: [
      '[data-testid="run-resume"]',
      '[data-testid="run-discard"]',
    ],
  },
  settlement: {
    id: 'zhen-sha-settlement',
    containers: [
      '[data-testid="zhen-sha-game"]',
      '.zhen-sha-layout',
      '.zhen-sha-main',
      '.zhen-sha-stage',
      '.zhen-sha-panel',
      '[data-testid="overlay"]',
      '.zhen-sha-overlay-card',
      '[data-testid="settlement"]',
    ],
    samples: [
      ...ZHEN_SHA_COMMON_SAMPLES,
      '[data-testid="overlay-title"]',
      '.zhen-sha-settlement-stats dt',
      '.zhen-sha-overlay-actions .button',
    ],
    firstScreenTargets: ['[data-testid="overlay"] .button'],
    canvases: [
      {
        selector: '[data-testid="settlement-canvas"]',
        comparePixels: true,
        compareCssBox: false,
      },
    ],
  },
};

const ONLINE_ENTRY_SPEC: StateSpec = {
  id: 'online-entry',
  containers: [
    '[data-testid="online-room"]',
    '.online-room__card',
    '[data-testid="landing"]',
    '.online-room__identity',
    '.online-room__forms',
    '[data-testid="create-form"]',
    '[data-testid="join-form"]',
  ],
  samples: [
    ...ONLINE_COMMON_SAMPLES,
    '.online-room__identity label',
    '.online-room__form label',
  ],
  targets: [
    '[data-testid="nickname"]',
    '[data-testid="difficulty"]',
    '[data-testid="create-room"]',
    '[data-testid="join-room-id"]',
    '[data-testid="join-room"]',
  ],
};

const ONLINE_ROOM_STATES: Readonly<Record<string, StateSpec>> = {
  entry: {
    ...ONLINE_ENTRY_SPEC,
    id: 'online-room-entry',
  },
  waiting: {
    id: 'online-waiting',
    containers: [
      '[data-testid="online-room"]',
      '.online-room__card',
      '[data-testid="waiting"]',
      '.online-room__players',
      '.online-room__actions',
    ],
    samples: [
      ...ONLINE_COMMON_SAMPLES,
      '.online-room__player-name',
      '.online-room__tag',
      '.online-room__countdown strong',
    ],
    targets: [
      '[data-testid="toggle-ready"]',
      '[data-testid="start-match"]',
      '[data-testid="leave-room"]',
    ],
    noNetwork: false,
  },
  playing: {
    id: 'online-playing',
    containers: [
      '[data-testid="online-room"]',
      '.online-room__card',
      '[data-testid="playing"]',
      '.online-room__hud',
      '[data-testid="online-board"]',
      '.online-room__actions',
    ],
    samples: [
      ...ONLINE_COMMON_SAMPLES,
      '.online-room__series-score',
      '.online-room__series-round',
      '.online-room__stat span',
      '.online-board__hint',
    ],
    targets: [
      '[data-testid="online-board-flag-mode"]',
      '[data-testid="playing-lobby"]',
    ],
    counts: {
      '[data-testid="online-board"] .online-board__cell': 81,
    },
    noNetwork: false,
  },
  series: {
    id: 'online-series',
    containers: [
      '[data-testid="online-room"]',
      '[data-testid="series"]',
      '.online-room__series-head',
      '[data-testid="finished"]',
    ],
    samples: [
      '.online-room__series-kicker',
      '.online-room__series-score',
      '.online-room__series-round',
    ],
    noNetwork: false,
  },
  settlement: {
    id: 'online-settlement',
    containers: [
      '[data-testid="online-room"]',
      '.online-room__card',
      '[data-testid="finished"]',
      '[data-testid="result-stats"]',
      '.online-room__actions',
    ],
    samples: [
      ...ONLINE_COMMON_SAMPLES,
      '[data-testid="result-detail"]',
      '[data-testid="result-reason"]',
      '[data-testid="result-stats"] dt',
      '[data-testid="result-stats"] dd',
      '.online-room__series-score',
    ],
    targets: [
      '[data-testid="rematch"]',
      '[data-testid="finished-lobby"]',
    ],
    noNetwork: false,
  },
};

/** Resolve one visible overlay button's primary or report-save action. */
async function runSnakeFlow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await snake.openSnake(page, { food: '0,0' });
  await ctx.record('ready');

  await snake.startGame(page);
  await ctx.record('playing');
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(async () => (await snake.readState(page)).direction)
    .toBe('up');
  await page.keyboard.press('KeyP');
  await expect.poll(() => snake.readStatus(page)).toBe('paused');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('paused');

  await page.reload();
  await expect(page.getByTestId('snake-board')).toBeVisible();
  await expect(page.getByTestId('run-resume')).toBeVisible();
  await expect.poll(() => snake.readStatus(page)).toBe('ready');
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect.poll(() => snake.readStatus(page)).toBe('paused');
  await page.keyboard.press('KeyP');
  await expect.poll(() => snake.readStatus(page)).toBe('running');
  await expect
    .poll(() => snake.readStatus(page), { timeout: 10_000 })
    .toBe('gameover');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('settlement');
}

async function hardDropTetrisUntilGameOver(page: Page): Promise<string> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId?: string;
          getState: () => { status: string };
        };
      }
    ).__playground;
    if (api?.gameId !== 'tetris') {
      throw new Error('Playwright tetris debug API is not available');
    }
    const button = document.querySelector<HTMLButtonElement>(
      '[data-testid="touch-controls"] [data-action="hardDrop"]',
    );
    if (!button) {
      throw new Error('Tetris touch hard-drop button is missing');
    }
    for (let index = 0; index < 100; index += 1) {
      if (api.getState().status !== 'running') {
        return api.getState().status;
      }
      button.click();
    }
    return api.getState().status;
  });
}

async function runTetrisFlow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await tetris.openTetris(page, {
    piece: 'O',
    board: tetris.boardWithBottomGap(),
  });
  await ctx.record('ready');

  await tetris.startGame(page);
  await ctx.record('playing');
  await page.keyboard.press('KeyP');
  await expect.poll(() => tetris.readStatus(page)).toBe('paused');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('paused');

  await page.reload();
  await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('run-resume')).toBeVisible();
  await expect.poll(() => tetris.readStatus(page)).toBe('ready');
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect.poll(() => tetris.readStatus(page)).toBe('paused');
  await page.keyboard.press('KeyP');
  await expect.poll(() => tetris.readStatus(page)).toBe('running');
  const finalStatus = await hardDropTetrisUntilGameOver(page);
  expect(finalStatus).toBe('gameover');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('settlement');
}

async function run2048Flow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await game2048.open2048(page, {
    board: game2048.NEAR_STUCK_BOARD,
    seed: 1,
  });
  await ctx.record('ready');

  await game2048.startGame(page);
  await ctx.record('playing');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('score')).toHaveText('4');
  await expect
    .poll(() =>
      page.evaluate((key) => localStorage.getItem(key), game2048.RUN_SAVE_KEY),
    )
    .not.toBeNull();

  await page.reload();
  await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('run-resume')).toBeVisible();
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('status')).toHaveText('已结束');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('settlement');
}

async function runBreakoutFlow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await breakout.openBreakout(page, { seed: 7 });
  await expect.poll(() => breakout.readStatus(page)).toBe('ready');
  await ctx.record('ready');

  // The ready opening consumes no run save; navigate away cleanly to the
  // debug ball fixture that reaches a scored, savable round deterministically.
  await page.goto('/?game-text-scale=breakout-debug-ball');
  await breakout.openBreakout(page, {
    bricks: BREAKOUT_SETTLE_BRICKS,
    ball: BREAKOUT_SLOW_BALL,
    seed: 7,
  });
  await expect
    .poll(async () => (await breakout.readState(page)).score, {
      timeout: 10_000,
    })
    .toBe(10);
  await expect(page.getByTestId('bricks-left')).toHaveText('1');
  await ctx.record('playing');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
  });
  await expect
    .poll(() =>
      page.evaluate((key) => localStorage.getItem(key), breakout.RUN_SAVE_KEY),
    )
    .not.toBeNull();

  await page.evaluate(() => {
    history.replaceState(null, '', '#/games/breakout?debug=1&seed=99');
  });
  await page.reload();
  await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('run-resume')).toBeVisible();
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect
    .poll(() => breakout.readStatus(page), { timeout: 10_000 })
    .toBe('levelclear');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('settlement');
}

async function runMinesweeperFlow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await minesweeper.openMinesweeper(page, { mines: minesweeper.LOSS_MINES });
  await ctx.record('ready');

  await minesweeper
    .cellLocator(page, minesweeper.LOSS_SAFE_CLICK.row, minesweeper.LOSS_SAFE_CLICK.col)
    .click();
  await expect(page.getByTestId('status')).toHaveText('进行中');
  await expect.poll(() => minesweeper.readStatus(page)).toBe('playing');
  await expect
    .poll(() =>
      page.evaluate((key) => localStorage.getItem(key), MINESWEEPER_RUN_KEY),
    )
    .not.toBeNull();
  await ctx.record('playing');

  await page.reload();
  await expect(page.getByTestId('minesweeper-board')).toBeVisible();
  await expect(page.getByTestId('run-resume-prompt')).toBeVisible();
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
  await expect.poll(() => minesweeper.readStatus(page)).toBe('playing');
  await minesweeper
    .cellLocator(
      page,
      minesweeper.LOSS_MINE_CLICK.row,
      minesweeper.LOSS_MINE_CLICK.col,
    )
    .click();
  await expect(page.getByTestId('status')).toHaveText('踩雷结束');
  await expect(page.getByTestId('overlay')).toBeVisible();
  await ctx.record('settlement');
}

async function stepZhenSha(page: Page, ticks: number): Promise<void> {
  await page.evaluate((stepTicks) => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId?: string;
          step?: (count: number) => unknown;
        };
      }
    ).__playground;
    if (api?.gameId !== 'zhen-sha' || typeof api.step !== 'function') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(stepTicks);
  }, ticks);
}

async function runZhenShaFlow(ctx: FlowContext): Promise<void> {
  const { page } = ctx;
  await zhenSha.openDebugGame(page);
  await ctx.record('playing');
  await stepZhenSha(page, 100);
  await expect
    .poll(() =>
      page.evaluate((key) => localStorage.getItem(key), ZHEN_SHA_RUN_KEY),
    )
    .not.toBeNull();

  await page.reload();
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect(page.getByTestId('run-resume-prompt')).toBeVisible();
  await ctx.record('resume');

  await page.getByTestId('run-resume').click();
  await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
  await stepZhenSha(page, 600);
  await expect
    .poll(async () => (await zhenSha.readState(page)).status)
    .toBe('lost');
  await expect(page.getByTestId('overlay')).toBeVisible();
  if (ctx.viewport.width === 320 && ctx.viewport.height === 640) {
    await zhenSha.expectSettlementNotOccluded(page);
  }
  await ctx.record('settlement');
}

/** Resolve the deterministic opening/mine pair for the fixed test seed. */
function planOnlineRound(): {
  readonly opening: { readonly row: number; readonly col: number };
  readonly mine: { readonly row: number; readonly col: number };
} {
  const config = getDifficulty('beginner');
  const seed = ONLINE_ROOM_MANAGER_OPTIONS.createSeed();
  for (let row = 0; row < config.rows; row += 1) {
    for (let col = 0; col < config.cols; col += 1) {
      const engine = createMatchEngine(config, seed);
      const result = engine.reveal(row, col);
      if (result.status !== 'playing') {
        continue;
      }
      const mine = engine.state.board
        .flat()
        .find((cell) => cell.mine && !cell.revealed);
      if (mine !== undefined) {
        return { opening: { row, col }, mine: { row: mine.row, col: mine.col } };
      }
    }
  }
  throw new Error(
    `seed ${String(seed)} has no opening that leaves a hidden mine`,
  );
}

/**
 * Click a transient lobby control without waiting for layout stability.
 *
 * The test room's join deadline is ten seconds. On mobile-webkit, the live
 * countdown refresh keeps resetting Playwright's stability poll, and waiting
 * out that poll can dissolve the room before both ready clicks and the start
 * click land. The large/xlarge record for each lobby state already scrolls
 * every one of these controls into view, checks its full box and hit-tests its
 * center, so the real click can safely dispatch as soon as the enabled control
 * is attached. A normal pointer click is still sent, not a synthetic event.
 */
async function clickLobbyControl(page: Page, testId: string): Promise<void> {
  const control = page.getByTestId(testId);
  await expect(control).toBeEnabled();
  await control.click({ force: true });
}

/** Join the already-open guest page to the room created by the host. */
async function joinOnlineRoom(page: Page, roomId: string): Promise<void> {
  await page.getByTestId('join-room-id').fill(roomId);
  await clickLobbyControl(page, 'join-room');
  await page.getByTestId('waiting').waitFor({ state: 'visible' });
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="room-id"]')?.textContent?.trim() ===
      expected,
    roomId,
  );
}

/** Toggle one seat's ready flag on the waiting screen. */
async function setOnlineReady(page: Page, ready = true): Promise<void> {
  const toggle = page.getByTestId('toggle-ready');
  await toggle.waitFor({ state: 'visible' });
  const pressed = (await toggle.getAttribute('aria-pressed')) === 'true';
  if (pressed === ready) {
    return;
  }
  await clickLobbyControl(page, 'toggle-ready');
  await page
    .locator(`[data-testid="toggle-ready"][aria-pressed="${String(ready)}"]`)
    .waitFor();
}

/** Start the round from the host's waiting screen. */
async function startOnlineMatch(page: Page): Promise<void> {
  await clickLobbyControl(page, 'start-match');
  await waitForRoomPhase(page, 'playing');
  await page.getByTestId('online-cell-0-0').waitFor({ state: 'visible' });
}

async function runOnlineCell(
  browser: Browser,
  ctx: FlowContext,
): Promise<void> {
  const { page } = ctx;
  await openOnlineRoom(page);
  expect(page.url()).toContain(ONLINE_ROUTE);
  await expect(page.getByTestId('landing')).toBeVisible();
  await ctx.record('entry');

  // Prepare the guest's browser page and landing form before creating the
  // room, so the ten-second join window covers only the join, waiting record,
  // ready toggles and start click.
  const guestContext = await browser.newContext({
    ...cleanContextOptions(),
    serviceWorkers: 'block',
    viewport: { width: ctx.viewport.width, height: ctx.viewport.height },
  });
  const guestConsoleErrors: string[] = [];
  const guestPageErrors: string[] = [];
  try {
    await guestContext.addInitScript(
      ({ key, tier }) => {
        try {
          localStorage.setItem(key, tier);
        } catch {
          // The init script also runs on opaque documents without storage.
        }
      },
      { key: TEXT_SCALE_KEY, tier: ctx.tier },
    );
    const guestPage = await guestContext.newPage();
    guestPage.on('console', (message) => {
      if (message.type() === 'error') {
        guestConsoleErrors.push(message.text());
      }
    });
    guestPage.on('pageerror', (error) => {
      guestPageErrors.push(error.message);
    });
    await openOnlineRoom(guestPage);
    await guestPage.getByTestId('nickname').fill('Grace');

    const roomId = await createOnlineRoom(page, { nickname: 'Ada' });
    await waitForRoomPhase(page, 'waiting');
    await expect(page.getByTestId('room-id')).toHaveText(roomId);

    await joinOnlineRoom(guestPage, roomId);
    await waitForRoomPhase(guestPage, 'waiting');
    await expect(
      page.locator('[data-testid="players"] > [data-testid="player"]'),
    ).toHaveCount(2);
    await ctx.record('waiting');

    await setOnlineReady(page);
    await setOnlineReady(guestPage);
    await startOnlineMatch(page);
    await waitForRoomPhase(guestPage, 'playing');
    await waitForRoomPhase(page, 'playing');
    await expect(page.locator('[data-testid="online-board"] .online-board__cell')).toHaveCount(81);
    await ctx.record('playing');

    const plan = planOnlineRound();
    await waitForMyTurn(page);
    await revealCell(page, plan.opening.row, plan.opening.col);
    await waitForMyTurn(guestPage);
    await revealCell(guestPage, plan.mine.row, plan.mine.col);
    await Promise.all([waitForMatchEnd(page), waitForMatchEnd(guestPage)]);
    await waitForSeriesScore(page, '1 : 0');
    await waitForSeriesRound(page, '第 1 局');
    await ctx.record('series');
    await ctx.record('settlement');
  } finally {
    await guestContext.close();
  }
  expect(guestConsoleErrors, `${ctx.label}: guest console errors`).toEqual([]);
  expect(guestPageErrors, `${ctx.label}: guest page errors`).toEqual([]);
}

// ---------------------------------------------------------------------------
// Matrix runner
// ---------------------------------------------------------------------------

async function runMatrixScene(
  page: Page,
  sceneId: string,
  states: Readonly<Record<string, StateSpec>>,
  runCell: (ctx: FlowContext) => Promise<void>,
  options: { readonly resetNetworkProbeBeforeCell?: boolean } = {},
): Promise<void> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  await installNetworkProbe(page);
  await page.goto('/');
  await verifyNetworkProbe(page);

  const stateIds = Object.keys(states).sort();
  const baselines = new Map<string, StateMetrics>();
  const previousFonts = new Map<string, Record<string, number>>();
  let combo = 0;

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBe(viewport.width);
    const viewportKey = `${viewport.width}x${viewport.height}`;

    for (const tier of MATRIX_TIERS) {
      await seedTextScale(page, tier);
      await page.goto(`/?game-text-scale=${combo}`);
      combo += 1;
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(viewport.width);
      if (options.resetNetworkProbeBeforeCell === true) {
        await resetNetworkProbe(page);
      }

      const labelBase = `${sceneId} ${viewportKey} ${tier}`;
      const seen = new Set<string>();
      const ctx: FlowContext = {
        page,
        tier,
        viewport,
        label: labelBase,
        async record(stateId: string): Promise<void> {
          const spec = states[stateId];
          if (spec === undefined) {
            throw new Error(`${labelBase}: unknown state ${stateId}`);
          }
          if (seen.has(stateId)) {
            throw new Error(`${labelBase}: state ${stateId} recorded twice`);
          }
          seen.add(stateId);
          const label = `${labelBase} ${stateId}`;
          await settleStyles(page);
          await expectRootMirror(page, tier, label);
          await expectNoHorizontalScroll(page, label);
          await page.evaluate(() => window.scrollTo(0, 0));

          const fonts = await measureFontSizes(page, spec.samples);
          const fontKey = `${viewportKey}:${stateId}`;
          if (tier === 'normal') {
            previousFonts.set(fontKey, fonts);
          } else {
            const previous = previousFonts.get(fontKey);
            if (previous === undefined) {
              throw new Error(`${label}: missing previous-tier font baseline`);
            }
            for (const selector of spec.samples) {
              const before = previous[selector];
              const after = fonts[selector];
              expect(
                before,
                `${label}: ${selector} must have a previous-tier baseline`,
              ).toBeDefined();
              expect(
                after,
                `${label}: ${selector} must report a computed font-size`,
              ).toBeDefined();
              if (before === undefined || after === undefined) {
                continue;
              }
              expect(
                after,
                `${label}: ${selector} computed font-size must grow from ${before}px`,
              ).toBeGreaterThan(before + MIN_FONT_GROWTH_PX);
            }
            previousFonts.set(fontKey, fonts);
          }

          const metrics = await collectMetrics(page, spec);
          const baselineKey = `${viewportKey}:${stateId}`;
          if (tier === 'normal') {
            baselines.set(baselineKey, metrics);
          } else {
            const baseline = baselines.get(baselineKey);
            if (baseline === undefined) {
              throw new Error(`${label}: missing normal-tier metric baseline`);
            }
            expectCanvasMatchesBaseline(spec, baseline, metrics, label);
          }

          if (spec.noNetwork !== false) {
            await expectNoNetworkCalls(page, label);
          }

          if (tier !== 'normal') {
            const targetSelectors = [
              ...(spec.targets ?? []),
              ...(spec.firstScreenTargets ?? []),
            ];
            if (viewport.width === 320) {
              await expectFirstScreenTargets(
                page,
                spec.firstScreenTargets ?? [],
                label,
              );
            }
            await expectContainersInside(page, spec.containers, label);
            await expectSamplesNotClipped(page, spec.samples, label);
            await expectNoTargetOverlap(page, targetSelectors, label);
            await expectTouchTargets(page, targetSelectors, label);
          }
        },
      };

      await runCell(ctx);
      expect(
        [...seen].sort(),
        `${labelBase}: every state must be recorded`,
      ).toEqual(stateIds);
    }
  }

  expect(consoleErrors, `${sceneId}: console errors`).toEqual([]);
  expect(pageErrors, `${sceneId}: page errors`).toEqual([]);
}

// ---------------------------------------------------------------------------
// Scene registry
// ---------------------------------------------------------------------------

interface GameScene {
  readonly id: string;
  readonly route: string;
  readonly states: Readonly<Record<string, StateSpec>>;
  readonly flow: (ctx: FlowContext) => Promise<void>;
}

const GAME_SCENES: readonly GameScene[] = [
  {
    id: 'snake',
    route: '#/games/snake',
    states: SNAKE_STATES,
    flow: runSnakeFlow,
  },
  {
    id: 'tetris',
    route: '#/games/tetris',
    states: TETRIS_STATES,
    flow: runTetrisFlow,
  },
  {
    id: '2048',
    route: '#/games/2048',
    states: GAME_2048_STATES,
    flow: run2048Flow,
  },
  {
    id: 'breakout',
    route: '#/games/breakout',
    states: BREAKOUT_STATES,
    flow: runBreakoutFlow,
  },
  {
    id: 'minesweeper',
    route: '#/games/minesweeper',
    states: MINESWEEPER_STATES,
    flow: runMinesweeperFlow,
  },
  {
    id: 'zhen-sha',
    route: '#/games/zhen-sha',
    states: ZHEN_SHA_STATES,
    flow: runZhenShaFlow,
  },
] as const;

const ONLINE_ROUTE = '#/online/minesweeper';

/** Wire the game large / xlarge matrix into the calling Playwright project. */
export function defineGameTextScaleCases(): void {
  test.describe('large / xlarge game text scale matrix', () => {
    for (const scene of GAME_SCENES) {
      test(`${scene.id} keeps large and xlarge text readable at 1440x1000 and 320x640`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        await runMatrixScene(page, scene.id, scene.states, scene.flow);
      });
    }

    test('online minesweeper keeps entry, waiting, play, series and settlement readable at 1440x1000 and 320x640', async ({
      browser,
      page,
    }) => {
      test.setTimeout(240_000);
      await runMatrixScene(
        page,
        'online-minesweeper',
        ONLINE_ROOM_STATES,
        (ctx) => runOnlineCell(browser, ctx),
        { resetNetworkProbeBeforeCell: true },
      );
    });
  });
}
