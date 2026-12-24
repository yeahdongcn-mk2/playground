#!/usr/bin/env node
/**
 * Settlement-level Before / After evidence for a long, legal ghost recording.
 *
 * Before is the main-reachable baseline product tree (`44ea81c0`), whose
 * `GHOST_LINK_MAX_CODE_LENGTH` was 8192 and whose `zhen-sha-view` had to catch
 * the codec's `TypeError`. After is the main-reachable squash commit
 * `741ff809`, whose product tree matches the historical PR head and where the
 * ceiling covers every legal run and the view appends the action directly.
 *
 * Both phases load the real application (not a harness) at
 * `#/games/zhen-sha?debug=1&seed=7`, mark the tutorial done so the opening is
 * the standard 180 ticks, queue 1500 `block@180` inputs through the production
 * debug seam, and settle the duel. 1500 inputs are inside `GHOST_MAX_INPUTS`
 * (2048) and encode past the old 8192 ceiling but under the new 32768 ceiling.
 *
 * Assertions are made before the PNGs are committed: Before must show a
 * settlement with no `ghost-action`; After must show exactly one, its link must
 * decode through the page's own production `decodeGhostLink` into a run with
 * the same 1500 inputs and the same settled result, and the copy / fallback
 * click must announce one of its two success messages. Removing the ceiling
 * change or the view wiring makes the After phase fail instead of leaving a
 * misleading image.
 *
 * Usage:
 *   npm run screenshots:container -- evidence/plan-1093-fix-0/capture-settlement.mjs
 *
 * The Before tree must exist at `.plan/plan-1093-main-before` (git archive of
 * `44ea81c0`) and the After tree at `.plan/plan-1093-after` (git archive of
 * `741ff809`); the evidence README documents the exact preparation.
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

const SCRIPT_NAME = 'evidence/plan-1093-fix-0/capture-settlement.mjs';
const DEFAULT_PREVIEW_PORT = 4200;
const VIEWPORT = { width: 1280, height: 800 };
const ROUTE = '/#/games/zhen-sha?debug=1&seed=7';
const ARGS = process.argv.slice(2);
const BEFORE_BASE_COMMIT = '44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4';
const BEFORE_TREE_SHA256 =
  'cecdbdcc29ca3ddae81a0215fc4628454223475554c846087782bee59464dcc4';
const AFTER_COMMIT = '741ff8093a240144ced5109632bc9dcf5fc8088b';
const AFTER_TREE_SHA256 =
  '3707f878a5bce53ec1cc1391743825ca43e8b8088018a047b21127560a0700e9';
const TREE_FILE_COUNT = 146;

/** The standard opening once the tutorial is marked done. */
const FIRST_TELEGRAPH_TICKS = 180;
/** A legal recording that fit the contract but not the old 8192-char ceiling. */
const LONG_INPUT_COUNT = 1500;

/**
 * The click path the pinned headless container takes: it has no Clipboard API
 * permission, so the action must reveal and select the fallback field. Pinning
 * the exact message keeps the evidence README's claim falsifiable.
 */
const EXPECTED_COPY_STATUS = '剪贴板不可用，已为你选中幽灵链接，请手动复制';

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
  argumentValue('--before-root', '.plan/plan-1093-main-before'),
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
const beforeLink = readFileSync(
  join(BEFORE_ROOT, 'src/share/ghost-link.ts'),
  'utf8',
);
if (!beforeLink.includes('GHOST_LINK_MAX_CODE_LENGTH = 8192')) {
  throw new Error('Before tree is missing the old 8192 code-length ceiling.');
}
const afterLink = readFileSync(
  join(AFTER_ROOT, 'src/share/ghost-link.ts'),
  'utf8',
);
if (!afterLink.includes('GHOST_LINK_MAX_CODE_LENGTH = 32768')) {
  throw new Error('After tree is missing the 32768 code-length ceiling.');
}
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP_URL = `${ORIGIN}${ROUTE}`;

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

/**
 * Drive the real debug seam through the long recording and settle the duel.
 *
 * The tutorial is marked done by an init script, so `firstTelegraphTicks` is
 * the standard 180 and the expected run is fully determined by this schedule.
 */
