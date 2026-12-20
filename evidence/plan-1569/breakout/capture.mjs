#!/usr/bin/env node
/**
 * Real Before / After evidence for the Breakout resume entry (Issue #1569,
 * third round evidence/guard re-land replacing #1655).
 *
 *   before: baseline main 2cbf6dae — no run-save integration in the view; after
 *           serving the ball in an ordinary debug round and reloading, the page
 *           returns to the plain ready screen and
 *           `playground:v1:breakout.run` does not exist.
 *   after:  current main commit d96bed0a (product tree identical to 7db3de53,
 *           contains merged #1585 / #1636 / #1650) — the same served round is
 *           saved under `playground:v1:breakout.run`, and after reload the ready
 *           overlay offers 继续上一局 / 重新开始 before the player commits.
 *           prepareTree asserts the actual product tree digest against the
 *           pinned Before/After digests before anything is built.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1569-breakout-before .plan/plan-1569-breakout-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1569-breakout-before
 *   git archive d96bed0a6860c2c581b462905cdbc0ef80c06b72 | tar -x -C .plan/plan-1569-breakout-after
 *   npm run screenshots:container -- evidence/plan-1569/breakout/capture.mjs
 *
 * Both trees are built with vite + PWA generation, served by vite preview and
 * rendered by real Chromium at 1440x1000 and 320x640 in the same dark reduced-
 * motion zh-CN UTC environment. Each capture serves the same `?debug=1&seed=99`
 * ordinary round, lets the running ball move, reloads, and screenshots the
 * opening screen before choosing either resume action. Every capture asserts no
 * console / page errors; the After captures also assert that the resume entry
 * and both buttons are visible, non-overlapping, at least 44px tall and free of
 * horizontal scroll at 320x640.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  CAPTURE_TARGET_DPR_VAR,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';
import {
  assertProductTree,
  computeProductTreeDigest,
} from '../../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1569/breakout/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1569/breakout';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-1569-breakout-before';
const AFTER_ROOT = '.plan/plan-1569-breakout-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = 'd96bed0a6860c2c581b462905cdbc0ef80c06b72';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  '9d1b7370d31d341120c08ce3759fac52bf883b900584c41d52f843750c5223d3';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const DEFAULT_PREVIEW_PORT = 4684;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const REDUCED_MOTION = 'reduce';
const RUN_KEY = 'playground:v1:breakout.run';
const SCENARIO_HASH = '#/games/breakout?debug=1&seed=99';
const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
]);
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = resolve(CAPTURE_REPO_ROOT);
const NODE_MODULES = resolve(REPO_ROOT, 'node_modules');
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === NODE_MODULES) {
      return;
    }
    check(
      !stats.isDirectory() || stats.isSymbolicLink(),
      `${displayRoot(root)}/node_modules is a real directory, not the shared checkout link.`,
    );
    unlinkSync(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes('is a real directory')) {
      throw error;
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareTree(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedSha256 =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const viewPath = join(root, 'src', 'games', 'breakout', 'view.ts');
  check(
    existsSync(join(root, 'package.json')) && existsSync(viewPath),
    `missing ${phase} product tree at ${displayRoot(root)}; extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}" on the host first.`,
  );
  const source = readFileSync(viewPath, 'utf8');
  if (phase === 'before') {
    check(
      !source.includes('run-resume'),
      `${phase}: ${displayRoot(root)} unexpectedly contains the resume entry.`,
    );
  } else {
    check(
      source.includes('run-resume') && source.includes('run-discard'),
      `${phase}: ${displayRoot(root)} does not contain the resume entry.`,
    );
  }
  const digest = computeProductTreeDigest(root);
  assertProductTree(root, expectedSha256, {
    actual: digest,
    label: `${phase} pinned product tree ${commit}`,
    commit,
    recovery:
      `Extract the pinned ${phase} archive again:\n  ` +
      `git archive ${commit} | tar -x -C ${displayRoot(root)}`,
  });
  return {
    root: displayRoot(root),
    commit,
    short: commit.slice(0, 8),
    productTreeSha256: digest.sha256,
    fileCount: Object.keys(digest.files).length,
  };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(
    process.execPath,
    [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'],
    { cwd: root, stdio: 'inherit' },
  );
  check(built.status === 0, `${label} vite build failed with status ${String(built.status)}.`);
  const pwa = spawnSync(process.execPath, [join(root, 'scripts', 'generate-pwa.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  check(pwa.status === 0, `${label} PWA generation failed with status ${String(pwa.status)}.`);
}

function startPreview(root) {
  let stderr = '';
  const child = spawn(
    process.execPath,
    [
      join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = `${stderr}${String(chunk)}`.slice(-4000);
  });
  child.stderrText = () => stderr;
  return child;
}

async function stopPreview(child) {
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

function screenshotSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function probeReady(page) {
  return page.evaluate(
    ({ runKey, scheme }) => {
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
      const textOf = (element) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const actions = document.querySelector('[data-testid="overlay-actions"]');
      const actionButtons = Array.from(actions?.querySelectorAll('button') ?? []);
      const buttons = actionButtons.map((button) => {
        const style = window.getComputedStyle(button);
        return {
          testid: button.getAttribute('data-testid') ?? '',
          text: textOf(button),
          action: button.getAttribute('data-action') ?? '',
          type: button.getAttribute('type') ?? '',
          className: button.className,
          hidden: button.hidden,
          disabled: button instanceof HTMLButtonElement ? button.disabled : null,
          rect: rectOf(button),
          minHeight: style.minHeight,
          display: style.display,
          visibility: style.visibility,
        };
      });
      const visibleButtons = buttons.filter(
        (button) =>
          button.hidden === false &&
          button.display !== 'none' &&
          button.visibility !== 'hidden',
      );
      const pairs = [];
      for (let left = 0; left < visibleButtons.length; left += 1) {
        for (let right = left + 1; right < visibleButtons.length; right += 1) {
          const a = visibleButtons[left].rect;
          const b = visibleButtons[right].rect;
          if (a === null || b === null) {
            continue;
          }
          const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x));
          const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));
          pairs.push({
            left: visibleButtons[left].testid || visibleButtons[left].text,
            right: visibleButtons[right].testid || visibleButtons[right].text,
            overlapArea: round(overlapX * overlapY),
          });
        }
      }
      const primary = document.querySelector(
        '[data-testid="overlay"] [data-action="primary"]',
      );
      const discard = document.querySelector('[data-testid="run-discard"]');
      const resume = document.querySelector('[data-testid="run-resume"]');
      let saved = null;
      const raw = window.localStorage.getItem(runKey);
      if (raw !== null) {
        try {
          const parsed = JSON.parse(raw);
          const engine = parsed.state?.engine;
          saved = {
            version: parsed.version,
            gameId: parsed.gameId,
            mode: parsed.mode,
            daily: parsed.daily ?? null,
            savedAt: parsed.savedAt ?? null,
            state: {
              version: parsed.state?.version ?? null,
              difficulty: parsed.state?.difficulty ?? null,
              seed: parsed.state?.seed ?? null,
              status: engine?.status ?? null,
              score: engine?.score ?? null,
              lives: engine?.lives ?? null,
              level: engine?.level ?? null,
              paddleX: engine?.paddleX ?? null,
              ball: engine?.ball ?? null,
              paddleDirection: engine?.paddleDirection ?? null,
              ballSpeed: engine?.ballSpeed ?? null,
              accumulatorMs: engine?.accumulatorMs ?? null,
              rngState: engine?.rngState ?? null,
              bricksRemaining: Array.isArray(engine?.bricks)
                ? engine.bricks.length
                : null,
              config: engine?.config ?? null,
            },
          };
        } catch {
          saved = { corrupt: true };
        }
      }
      const game = document.querySelector('[data-testid="breakout-game"]');
      const root = document.documentElement;
      return {
        status: game?.getAttribute('data-status') ?? null,
        runSave: game?.getAttribute('data-run-save') ?? null,
        overlayHidden:
          document.querySelector('[data-testid="overlay"]') instanceof HTMLElement
            ? document.querySelector('[data-testid="overlay"]').hidden
            : null,
        statusText: textOf(document.querySelector('[data-testid="status"]')),
        score: textOf(document.querySelector('[data-testid="score"]')),
        lives: textOf(document.querySelector('[data-testid="lives"]')),
        level: textOf(document.querySelector('[data-testid="level"]')),
        overlayActionsPresent: actions !== null,
        primaryText: textOf(primary),
        primaryTestid: primary?.getAttribute('data-testid') ?? null,
        primaryAction: primary?.getAttribute('data-action') ?? null,
        resumePresent: resume !== null,
        discardPresent: discard !== null,
        discardHidden:
          discard instanceof HTMLElement ? discard.hidden : null,
        resumeBeforeDiscard:
          resume !== null && discard !== null
            ? resume.nextElementSibling === discard
            : null,
        buttons,
        pairs,
        saved,
        savedRawPresent: raw !== null,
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
            `(prefers-reduced-motion: ${scheme})`,
          ).matches,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      };
    },
    { runKey: RUN_KEY, scheme: REDUCED_MOTION },
  );
}

/** Read the saved round summary before reload, to compare after reload. */
function probeSaved(page) {
  return page.evaluate((runKey) => {
    const raw = window.localStorage.getItem(runKey);
    if (raw === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version,
        gameId: parsed.gameId,
        mode: parsed.mode,
        daily: parsed.daily ?? null,
        stateVersion: parsed.state?.version ?? null,
        difficulty: parsed.state?.difficulty ?? null,
        seed: parsed.state?.seed ?? null,
        status: parsed.state?.engine?.status ?? null,
        ball: parsed.state?.engine?.ball ?? null,
        paddleX: parsed.state?.engine?.paddleX ?? null,
        accumulatorMs: parsed.state?.engine?.accumulatorMs ?? null,
        rngState: parsed.state?.engine?.rngState ?? null,
      };
    } catch {
      return { corrupt: true };
    }
  }, RUN_KEY);
}

