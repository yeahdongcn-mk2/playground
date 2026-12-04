#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #634 t1: the Tetris game-over
 * overlay gains the shared「保存战报」action.
 *
 * The scenario is identical in both trees: the debug seam loads a full board
 * (`?debug=1&board=...`), the engine tops out on the first spawn, and the
 * finished overlay is captured without scrolling. Before is the task baseline
 * (`origin/main` before the change) and After is the branch build; both are
 * served by a plain static preview of their own `dist/`.
 *
 * Usage:
 *   node evidence/plan-634-tetris/capture-tetris.mjs \
 *     --before http://127.0.0.1:4191 \
 *     --after http://127.0.0.1:4190 \
 *     --out evidence/plan-634-tetris
 *
 * The script fails instead of writing a misleading capture when:
 * - Before already has a save button, or After has anything other than exactly
 *   one save button next to「再来一局」;
 * - either overlay-title state differs from「堆到顶了」;
 * - the After button boxes are under 44px or leave the first screen;
 * - the page scrolls horizontally at either viewport.
 *
 * Every PNG is first written to a temporary path and renamed to its committed
 * name only after all assertions pass, so a failed assertion on a bad build
 * never replaces the existing evidence.
 *
 * The printed JSON is the operator record used by README.md (PNG dims, sha256,
 * button boxes and scroll widths); the PNGs are the committed evidence.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const WIDTH = 10;
const HEIGHT = 20;
const GAME_OVER_TITLE = '堆到顶了';
const FULL_BOARD = Array.from({ length: HEIGHT }, () => 'I'.repeat(WIDTH)).join('/');
const VIEWPORTS = [
  { width: 1440, height: 1000, label: '1440x1000' },
  { width: 320, height: 640, label: '320x640' },
];
const MIN_TOUCH_TARGET = 44;

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      throw new Error(`Expected --name value pairs, got: ${argv.join(' ')}`);
    }
    parsed[key.slice(2)] = value;
  }
  return parsed;
}

const args = parseArgs(process.argv.slice(2));
if (!args.before || !args.after || !args.out) {
  throw new Error(
    'Usage: capture-tetris.mjs --before <url> --after <url> --out <dir>',
  );
}

const outputDir = resolve(args.out);
await mkdir(outputDir, { recursive: true });

const gameOverUrl = (baseUrl) =>
  `${baseUrl.replace(/\/$/, '')}/#/games/tetris?debug=1&board=${FULL_BOARD}`;

async function openGameOver(browser, baseUrl, viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.goto(gameOverUrl(baseUrl), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: GAME_OVER_TITLE })
    .waitFor({ timeout: 20_000 });
  // Let the Phaser canvas paint the topped-out board behind the overlay.
  await page.waitForTimeout(400);
  return { context, page, pageErrors };
}