async function playLongRecording(page) {
  await page.waitForFunction(() => {
    const api = window.__playground;
    return typeof api === 'object' && api !== null && api.gameId === 'zhen-sha';
  });
  return page.evaluate(
    ({ inputCount, tick, settleTicks }) => {
      const api = window.__playground;
      if (typeof api !== 'object' || api === null) {
        throw new Error('debug seam disappeared');
      }
      for (let index = 0; index < inputCount; index += 1) {
        api.input('block', tick);
      }
      api.step(tick + 1);
      api.step(settleTicks);
      const state = api.getState();
      return {
        status: state.status,
        elapsedMs: state.elapsedMs,
        perfects: state.perfects,
      };
    },
    {
      inputCount: LONG_INPUT_COUNT,
      tick: FIRST_TELEGRAPH_TICKS,
      settleTicks: 900,
    },
  );
}

/** Wait for the settlement overlay to be shown by the real view. */
async function waitForSettlement(page) {
  await page.waitForFunction(() => {
    const overlay = document.querySelector('[data-testid="overlay"]');
    return overlay instanceof HTMLElement && !overlay.hidden;
  });
}

/** Read the settled, player-visible state that the evidence asserts on. */
async function settlementState(page) {
  return page.evaluate(() => {
    const overlay = document.querySelector('[data-testid="overlay"]');
    const overlayActions = document.querySelector('.zhen-sha-overlay-actions');
    const actions = [
      ...document.querySelectorAll('[data-testid="ghost-action"]'),
    ];
    const button = document.querySelector('[data-testid="ghost-button"]');
    const input = document.querySelector('[data-testid="ghost-link-input"]');
    const status = document.querySelector('[data-testid="ghost-link-status"]');
    const saveSeal = document.querySelector(
      '[data-testid="overlay-save-seal"]',
    );
    if (
      !(overlay instanceof HTMLElement) ||
      !(overlayActions instanceof HTMLElement) ||
      !(saveSeal instanceof HTMLButtonElement)
    ) {
      throw new Error('missing settlement elements');
    }
    return {
      overlayHidden: overlay.hidden,
      actionCount: actions.length,
      overlayActionCount: overlayActions.children.length,
      ghostButtonDisplay:
        button instanceof HTMLElement
          ? getComputedStyle(button).display
          : null,
      ghostButtonBox:
        button instanceof HTMLElement
          ? (() => {
              const rect = button.getBoundingClientRect();
              return {
                top: Math.round(rect.top),
                left: Math.round(rect.left),
                bottom: Math.round(rect.bottom),
                right: Math.round(rect.right),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
                inViewport:
                  rect.top >= 0 &&
                  rect.left >= 0 &&
                  rect.bottom <= window.innerHeight &&
                  rect.right <= window.innerWidth,
              };
            })()
          : null,
      ghostButtonText:
        button instanceof HTMLButtonElement ? button.textContent : null,
      ghostLinkLength:
        input instanceof HTMLInputElement && input.value !== ''
          ? input.value.length
          : null,
      statusText: status instanceof HTMLElement ? status.textContent : null,
      saveSealDisabled: saveSeal.disabled,
      saveSealVisible: getComputedStyle(saveSeal).display !== 'none',
    };
  });
}

/**
 * Decode the action's link through the page's own production codec and check it
 * is this exact recording.
 */
async function decodedRun(page, settled) {
  const decoded = await page.evaluate(async () => {
    const input = document.querySelector('[data-testid="ghost-link-input"]');
    if (!(input instanceof HTMLInputElement) || input.value === '') {
      throw new Error('the successful action must carry a link');
    }
    const url = new URL(input.value);
    const code = new URLSearchParams(
      url.hash.slice(url.hash.indexOf('?') + 1),
    ).get('ghost');
    if (code === null || code === '') {
      throw new Error('the action link has no ghost code');
    }
    const module = await import('/src/share/ghost-link.ts');
    const result = module.decodeGhostLink(code);
    return { code, result };
  });
  if (!decoded.result.ok) {
    throw new Error(`decoded link rejected: ${decoded.result.message}`);
  }
  const run = decoded.result.run;
  if (run.inputs.length !== LONG_INPUT_COUNT) {
    throw new Error(
      `decoded run has ${run.inputs.length} inputs, expected ${LONG_INPUT_COUNT}`,
    );
  }
  for (const input of run.inputs) {
    if (input.action !== 'block' || input.tick !== FIRST_TELEGRAPH_TICKS) {
      throw new Error(
        `decoded input ${JSON.stringify(input)} is not block@${FIRST_TELEGRAPH_TICKS}`,
      );
    }
  }
  if (
    run.firstTelegraphTicks !== FIRST_TELEGRAPH_TICKS ||
    run.result.status !== settled.status ||
    run.result.elapsedMs !== settled.elapsedMs ||
    run.result.perfects !== settled.perfects
  ) {
    throw new Error(
      `decoded run does not match the settled duel: ${JSON.stringify({
        run,
        settled,
      })}`,
    );
  }
  return decoded.code;
}

