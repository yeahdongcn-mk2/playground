#!/usr/bin/env node
/**
 * Capture the README product-page hero for #1050 t0.
 *
 * The committed PNG is a real screenshot of the current game hall, not a
 * mockup: the script builds this checkout's production `dist/`, serves it with
 * `vite preview`, and captures the first 1440×1000 screen in Chromium.
 *
 * The worktree it runs in is a linked worktree whose `.git` file points at a
 * gitdir outside the container mount, so `git rev-parse HEAD` is not reliable
 * inside the fixed capture container. Instead the script pins the product
 * commit the evidence describes (`CAPTURE_COMMIT`) and the aggregate sha256 of
 * the files Vite actually builds (`PRODUCT_TREE_SHA256`). The digest is checked
 * before any build, so a later checkout with different product sources fails
 * here instead of being captured under the old commit label.
 *
 * Capture contract: dark colour scheme, `reducedMotion: reduce`, 1440×1000 CSS
 * viewport, DPR 1, `fullPage: false`; `goto` with `networkidle`,
 * `document.fonts.ready`, the page's single `h1` visible, a fixed 400 ms paint
 * settle, then two consecutive byte-identical screenshots. `Date` is frozen at
 * the capture day so the hub's「今日一局」entry keeps selecting the same daily
 * game on a later re-run; timers are untouched. The PNG is written
 * through a same-directory temporary file only after the state and IHDR size
 * assertions pass, so a failed run never replaces committed evidence.
 *
 * Usage (fixed Playwright container):
 *
 *   npm run screenshots:container -- evidence/plan-1050/capture-hero.mjs
 *
 * `--capture-commit <sha>` is optional and only accepted when it equals the
 * pinned commit; it never changes which tree is built.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureStableFramesBytes,
  closeCaptureBrowser,
  createDesktopContext,
  engineLabel,
  launchCaptureBrowser,
} from '../../scripts/lib/capture-runtime.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1050/capture-hero.mjs';
const DEFAULT_PREVIEW_PORT = 4216;
const OUTPUT_DIR = 'docs/screenshots';
const OUTPUT_NAME = 'readme-hero-1440x1000.png';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

/** `main` at capture time: the product commit the PNG describes. */
const CAPTURE_COMMIT = '84a5b936b6a2fa5576d59a39907af5856fa982b2';

/** Aggregate sha256 of the product files Vite builds (136 files at 84a5b936). */
const PRODUCT_TREE_SHA256 =
  '469ba145d4f39ecdbae7085a142879519c6b0884f1043c8fa17fa042d3914800';

const VIEWPORT = { width: 1440, height: 1000, deviceScaleFactor: 1 };
const SETTLE_MS = 400;
const H1_TIMEOUT_MS = 20_000;
const STABLE_FRAMES = 2;
const STABLE_INTERVAL_MS = 250;
const STABLE_ATTEMPTS = 5;
/** Capture-day clock, so「今日一局」does not drift on a later re-run. */
const FIXED_CLOCK_MS = Date.parse('2026-12-11T04:00:00.000Z');

/**
 * The six playable games the first screen must expose. `zhen-sha` is the hero
 * feature card; the other five are the lobby-game entries.
 */
const PLAYABLE_GAME_IDS = Object.freeze([
  'zhen-sha',
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
]);

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

if (process.env[CAPTURE_CONTAINER_FLAG] !== '1') {
  throw new Error(
    `${SCRIPT_NAME} must run through the fixed capture container: ${CAPTURE_COMMAND}`,
  );
}

/** Accept only the pinned `--capture-commit`, so a flag cannot relabel a tree. */
function resolveCaptureCommit(args) {
  let commit = CAPTURE_COMMIT;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--capture-commit' || arg.startsWith('--capture-commit=')) {
      const value =
        arg === '--capture-commit' ? args[index + 1] : arg.slice('--capture-commit='.length);
      if (arg === '--capture-commit') {
        index += 1;
      }
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new Error('--capture-commit needs a 40-character lower-case hex commit.');
      }
      commit = value;
      continue;
    }
    throw new Error(`Unknown option "${arg}". Usage: node ${SCRIPT_NAME} [--capture-commit <sha>].`);
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`--capture-commit "${commit}" is not a 40-character lower-case hex commit.`);
  }
  if (commit !== CAPTURE_COMMIT) {
    throw new Error(
      `--capture-commit "${commit}" is not the pinned capture commit ${CAPTURE_COMMIT}.`,
    );
  }
  return commit;
}