const ACTION_PRIMARY = '[data-testid="overlay"] [data-action="primary"]';

async function capturePhase(browser, phase, root, productTree) {
  const server = startPreview(root);
  const origin = `http://127.0.0.1:${String(PORT)}`;
  const captures = [];
  const assertions = {};
  try {
    await waitForPreviewServer(server, { origin, port: PORT, serverName: 'preview' });
    for (const viewport of VIEWPORTS) {
      const context = await createDesktopContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: SCHEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezoneId: TIMEZONE,
      });
      const errors = [];
      try {
        const page = await context.newPage();
        page.on('console', (message) => {
          if (message.type() === 'error') {
            errors.push(`console: ${message.text()}`);
          }
        });
        page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

        const label = `${phase} ${viewport.name}`;
        await page.goto(`${origin}/${SCENARIO_HASH}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-testid="breakout-game"]');
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="breakout-game"]')?.getAttribute('data-status') ===
            'ready',
        );
        await page.click(ACTION_PRIMARY);
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="breakout-game"]')?.getAttribute('data-status') ===
            'running',
        );
        // Let the served ball travel for a few deterministic frames so the
        // saved round contains real in-progress state.
        await page.waitForTimeout(700);
        const savedBeforeReload = await probeSaved(page);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('[data-testid="breakout-game"]');
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="breakout-game"]')?.getAttribute('data-status') ===
            'ready',
        );
        if (phase === 'after') {
          await page.waitForSelector('[data-testid="run-resume"]');
        }
        await settleCapturePaint(page);
        const probe = await probeReady(page);
        const fileName = `${phase}-breakout-resume-${viewport.name}.png`;
        await captureScreenshot(page, fileName, {
          engine: 'chromium',
          outputDir: EVIDENCE_DIR,
          colorScheme: SCHEME,
          reducedMotion: REDUCED_MOTION,
          animations: 'disabled',
          stableFrames: 2,
          stableIntervalMs: 150,
          stableAttempts: 6,
          fullPage: false,
        });
        const path = join(REPO_ROOT, EVIDENCE_DIR, fileName);
        const bytes = readFileSync(path);
        const size = screenshotSize(bytes);
        const phaseAssertions = [];
        const assert = (name, condition, detail) => {
          check(condition, `${label}: ${name} failed${detail ? ` (${detail})` : ''}`);
          phaseAssertions.push(name);
        };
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
        assert('ready-status', probe.status === 'ready', String(probe.status));
        assert(
          'ready-overlay-visible',
          probe.overlayHidden === false,
          String(probe.overlayHidden),
        );
        assert('ready-status-label', probe.statusText === '待开始', probe.statusText);
        assert(
          'dark-reduced-motion',
          probe.environment.prefersDark && probe.environment.prefersReducedMotion,
          `${String(probe.environment.prefersDark)}/${String(probe.environment.prefersReducedMotion)}`,
        );
        assert(
          'locale-timezone',
          probe.environment.locale === LOCALE && probe.environment.timezone === TIMEZONE,
          `${probe.environment.locale} / ${probe.environment.timezone}`,
        );
        assert(
          'no-horizontal-scroll',
          probe.document.scrollWidth <= probe.document.clientWidth + 1,
          `${probe.document.scrollWidth} > ${probe.document.clientWidth}`,
        );
        assert(
          'overlay-actions-structure',
          probe.overlayActionsPresent &&
            probe.primaryAction === 'primary' &&
            probe.buttons.some((button) => button.action === 'primary'),
          JSON.stringify(probe.buttons),
        );
        if (phase === 'before') {
          assert(
            'before-primary-label',
            probe.primaryText === '开始游戏' && probe.primaryTestid === null,
            `${probe.primaryText}/${String(probe.primaryTestid)}`,
          );
          assert('no-resume-entry', !probe.resumePresent, String(probe.resumePresent));
          assert(
            'no-discard-visible',
            !probe.discardPresent || probe.discardHidden === true,
            `${String(probe.discardPresent)}/${String(probe.discardHidden)}`,
          );
          assert('no-run-save-state', probe.runSave === null, String(probe.runSave));
          assert('no-run-save', !probe.savedRawPresent && probe.saved === null);
          assert(
            'no-saved-round-before-reload',
            savedBeforeReload === null,
            JSON.stringify(savedBeforeReload),
          );
        } else {
          assert('run-save-state', probe.runSave === 'resume', String(probe.runSave));
          assert('resume-entry-present', probe.resumePresent);
          assert(
            'resume-primary-label',
            probe.primaryText === '继续上一局' && probe.primaryTestid === 'run-resume',
            `${probe.primaryText}/${String(probe.primaryTestid)}`,
          );
          assert(
            'discard-present',
            probe.discardPresent && probe.discardHidden === false,
            `${String(probe.discardPresent)}/${String(probe.discardHidden)}`,
          );
          assert(
            'resume-before-discard',
            probe.resumeBeforeDiscard === true,
            String(probe.resumeBeforeDiscard),
          );
          const resume = probe.buttons.find((button) => button.testid === 'run-resume');
          const discard = probe.buttons.find((button) => button.testid === 'run-discard');
          assert('resume-label', resume?.text === '继续上一局', JSON.stringify(resume));
          assert('discard-label', discard?.text === '重新开始', JSON.stringify(discard));
          assert(
            'resume-action',
            resume?.action === 'primary' && resume?.type === 'button',
            JSON.stringify(resume),
          );
          assert(
            'discard-action',
            discard?.action === 'run-discard' && discard?.type === 'button',
            JSON.stringify(discard),
          );
          for (const button of [resume, discard]) {
            assert(
              `exists-${button?.testid}`,
              button !== undefined,
              JSON.stringify(probe.buttons),
            );
            if (button === undefined) {
              continue;
            }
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
          assert(
            'run-save-written',
            probe.saved !== null &&
              !probe.saved.corrupt &&
              probe.saved.version === 1 &&
              probe.saved.gameId === 'breakout' &&
              probe.saved.mode === 'normal' &&
              probe.saved.daily === null &&
              probe.saved.state.version === 1 &&
              probe.saved.state.difficulty === 'normal' &&
              probe.saved.state.seed === 99 &&
              probe.saved.state.status === 'running' &&
              probe.saved.state.ball?.attached === false &&
              probe.saved.state.config?.width === 480 &&
              probe.saved.state.config?.height === 720 &&
              probe.saved.state.config?.lives === 3 &&
              probe.saved.state.config?.ballSpeed === 320 &&
              probe.saved.state.config?.paddleWidth === 96 &&
              probe.saved.state.config?.ballSpeedGain === 40 &&
              probe.saved.state.config?.maxBallSpeed === 680 &&
              probe.saved.state.level === 1 &&
              probe.saved.state.lives === 3 &&
              probe.saved.state.bricksRemaining > 0 &&
              typeof probe.saved.state.accumulatorMs === 'number' &&
              typeof probe.saved.state.rngState === 'number' &&
              probe.saved.state.paddleDirection === 0 &&
              typeof probe.saved.state.paddleX === 'number' &&
              probe.saved.state.paddleX > 0,
            JSON.stringify(probe.saved),
          );
          assert(
            'saved-round-survives-reload',
            savedBeforeReload !== null &&
              !savedBeforeReload.corrupt &&
              savedBeforeReload.version === 1 &&
              savedBeforeReload.gameId === 'breakout' &&
              savedBeforeReload.mode === 'normal' &&
              savedBeforeReload.stateVersion === 1 &&
              savedBeforeReload.difficulty === 'normal' &&
              savedBeforeReload.seed === 99 &&
              savedBeforeReload.status === 'running' &&
              probe.saved !== null &&
              !probe.saved.corrupt &&
              savedBeforeReload.status === probe.saved.state.status &&
              savedBeforeReload.rngState === probe.saved.state.rngState &&
              savedBeforeReload.seed === probe.saved.state.seed &&
              savedBeforeReload.difficulty === probe.saved.state.difficulty &&
              probe.saved.state.ball?.attached === false,
            `${JSON.stringify(savedBeforeReload)} / ${JSON.stringify(probe.saved)}`,
          );
        }
        assertions[label] = phaseAssertions;
        captures.push({
          phase,
          viewport: viewport.name,
          file: `${EVIDENCE_DIR}/${fileName}`,
          width: size.width,
          height: size.height,
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          savedBeforeReload,
          probe,
          assertions: phaseAssertions,
        });
      } finally {
        await context.close();
      }
    }
  } finally {
    await stopPreview(server);
  }
  return { phase, productTree, captures, assertions };
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareTree(beforeRoot, 'before');
const afterTree = prepareTree(afterRoot, 'after');
buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_SHORT})`);

await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
const browser = await launchCaptureBrowser('chromium');
let beforeResult;
let afterResult;
try {
  beforeResult = await capturePhase(browser, 'before', beforeRoot, beforeTree);
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  afterResult = await capturePhase(browser, 'after', afterRoot, afterTree);
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const captures = [...beforeResult.captures, ...afterResult.captures].sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const report = {
    script: SCRIPT_NAME,
    issue: 1569,
    subtask: 't1',
    title: '补齐打砖块续玩开始前入口的 Before/After 真实视觉证据并加守卫',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: {
      source: process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      engine: 'chromium',
      dpr: process.env[CAPTURE_TARGET_DPR_VAR] ?? '1',
      platform: process.env[CAPTURE_PLATFORM_VAR] ?? 'unavailable',
      expectedPlatform: CAPTURE_PLATFORM,
      imageRepository: PLAYWRIGHT_IMAGE_REPOSITORY,
      imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
    },
    scenario: {
      url: SCENARIO_HASH,
      steps: [
        'load the debug ordinary round in ready status',
        'click the primary button to serve the ball and wait 700ms',
        'reload the page',
        'wait for the opening screen and capture it before resuming',
      ],
      saveKey: RUN_KEY,
      viewports: VIEWPORTS.map((viewport) => viewport.name),
    },
    captures,
    assertions: {
      before: beforeResult.assertions,
      after: afterResult.assertions,
    },
  };
  writeFileSync(
    resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