/** Assert the settlement-level contract for one phase. */
function assertSettlementState(label, metrics, settled) {
  if (metrics.overlayHidden || settled.status !== 'lost') {
    throw new Error(
      `${label}: the long recording must settle on the result page, got ${JSON.stringify({ metrics, settled })}`,
    );
  }
  if (metrics.saveSealDisabled || !metrics.saveSealVisible) {
    throw new Error(
      `${label}: 保存战绩符 must stay usable, got ${JSON.stringify(metrics)}`,
    );
  }
  if (label === 'before') {
    if (metrics.actionCount !== 0) {
      throw new Error(
        `before: the old 8192 ceiling must drop the copy action, got ${JSON.stringify(metrics)}`,
      );
    }
    return;
  }
  if (
    metrics.actionCount !== 1 ||
    metrics.ghostButtonDisplay === 'none' ||
    metrics.ghostLinkLength === null ||
    metrics.ghostButtonText !== '复制幽灵链接' ||
    metrics.ghostButtonBox === null ||
    metrics.ghostButtonBox.width === 0 ||
    metrics.ghostButtonBox.height === 0 ||
    !metrics.ghostButtonBox.inViewport
  ) {
    throw new Error(
      `after: the long recording must offer a visible, usable copy action, got ${JSON.stringify(metrics)}`,
    );
  }
}

/** Capture one phase; the PNG is staged until both phases have asserted. */
async function capture(label, root, browser) {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'dev' });
  const server = startDevServer(root);
  try {
    await waitForPreviewServer(server, {
      origin: APP_URL,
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
      // Use the standard 180-tick opening so the decoded run is fully pinned.
      await context.addInitScript(() => {
        try {
          localStorage.setItem('playground:v1:zhen-sha.tutorial', 'done');
        } catch {
          // The evidence only needs the deterministic opening; storage already
          // being unavailable is reported by the app's own fallback.
        }
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      await page.goto(APP_URL, { waitUntil: 'load' });
      const settled = await playLongRecording(page);
      await waitForSettlement(page);
      // The settlement card is taller than the 1280×800 viewport, so bring the
      // action group both phases compare into view. Both phases scroll the same
      // group to the same place, keeping the viewport and scroll state equal.
      await page.evaluate(() => {
        const actions = document.querySelector('.zhen-sha-overlay-actions');
        if (!(actions instanceof HTMLElement)) {
          throw new Error('missing settlement action group');
        }
        actions.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);

      const metrics = await settlementState(page);
      if (pageErrors.length > 0) {
        throw new Error(`${label}: page errors: ${pageErrors.join(' | ')}`);
      }
      assertSettlementState(label, metrics, settled);
      // Capture the settlement with its action group still in its normal,
      // pre-click state; the copy exercise below mutates the fallback field.
      await page.screenshot({
        path: tempPath(label),
        animations: 'disabled',
      });
      if (label === 'after') {
        const code = await decodedRun(page, settled);
        await page.click('[data-testid="ghost-button"]');
        // The clipboard write and its fallback are asynchronous; wait for the
        // live region to settle instead of reading it synchronously.
        await page.waitForFunction(
          (expected) => {
            const status = document.querySelector(
              '[data-testid="ghost-link-status"]',
            );
            return (
              status instanceof HTMLElement &&
              status.textContent?.trim() === expected
            );
          },
          EXPECTED_COPY_STATUS,
          { timeout: 5_000 },
        );
        const statusText = await page.textContent(
          '[data-testid="ghost-link-status"]',
        );
        if (statusText?.trim() !== EXPECTED_COPY_STATUS) {
          throw new Error(
            `after: expected the fallback announcement, got ${JSON.stringify(statusText)}`,
          );
        }
        console.log(
          `after decoded ${LONG_INPUT_COUNT} inputs, code length ${code.length}, status ${JSON.stringify(statusText?.trim())}`,
        );
      }
      console.log(
        `${label} ${JSON.stringify({ root, viewport: VIEWPORT, settled, ...metrics })}`,
      );
    } finally {
      await context.close();
    }
  } finally {
    await stopDevServer(server);
  }
}

/** The committed image path for one phase. */
function finalPath(label) {
  return join(OUT_DIR, `${label}-settlement-1280x800.png`);
}

/** The staging image path, renamed only after both phases pass. */
function tempPath(label) {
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