const CAPTURE_COMMIT_VALUE = resolveCaptureCommit(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const ORIGIN = `http://127.0.0.1:${parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT)}`;
const PREVIEW_PORT = Number(new URL(ORIGIN).port);
const FINAL_PATH = join(REPO_ROOT, OUTPUT_DIR, OUTPUT_NAME);
const TEMP_PATH = `${FINAL_PATH}.tmp`;

/** Prove the checkout's product tree is the pinned commit's tree before building. */
function assertProductTree() {
  const actual = computeProductTreeDigest(REPO_ROOT, { commit: CAPTURE_COMMIT_VALUE });
  if (actual.sha256 === PRODUCT_TREE_SHA256) {
    return actual;
  }
  throw new Error(
    `Product tree ${REPO_ROOT} is ${actual.sha256} (${Object.keys(actual.files).length} files), ` +
      `but the pinned ${CAPTURE_COMMIT_VALUE.slice(0, 8)} tree is ${PRODUCT_TREE_SHA256}. ` +
      'Check out the recorded product commit before re-capturing; the screenshot must not be ' +
      'labelled with a commit whose sources it did not build.',
  );
}

/** Build the production bundle exactly like `npm run build` (`dist/` + PWA). */
function buildProduction() {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree.`);
  }
  console.log(`building production dist: ${REPO_ROOT}`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['run', 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
}

function startPreview() {
  return spawn(
    process.execPath,
    [
      VITE_ENTRY,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    { cwd: REPO_ROOT, stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

async function stopServer(child) {
  if (child === null || child.exitCode !== null) {
    return;
  }
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolvePromise();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

async function waitForPageReady(page) {
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: H1_TIMEOUT_MS });
  await page.waitForTimeout(SETTLE_MS);
}

/** Read the DOM facts the screenshot must show; the boxes are also reported. */
async function readState(page) {
  return page.evaluate((gameIds) => {
    const compactText = (element) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const describe = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        href: element.getAttribute('href'),
        text: compactText(element),
        className: typeof element.className === 'string' ? element.className : '',
        box: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          right: rect.right,
          bottom: rect.bottom,
        },
      };
    };
    const cards = {};
    for (const id of gameIds) {
      cards[id] = [...document.querySelectorAll(`[data-testid="game-card-${id}"]`)].map(
        describe,
      );
    }
    const grid = document.querySelector('#games');
    const gridRect = grid instanceof HTMLElement ? grid.getBoundingClientRect() : null;

    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1: compactText(document.querySelector('h1')),
      heroCount: document.querySelectorAll('.hero').length,
      hero: describe(document.querySelector('.hero')),
      heroCta: describe(document.querySelector('.hero [data-testid="enter-zhen-sha"]')),
      primaryCtaCount: document.querySelectorAll('.hero .button--primary').length,
      cards,
      grid: describe(grid),
      gridTop: gridRect === null ? null : gridRect.top,
      gridCards: [...document.querySelectorAll('#games .game-card')].map((card) => ({
        testId: card.getAttribute('data-testid'),
        href: card.getAttribute('href'),
        text: compactText(card),
      })),
      prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
    };
  }, [...PLAYABLE_GAME_IDS]);
}

function assertInside(label, box, viewport, { requireTop = true } = {}) {
  if (box === null || box.width === 0 || box.height === 0) {
    throw new Error(`${label}: expected a visible box, got ${JSON.stringify(box)}`);
  }
  if (requireTop && box.y < 0) {
    throw new Error(`${label}: starts above the first screen (y ${box.y})`);
  }
  if (box.bottom > viewport.height) {
    throw new Error(
      `${label}: is not fully inside the first screen ` +
        `(bottom ${box.bottom}, viewport height ${viewport.height})`,
    );
  }
  if (box.x < 0 || box.right > viewport.width + 0.5) {
    throw new Error(
      `${label}: overflows horizontally (x ${box.x}, right ${box.right}, ` +
        `viewport width ${viewport.width})`,
    );
  }
}

function assertState(state, viewport) {
  if (!state.prefersReducedMotion) {
    throw new Error('The reduced-motion context was not applied.');
  }
  if (state.scrollY !== 0) {
    throw new Error(`Expected scrollY 0, got ${state.scrollY}.`);
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `The page scrolls horizontally: scrollWidth ${state.scrollWidth} != ` +
        `clientWidth ${state.clientWidth}.`,
    );
  }
  if (state.h1Count !== 1) {
    throw new Error(`Expected exactly one h1, got ${state.h1Count}.`);
  }
  if (state.h1 === null || !state.h1.includes('一块画布')) {
    throw new Error(`Unexpected hub h1 ${JSON.stringify(state.h1)}.`);
  }
  if (state.heroCount !== 1) {
    throw new Error(`Expected exactly one .hero, got ${state.heroCount}.`);
  }
  assertInside('the hero', state.hero?.box ?? null, viewport);

  const feature = state.cards['zhen-sha'] ?? [];
  if (feature.length !== 1) {
    throw new Error(`Expected one 镇煞 feature card, got ${feature.length}.`);
  }
  const featureCard = feature[0];
  if (featureCard?.href !== '#/games/zhen-sha' || !featureCard.className.includes('game-card--feature')) {
    throw new Error(`Unexpected 镇煞 feature card ${JSON.stringify(featureCard)}.`);
  }
  if (state.primaryCtaCount !== 1) {
    throw new Error(`Expected one .hero .button--primary, got ${state.primaryCtaCount}.`);
  }
  const cta = state.heroCta;
  if (cta === null || cta.href !== '#/games/zhen-sha' || !cta.text?.includes('开始《镇煞》')) {
    throw new Error(`Unexpected hero CTA ${JSON.stringify(cta)}.`);
  }
  assertInside('the hero CTA', cta.box, viewport);

  for (const id of PLAYABLE_GAME_IDS) {
    const cards = state.cards[id] ?? [];
    if (cards.length !== 1) {
      throw new Error(`Expected one game entry for ${id}, got ${cards.length}.`);
    }
    if (cards[0]?.href !== `#/games/${id}`) {
      throw new Error(`Unexpected ${id} entry href ${JSON.stringify(cards[0]?.href)}.`);
    }
  }
  if (state.grid === null) {
    throw new Error('The #games section is missing.');
  }
  // The lobby grid must begin inside the first screen even though its cards
  // continue below the fold; the screenshot is a viewport capture.
  if (state.gridTop === null || state.gridTop >= viewport.height) {
    throw new Error(`The #games section starts below the first screen (top ${state.gridTop}).`);
  }
}