async function readMetrics(page) {
  return page.evaluate(() => {
    const stage = document.querySelector('[data-testid="tetris-stage"]');
    const overlay = document.querySelector('[data-testid="overlay"]');
    const buttons = [
      ...(overlay?.querySelectorAll('button') ?? []),
    ].map((button) => {
      const rect = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        text: button.textContent?.trim() ?? '',
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        firstScreen: rect.top >= 0 && rect.bottom <= window.innerHeight,
        minHeight: style.minHeight,
      };
    });
    const saveButtons = document.querySelectorAll(
      '[data-testid="report-save-button"]',
    );
    return {
      overlayVisible:
        overlay instanceof HTMLElement &&
        !overlay.hidden &&
        overlay.getBoundingClientRect().height > 0,
      status:
        document
          .querySelector('[data-testid="tetris-game"]')
          ?.getAttribute('data-status') ?? null,
      stageBox: stage?.getBoundingClientRect().toJSON() ?? null,
      buttons,
      saveButtonCount: saveButtons.length,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
}

async function capture(browser, baseUrl, mode, viewport) {
  const { context, page, pageErrors } = await openGameOver(
    browser,
    baseUrl,
    viewport,
  );
  let tempPath = null;
  try {
    const metrics = await readMetrics(page);
    const name = `${mode}-tetris-gameover-${viewport.label}.png`;
    const path = join(outputDir, name);
    // Stage the capture under a temporary name; the caller renames it to
    // `path` only after every assertion passed.
    tempPath = `${path}.tmp`;
    await page.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    const bytes = await readFile(tempPath);
    return {
      name,
      path,
      tempPath,
      baseUrl,
      pageErrors,
      metrics,
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      png: {
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      },
    };
  } catch (error) {
    if (tempPath !== null) {
      await unlink(tempPath).catch(() => {});
    }
    throw error;
  } finally {
    // A close failure must not mask the result or skip the caller's staged-file
    // cleanup; the caller publishes or removes every `.tmp` itself.
    await context.close().catch(() => {});
  }
}

function assertCommon(state, viewport) {
  const { metrics, name } = state;
  if (state.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${state.pageErrors.join(' | ')}`);
  }
  if (metrics.status !== 'gameover') {
    throw new Error(`${name}: expected gameover, got ${metrics.status}`);
  }
  if (!metrics.overlayVisible) {
    throw new Error(`${name}: the finished overlay is not visible`);
  }
  if (metrics.scrollWidth !== metrics.clientWidth) {
    throw new Error(
      `${name}: horizontal scroll at ${viewport.label}: ` +
        `scrollWidth ${metrics.scrollWidth} != clientWidth ${metrics.clientWidth}`,
    );
  }
  if (
    state.png.width !== viewport.width ||
    state.png.height !== viewport.height
  ) {
    throw new Error(
      `${name}: PNG ${state.png.width}x${state.png.height} does not match viewport ${viewport.label}`,
    );
  }
}

function assertBefore(state) {
  if (state.metrics.saveButtonCount !== 0) {
    throw new Error(
      `${state.name}: Before must not contain the save button, found ${state.metrics.saveButtonCount}`,
    );
  }
  for (const button of state.metrics.buttons) {
    if (button.text === '保存战报') {
      throw new Error(`${state.name}: Before must not render 保存战报`);
    }
  }
}

function assertAfter(state, viewport) {
  const { metrics, name } = state;
  if (metrics.saveButtonCount !== 1) {
    throw new Error(
      `${name}: expected exactly one save button, found ${metrics.saveButtonCount}`,
    );
  }
  const save = metrics.buttons.find((button) => button.text === '保存战报');
  const replay = metrics.buttons.find((button) => button.text === '再来一局');
  if (save === undefined || replay === undefined) {
    throw new Error(`${name}: expected 再来一局 and 保存战报 in the action group`);
  }
  if (viewport.width === 320 && (save.height < 44 || save.width < 44)) {
    throw new Error(
      `${name}: save target ${save.width}x${save.height} is under 44px`,
    );
  }
  for (const button of [replay, save]) {
    if (button.height < MIN_TOUCH_TARGET) {
      throw new Error(
        `${name}: ${button.text} target height ${button.height} < ${MIN_TOUCH_TARGET}px`,
      );
    }
    if (!button.firstScreen) {
      throw new Error(
        `${name}: ${button.text} is not fully inside the first screen ` +
          `(top ${button.top}, bottom ${button.bottom}, viewport height ${viewport.height})`,
      );
    }
  }
  const stage = metrics.stageBox;
  if (stage === null) {
    throw new Error(`${name}: missing tetris stage box`);
  }
  for (const button of [replay, save]) {
    if (button.top < stage.top || button.bottom > stage.bottom) {
      throw new Error(`${name}: ${button.text} is clipped by the stage overlay`);
    }
  }
}

const browser = await chromium.launch();
const results = {};
const pending = new Set();
const publish = [];
try {
  for (const viewport of VIEWPORTS) {
    const before = await capture(browser, args.before, 'before', viewport);
    pending.add(before.tempPath);
    assertCommon(before, viewport);
    assertBefore(before);

    const after = await capture(browser, args.after, 'after', viewport);
    pending.add(after.tempPath);
    assertCommon(after, viewport);
    assertAfter(after, viewport);

    publish.push(
      [before.tempPath, before.path],
      [after.tempPath, after.path],
    );

    results[viewport.label] = {
      viewport,
      before: {
        name: before.name,
        sha256: before.sha256,
        png: before.png,
        saveButtonCount: before.metrics.saveButtonCount,
        buttons: before.metrics.buttons,
        scrollWidth: before.metrics.scrollWidth,
        clientWidth: before.metrics.clientWidth,
      },
      after: {
        name: after.name,
        sha256: after.sha256,
        png: after.png,
        saveButtonCount: after.metrics.saveButtonCount,
        buttons: after.metrics.buttons,
        scrollWidth: after.metrics.scrollWidth,
        clientWidth: after.metrics.clientWidth,
      },
    };
  }

  // Publish only after every viewport's assertions passed, so the bad-build
  // failure being guarded never replaces the committed evidence. Renames stay
  // sequential per file: a late filesystem error could still leave a mixed
  // old/new set, but it cannot happen before the assertions.
  for (const [from, to] of publish) {
    await rename(from, to);
    pending.delete(from);
  }
} finally {
  // Remove staged `.tmp` files before closing the browser: a close failure
  // must not leave temporary evidence beside the committed PNGs.
  for (const tempPath of pending) {
    await unlink(tempPath).catch(() => {});
  }
  await browser.close();
}

process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
