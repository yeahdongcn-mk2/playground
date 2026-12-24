#!/usr/bin/env node
/**
 * Before / After evidence for the ghost-link action's failure state.
 *
 * A legal recording no longer reaches the failure state now that the ceiling
 * covers every accepted run, so both trees serve
 * `evidence/plan-1093-fix-0/harness.html`: the real app styles plus
 * `.zhen-sha-overlay-actions`, with the production `createGhostLinkAction`
 * given an invalid recording. Before is main-reachable baseline `44ea81c0`
 * plus the in-repo patch `before-failure-product.patch`, which reconstructs the
 * historical PR product tree `e0c36883` whose failed action only sets
 * `button.hidden`; After is the main-reachable squash commit `741ff809`, whose
 * author CSS rule makes `hidden` win over `.button { display:inline-flex }`.
 *
 * The capture asserts the laid-out browser state (display, box, focus), not
 * the `hidden` attribute: jsdom force-applies `[hidden]`, which is exactly why
 * the unit test could not see the original defect. Removing the CSS rule makes
 * the After assertion fail instead of leaving only jsdom green.
 *
 * Usage:
 *   npm run screenshots:container -- evidence/plan-1093-fix-0/capture-failure.mjs
 *
 * The Before tree must exist at `.plan/plan-1093-before` (git archive of
 * `44ea81c0` plus the patch) and the After tree at `.plan/plan-1093-after`
 * (git archive of `741ff809`); the README documents the exact preparation.
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1093-fix-0/capture-failure.mjs';
const DEFAULT_PREVIEW_PORT = 4199;
const HARNESS_PATH = '/evidence/plan-1093-fix-0/harness.html';
const VIEWPORT = { width: 1280, height: 800 };
const ARGS = process.argv.slice(2);
const BEFORE_BASE_COMMIT = '44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4';
const BEFORE_TREE_SHA256 =
  'c7d5628910a0655d381337981d5f583777b21add66e90c4a35e83bd45a98dfe4';
const AFTER_COMMIT = '741ff8093a240144ced5109632bc9dcf5fc8088b';
const AFTER_TREE_SHA256 =
  '3707f878a5bce53ec1cc1391743825ca43e8b8088018a047b21127560a0700e9';
const TREE_FILE_COUNT = 146;

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    [CAPTURE_TARGET_IDS.DESKTOP],
    DEFAULT_PREVIEW_PORT,
  );
}

/** Value after `--flag`, or `fallback` when the flag is absent. */
function argumentValue(flag, fallback) {
  const index = ARGS.indexOf(flag);
  if (index < 0) {
    return fallback;
  }
  const value = ARGS[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value.`);
  }
  return value;
}

const BEFORE_ROOT = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--before-root', '.plan/plan-1093-before'),
);
const OUT_DIR = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--out', 'evidence/plan-1093-fix-0'),
);
const AFTER_ROOT = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--after-root', '.plan/plan-1093-after'),
);

/** Fail unless `root` is the pinned product tree and expected source state. */
function verifyTree(root, label, commit, expectedSha256) {
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `${label} tree ${root} is missing. Prepare it as evidence/plan-1093-fix-0/README.md describes ` +
        `(main-reachable ${commit}).`,
    );
  }
  const tree = computeProductTreeDigest(root);
  const fileCount = Object.keys(tree.files).length;
  if (tree.sha256 !== expectedSha256 || fileCount !== TREE_FILE_COUNT) {
    throw new Error(
      `${label} tree ${root} product digest ${tree.sha256} (${fileCount} files) ` +
        `!= expected ${expectedSha256} (${TREE_FILE_COUNT} files).`,
    );
  }
  return { commit, sha256: tree.sha256, fileCount };
}

verifyTree(BEFORE_ROOT, 'before', BEFORE_BASE_COMMIT, BEFORE_TREE_SHA256);
verifyTree(AFTER_ROOT, 'after', AFTER_COMMIT, AFTER_TREE_SHA256);
const beforeCss = readFileSync(
  join(BEFORE_ROOT, 'src/games/ghost-link-action.css'),
  'utf8',
);
if (/\.ghost-link-action__button\[hidden\]\s*\{[^}]*display:\s*none/.test(beforeCss)) {
  throw new Error('Before tree unexpectedly hides the failed button via CSS.');
}
const afterCss = readFileSync(
  join(AFTER_ROOT, 'src/games/ghost-link-action.css'),
  'utf8',
);
if (!afterCss.includes('.ghost-link-action__button[hidden]')) {
  throw new Error('After tree is missing the failed-button hidden CSS rule.');
}
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const HARNESS_URL = `${ORIGIN}${HARNESS_PATH}`;

/**
 * Player-facing failure text each tree is expected to render.
 *
 * These duplicate the action's exported constants because this evidence script
 * runs as plain Node and cannot import the TypeScript module; keeping both in
 * the assertion makes the README's message claim falsifiable.
 */
const EXPECTED_STATUS = {
  before: '本局录制过长，无法生成链接',
  after: '本局录制无效，无法生成链接',
};

/** Spawn the Vite dev server from one tree, as the host user. */
function startDevServer(root) {
  const entry = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  return spawn(
    process.execPath,
    [
      entry,
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

/** Stop the server and wait for exit, escalating if it ignores SIGTERM. */
async function stopDevServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) {
    return;
  }
  const exited = new Promise((resolveExit) => server.once('exit', resolveExit));
  server.kill('SIGTERM');
  await Promise.race([
    exited,
    new Promise((resolveTimer) => setTimeout(resolveTimer, 5_000)),
  ]);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGKILL');
    await exited;
  }
}

/** Read the browser's laid-out state for the failed action. */
async function failureMetrics(page) {
  return page.evaluate(() => {
    const action = document.querySelector('[data-testid="ghost-action"]');
    const button = document.querySelector('[data-testid="ghost-button"]');
    const status = document.querySelector('[data-testid="ghost-link-status"]');
    if (
      !(action instanceof HTMLElement) ||
      !(button instanceof HTMLButtonElement) ||
      !(status instanceof HTMLElement)
    ) {
      throw new Error('missing ghost action elements');
    }
    const buttonStyle = getComputedStyle(button);
    const buttonRect = button.getBoundingClientRect();
    const statusStyle = getComputedStyle(status);
    const statusRect = status.getBoundingClientRect();
    // Focus is part of the defect: a `display:inline-flex` button stays in the
    // tab order even when the `hidden` attribute is set.
    button.focus();
    const focusable = document.activeElement === button;
    if (focusable) {
      button.blur();
    }
    return {
      buttonDisplay: buttonStyle.display,
      buttonVisibility: buttonStyle.visibility,
      buttonWidth: Math.round(buttonRect.width),
      buttonHeight: Math.round(buttonRect.height),
      buttonHiddenAttr: button.hidden,
      buttonFocusable: focusable,
      statusDisplay: statusStyle.display,
      statusWidth: Math.round(statusRect.width),
      statusHeight: Math.round(statusRect.height),
      statusText: status.textContent,
    };
  });
}

/** Fail the capture when the browser disagrees with the expected state. */
function assertFailureState(label, metrics) {
  if (metrics.statusDisplay === 'none' || metrics.statusWidth === 0) {
    throw new Error(
      `${label}: failure status must stay visible, got ${JSON.stringify(metrics)}`,
    );
  }
  if (metrics.statusText !== EXPECTED_STATUS[label]) {
    throw new Error(
      `${label}: expected failure text ${JSON.stringify(EXPECTED_STATUS[label])}, got ${JSON.stringify(metrics.statusText)}`,
    );
  }
  if (label === 'before') {
    if (
      metrics.buttonDisplay === 'none' ||
      metrics.buttonWidth === 0 ||
      metrics.buttonHeight === 0 ||
      !metrics.buttonFocusable
    ) {
      throw new Error(
        `before: the failed button is expected to stay visible and focusable, got ${JSON.stringify(metrics)}`,
      );
    }
    return;
  }
  if (
    metrics.buttonDisplay !== 'none' ||
    metrics.buttonWidth !== 0 ||
    metrics.buttonHeight !== 0 ||
    metrics.buttonFocusable
  ) {
    throw new Error(
      `after: the failed button must be hidden from layout and focus, got ${JSON.stringify(metrics)}`,
    );
  }
}

async function capture(label, root, browser) {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'dev' });
  const server = startDevServer(root);
  try {
    await waitForPreviewServer(server, {
      origin: HARNESS_URL,
      port: PORT,
      serverName: 'dev',
    });

    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
    });
    try {
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      await page.goto(HARNESS_URL, { waitUntil: 'load' });
      await page.waitForFunction(() => document.body.dataset.evidenceReady === 'true');
      await page.waitForSelector('[data-testid="ghost-action"]');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);

      const metrics = await failureMetrics(page);
      if (pageErrors.length > 0) {
        throw new Error(`${label}: page errors: ${pageErrors.join(' | ')}`);
      }
      assertFailureState(label, metrics);
      await page.screenshot({
        path: tempPath(label),
        animations: 'disabled',
      });
      console.log(`${label} ${JSON.stringify({ root, viewport: VIEWPORT, ...metrics })}`);
    } finally {
      await context.close();
    }
  } finally {
    await stopDevServer(server);
  }
}

/** The committed image path for one phase. */
function finalPath(label) {
  return join(OUT_DIR, `${label}-1280x800.png`);
}

/** The staging image path, renamed only after both phases pass. */
function tempPath(label) {
  // Keep the `.png` suffix so Playwright can infer the image type, and stage
  // under a distinct name until both phases pass.
  return `${finalPath(label)}.tmp.png`;
}

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
try {
  await capture('before', BEFORE_ROOT, browser);
  await capture('after', AFTER_ROOT, browser);
  // Only replace the committed pair after both phases assert their expected
  // state, so a failed After run cannot leave a fresh Before beside a stale
  // After image.
  renameSync(tempPath('before'), finalPath('before'));
  renameSync(tempPath('after'), finalPath('after'));
} finally {
  for (const label of ['before', 'after']) {
    if (existsSync(tempPath(label))) {
      unlinkSync(tempPath(label));
    }
  }
  await browser.close();
}