async function capture(page) {
  const name = 'readme-hero-1440x1000';
  // Two consecutive byte-identical frames, then validate before publishing.
  return captureStableFramesBytes(page, {
    name,
    fullPage: false,
    animations: 'disabled',
    stableFrames: STABLE_FRAMES,
    stableIntervalMs: STABLE_INTERVAL_MS,
    stableAttempts: STABLE_ATTEMPTS,
  });
}

mkdirSync(join(REPO_ROOT, OUTPUT_DIR), { recursive: true });

const productTree = assertProductTree();
buildProduction();

let server = null;
let browser = null;
let context = null;
let published = false;
try {
  await assertPortAvailable(PREVIEW_PORT, '127.0.0.1', { serverName: 'preview' });
  server = startPreview();
  await waitForPreviewServer(server, {
    origin: ORIGIN,
    port: PREVIEW_PORT,
    timeoutMs: 60_000,
  });

  browser = await launchCaptureBrowser('chromium');
  context = await createDesktopContext(browser, {
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: VIEWPORT.deviceScaleFactor,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  // Freeze only wall-clock `Date` (not timers) before the first navigation:
  // the hub's「今日一局」entry derives its daily game from the current date.
  await page.addInitScript(
    ({ fixedNow }) => {
      const RealDate = Date;
      class FrozenDate extends RealDate {
        constructor(...args) {
          if (args.length === 0) {
            super(fixedNow);
          } else {
            super(...args);
          }
        }

        static now() {
          return fixedNow;
        }
      }
      window.Date = FrozenDate;
    },
    { fixedNow: FIXED_CLOCK_MS },
  );
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await waitForPageReady(page);
  const state = await readState(page);
  if (pageErrors.length > 0) {
    throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
  }
  assertState(state, VIEWPORT);

  const bytes = await capture(page);
  if (bytes.readUInt32BE(16) !== VIEWPORT.width || bytes.readUInt32BE(20) !== VIEWPORT.height) {
    throw new Error(
      `PNG IHDR ${bytes.readUInt32BE(16)}×${bytes.readUInt32BE(20)} does not match ` +
        `the ${VIEWPORT.width}×${VIEWPORT.height} viewport.`,
    );
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, { source: SCRIPT_NAME });

  writeFileSync(TEMP_PATH, bytes);
  renameSync(TEMP_PATH, FINAL_PATH);
  published = true;

  console.log(
    JSON.stringify(
      {
        file: `${OUTPUT_DIR}/${OUTPUT_NAME}`,
        issue: 1050,
        captureCommit: CAPTURE_COMMIT_VALUE,
        productTreeSha256: productTree.sha256,
        productTreeFiles: Object.keys(productTree.files).length,
        command: CAPTURE_COMMAND,
        image: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
        engine: engineLabel('chromium'),
        browserVersion: browser.version(),
        viewport: VIEWPORT,
        theme: { colorScheme: 'dark', reducedMotion: 'reduce', locale: 'zh-CN' },
        fullPage: false,
        png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
        sha256,
        state,
      },
      null,
      2,
    ),
  );
} finally {
  if (!published) {
    try {
      unlinkSync(TEMP_PATH);
    } catch {
      // The temporary screenshot was never written.
    }
  }
  await context?.close().catch(() => {});
  await closeCaptureBrowser(browser);
  await stopServer(server);
}
