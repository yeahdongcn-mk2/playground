#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #633 t1: the read-only report
 * deep-link page (`#/report/<game>/<code>`).
 *
 * Before is the task baseline (`origin/main` before PR #653 is rebased): the
 * shared router does not know the report path, so the same deep link lands on
 * the generic Chinese "没有找到这个页面" route error. After is the rebased
 * branch build, which lazily loads the report page and paints the shared
 * 1080 x 1440 card. Both trees use the same link, viewport, dark theme and
 * reduced-motion context.
 *
 * Usage:
 *   node evidence/plan-633-report-page/capture-report-page.mjs \
 *     --before http://127.0.0.1:4191 \
 *     --after http://127.0.0.1:4190 \
 *     --game snake --code <base64url share code> \
 *     --out evidence/plan-633-report-page
 *
 * The script fails instead of writing a misleading capture when:
 * - Before does not show the Chinese not-found state, or already paints a
 *   report card;
 * - After does not show exactly one h1, the canvas is empty or has the wrong
 *   backing size, the text alternative misses the primary/secondary numbers or
 *   the time label, a CTA is missing or not keyboard-focusable, or the page
 *   scrolls horizontally;
 * - the reduced-motion context is not honoured;
 * - the PNG size does not match the viewport.
 *
 * Every PNG is first written to a temporary path and renamed to its committed
 * name only after all assertions pass, so a failed assertion never replaces
 * the existing evidence.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const VIEWPORTS = [
  { width: 1440, height: 1000, label: '1440x1000' },
  { width: 320, height: 640, label: '320x640' },
];

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1440;

const EXPECTED = {
  beforeTitle: '没有找到这个页面',
  gameTitle: '贪食蛇',
  result: '胜利',
  primary: '主数字 120',
  secondary: '附加数字 4、132',
  time: '时间 2026-12-03 21:25',
};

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
if (
  !args.before ||
  !args.after ||
  !args.out ||
  !args.game ||
  !args.code ||
  args.code === ''
) {
  throw new Error(
    'Usage: capture-report-page.mjs --before <url> --after <url> ' +
      '--game <id> --code <share code> --out <dir>',
  );
}

const outputDir = resolve(args.out);
await mkdir(outputDir, { recursive: true });

const reportUrl = (baseUrl) =>
  `${baseUrl.replace(/\/$/, '')}/#/report/${args.game}/${args.code}`;

async function withPage(browser, baseUrl, viewport, run) {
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
  try {
    await page.goto(reportUrl(baseUrl), { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    return await run({ context, page, pageErrors });
  } finally {
    await context.close().catch(() => {});
  }
}

async function readBeforeState(page) {
  await page
    .getByRole('heading', { name: EXPECTED.beforeTitle })
    .waitFor({ timeout: 20_000 });
  return page.evaluate(() => ({
    h1Count: document.querySelectorAll('h1').length,
    h1: document.querySelector('h1')?.textContent?.trim() ?? null,
    reportPageCount: document.querySelectorAll('.report-page').length,
    canvasCount: document.querySelectorAll('canvas').length,
    prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)')
      .matches,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

async function readAfterState(page) {
  await page
    .locator('.report-page__canvas')
    .waitFor({ state: 'visible', timeout: 20_000 });
  // Let the shared renderer finish painting the canvas and CSS settle.
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const canvas = document.querySelector('.report-page__canvas');
    const h1s = [...document.querySelectorAll('h1')];
    const result = document.querySelector('.report-page__result');
    const playAgain = document.querySelector(
      '[data-testid="report-play-again"]',
    );
    const home = document.querySelector('[data-testid="report-home"]');

    let pixelStats = null;
    if (canvas instanceof HTMLCanvasElement) {
      const context = canvas.getContext('2d');
      const data = context?.getImageData(0, 0, canvas.width, canvas.height).data;
      if (data !== undefined) {
        const step = 8 * 4;
        let differing = 0;
        const colors = new Set();
        const base = [data[0], data[1], data[2], data[3]];
        for (let index = 0; index < data.length; index += step) {
          const rgba = [data[index], data[index + 1], data[index + 2], data[index + 3]];
          if (rgba.some((value, channel) => value !== base[channel])) {
            differing += 1;
          }
          colors.add(rgba.join(','));
        }
        pixelStats = { differing, distinctColors: colors.size };
      }
    }

    const describe = (element) =>
      element instanceof HTMLElement
        ? {
            tag: element.tagName,
            href: element.getAttribute('href'),
            testId: element.getAttribute('data-testid'),
            text: element.textContent?.trim() ?? '',
          }
        : null;

    return {
      h1Count: h1s.length,
      h1: h1s[0]?.textContent?.trim() ?? null,
      resultText: result?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      canvas: canvas instanceof HTMLCanvasElement
        ? {
            width: canvas.width,
            height: canvas.height,
            ariaLabel: canvas.getAttribute('aria-label') ?? '',
          }
        : null,
      pixelStats,
      playAgain: describe(playAgain),
      home: describe(home),
      // preventScroll keeps the focus probe from changing the captured page
      // position; the screenshot must stay at the top of the report page.
      playAgainFocusable:
        playAgain instanceof HTMLElement &&
        (playAgain.focus({ preventScroll: true }),
        document.activeElement === playAgain),
      homeFocusable:
        home instanceof HTMLElement &&
        (home.focus({ preventScroll: true }), document.activeElement === home),
      prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)')
        .matches,
      runningAnimations: document
        .getAnimations()
        .filter((animation) => animation.playState === 'running').length,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

async function capture(browser, baseUrl, mode, viewport) {
  return withPage(browser, baseUrl, viewport, async ({ page, pageErrors }) => {
    const state =
      mode === 'before' ? await readBeforeState(page) : await readAfterState(page);
    const name = `${mode}-report-page-${viewport.label}.png`;
    const path = join(outputDir, name);
    const tempPath = `${path}.tmp`;
    try {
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
        state,
        bytes,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        png: {
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
        },
      };
    } catch (error) {
      await unlink(tempPath).catch(() => {});
      throw error;
    }
  });
}

function assertCommon(record, viewport) {
  const { state, name } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (
    record.png.width !== viewport.width ||
    record.png.height !== viewport.height
  ) {
    throw new Error(
      `${name}: PNG ${record.png.width}x${record.png.height} does not match ` +
        `viewport ${viewport.label}`,
    );
  }
}

function assertBefore(record) {
  const { state, name } = record;
  if (state.h1Count !== 1 || state.h1 !== EXPECTED.beforeTitle) {
    throw new Error(
      `${name}: expected the not-found h1「${EXPECTED.beforeTitle}」, ` +
        `got ${state.h1Count} h1(s) with ${String(state.h1)}`,
    );
  }
  if (state.reportPageCount !== 0 || state.canvasCount !== 0) {
    throw new Error(
      `${name}: Before must not contain the report page or a canvas ` +
        `(${state.reportPageCount} pages, ${state.canvasCount} canvas)`,
    );
  }
}

function assertAfter(record) {
  const { state, name } = record;
  if (state.scrollY !== 0) {
    throw new Error(
      `${name}: expected the report page capture at scrollY 0, got ${state.scrollY}`,
    );
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the report page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  if (state.h1Count !== 1 || state.h1 !== EXPECTED.gameTitle) {
    throw new Error(
      `${name}: expected exactly one h1「${EXPECTED.gameTitle}」, ` +
        `got ${state.h1Count} h1(s) with ${String(state.h1)}`,
    );
  }
  if (state.resultText === null || !state.resultText.includes(EXPECTED.result)) {
    throw new Error(`${name}: result copy is missing「${EXPECTED.result}」`);
  }
  if (state.canvas === null) {
    throw new Error(`${name}: the report canvas is missing`);
  }
  if (
    state.canvas.width !== CARD_WIDTH ||
    state.canvas.height !== CARD_HEIGHT
  ) {
    throw new Error(
      `${name}: canvas backing size ${state.canvas.width}x${state.canvas.height} ` +
        `does not match ${CARD_WIDTH}x${CARD_HEIGHT}`,
    );
  }
  for (const expected of [EXPECTED.primary, EXPECTED.secondary, EXPECTED.time]) {
    if (!state.canvas.ariaLabel.includes(expected)) {
      throw new Error(
        `${name}: canvas text alternative is missing「${expected}」: ` +
          state.canvas.ariaLabel,
      );
    }
  }
  if (
    state.pixelStats === null ||
    state.pixelStats.differing < 500 ||
    state.pixelStats.distinctColors < 8
  ) {
    throw new Error(
      `${name}: canvas pixels look empty: ${JSON.stringify(state.pixelStats)}`,
    );
  }
  if (state.runningAnimations !== 0) {
    throw new Error(
      `${name}: ${state.runningAnimations} animation(s) still running under reduced motion`,
    );
  }
  if (
    state.playAgain?.tag !== 'A' ||
    state.playAgain.href !== `#/games/${args.game}` ||
    !state.playAgainFocusable
  ) {
    throw new Error(
      `${name}: the 再玩一局 CTA is missing, has the wrong href or is not focusable: ` +
        JSON.stringify(state.playAgain),
    );
  }
  if (
    state.home?.tag !== 'A' ||
    state.home.href !== '#/' ||
    !state.homeFocusable
  ) {
    throw new Error(
      `${name}: the 返回大厅 CTA is missing, has the wrong href or is not focusable: ` +
        JSON.stringify(state.home),
    );
  }
}

const browser = await chromium.launch();
const records = [];
let published = false;
try {
  for (const viewport of VIEWPORTS) {
    for (const mode of ['before', 'after']) {
      const record = await capture(
        browser,
        mode === 'before' ? args.before : args.after,
        mode,
        viewport,
      );
      records.push(record);
      assertCommon(record, viewport);
      if (mode === 'before') {
        assertBefore(record);
      } else {
        assertAfter(record);
      }
      console.log(
        JSON.stringify({
          name: record.name,
          mode,
          viewport: viewport.label,
          sha256: record.sha256,
          png: record.png,
          canvas: record.state.canvas,
          pixelStats: record.state.pixelStats,
          scrollWidth: record.state.scrollWidth,
          clientWidth: record.state.clientWidth,
          runningAnimations: record.state.runningAnimations,
        }),
      );
    }
  }

  // Publish only after every assertion passed.
  for (const record of records) {
    await rename(record.tempPath, record.path);
  }
  published = true;
} finally {
  if (!published) {
    await Promise.all(records.map((record) => unlink(record.tempPath).catch(() => {})));
  }
  await browser.close().catch(() => {});
}
