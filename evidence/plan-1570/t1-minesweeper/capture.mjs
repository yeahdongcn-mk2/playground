#!/usr/bin/env node
/**
 * Real Before / After evidence for the Minesweeper resume prompt (Issue #1570 t1).
 *
 *   before: baseline main 2cbf6dae — no run-save integration; after revealing a
 *           cell in an ordinary debug round and reloading, the page returns to
 *           the plain ready board and `playground:v1:minesweeper.run` does not
 *           exist.
 *   after:  product commit 7574ebdb (this task's change) — the same round is
 *           saved under `playground:v1:minesweeper.run`, and after reload the
 *           stage shows the opening resume prompt offering 继续上一局 / 重新开始.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1570-t1-before .plan/plan-1570-t1-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t1-before
 *   git archive 7574ebdbb905ab6147eb35c4d2641fb50612bb0f | tar -x -C .plan/plan-1570-t1-after
 *   npm run screenshots:container -- evidence/plan-1570/t1-minesweeper/capture.mjs
 *
 * Both trees are built with vite + PWA generation, served by vite preview and
 * rendered by real Chromium at 1440x1000 and 320x640 in the same dark reduced-
 * motion zh-CN UTC environment. Each capture reveals the fixed safe cell (7, 4)
 * below the mine wall of the same 9x9 debug round, waits for the clock to run, reloads, and
 * screenshots the opening screen before choosing either resume action. Every
 * capture asserts no console / page errors; the After captures also assert that
 * the resume prompt and both buttons are visible, non-overlapping, at least
 * 44px tall and free of horizontal scroll at 320x640.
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
import { computeProductTreeDigest } from '../../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1570/t1-minesweeper/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1570/t1-minesweeper';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-1570-t1-before';
const AFTER_ROOT = '.plan/plan-1570-t1-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = '7574ebdbb905ab6147eb35c4d2641fb50612bb0f';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const DEFAULT_PREVIEW_PORT = 4683;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const REDUCED_MOTION = 'reduce';
const RUN_KEY = 'playground:v1:minesweeper.run';
const SCENARIO_HASH =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const SAFE_CLICK = Object.freeze({ row: 7, col: 4 });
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
  const viewPath = join(root, 'src', 'games', 'minesweeper', 'view.ts');
  check(
    existsSync(join(root, 'package.json')) && existsSync(viewPath),
    `missing ${phase} product tree at ${displayRoot(root)}; extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}" on the host first.`,
  );
  const source = readFileSync(viewPath, 'utf8');
  if (phase === 'before') {
    check(
      !source.includes('run-resume'),
      `${phase}: ${displayRoot(root)} unexpectedly contains the resume prompt.`,
    );
  } else {
    check(
      source.includes('run-resume') && source.includes('run-discard'),
      `${phase}: ${displayRoot(root)} does not contain the resume prompt.`,
    );
  }
  const digest = computeProductTreeDigest(root);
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
      const prompt = document.querySelector('[data-testid="run-resume-prompt"]');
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
              seed: parsed.state?.seed ?? null,
              status: engine?.status ?? null,
              elapsedMs: engine?.elapsedMs ?? null,
              config: engine?.config ?? null,
              revealedCells: Array.isArray(engine?.cells)
                ? engine.cells.filter((cell) => cell?.revealed === true).length
                : null,
              flaggedCells: Array.isArray(engine?.cells)
                ? engine.cells.filter((cell) => cell?.flagged === true).length
                : null,
              safeClickRevealed: Array.isArray(engine?.cells)
                ? engine.cells[7 * 9 + 4]?.revealed ?? null
                : null,
            },
          };
        } catch {
          saved = { corrupt: true };
        }
      }
      const game = document.querySelector('[data-testid="minesweeper-game"]');
      const root = document.documentElement;
      return {
        status: game?.getAttribute('data-status') ?? null,
        timer: textOf(document.querySelector('[data-testid="timer"]')),
        statusText: textOf(document.querySelector('[data-testid="status"]')),
        boardSummary: textOf(document.querySelector('[data-testid="board-summary"]')),
        resumePromptPresent: prompt !== null,
        resumePromptHidden: prompt instanceof HTMLElement ? prompt.hidden : null,
        promptTitle: textOf(document.querySelector('#minesweeper-resume-title')),
        promptBody: textOf(
          prompt?.querySelector('.minesweeper-overlay-body') ?? null,
        ),
        runResumePresent: document.querySelector('[data-testid="run-resume"]') !== null,
        runDiscardPresent: document.querySelector('[data-testid="run-discard"]') !== null,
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
    { runKey: RUN_KEY, scheme: 'reduce' },
  );
}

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
        await page.waitForSelector('[data-testid="minesweeper-game"]');
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
            'ready',
        );
        const firstCell = page.locator(
          `[data-testid="cell-${SAFE_CLICK.row}-${SAFE_CLICK.col}"]`,
        );
        await firstCell.waitFor();
        await firstCell.click();
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
            'playing',
        );
        // Let the running clock cross a second so the saved elapsed time and
        // the prompt's 已用时 line are visibly non-zero.
        await page.waitForTimeout(1_200);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('[data-testid="minesweeper-game"]');
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
            'ready',
        );
        if (phase === 'after') {
          await page.waitForSelector('[data-testid="run-resume-prompt"]');
        }
        await settleCapturePaint(page);
        const probe = await probeReady(page);
        const fileName = `${phase}-minesweeper-resume-${viewport.name}.png`;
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
        assert('ready-timer', probe.timer === '0:00', probe.timer);
        assert('ready-status-label', probe.statusText === '待开始', probe.statusText);
        assert(
          'ready-board-summary',
          probe.boardSummary === '9 × 9 · 10 雷',
          probe.boardSummary,
        );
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
        if (phase === 'before') {
          assert('no-resume-prompt', !probe.resumePromptPresent);
          assert('no-resume-entry', !probe.runResumePresent && !probe.runDiscardPresent);
          assert('no-run-save', !probe.savedRawPresent && probe.saved === null);
        } else {
          assert(
            'resume-prompt-visible',
            probe.resumePromptPresent && probe.resumePromptHidden === false,
            `${String(probe.resumePromptPresent)}/${String(probe.resumePromptHidden)}`,
          );
          assert(
            'resume-prompt-title',
            probe.promptTitle === '继续上一局？',
            probe.promptTitle,
          );
          assert(
            'resume-prompt-body',
            /^上一局 9 × 9 · 10 雷，已用时 0:\d{2}。$/.test(probe.promptBody),
            probe.promptBody,
          );
          assert(
            'resume-and-discard-present',
            probe.runResumePresent && probe.runDiscardPresent,
          );
          const resume = probe.buttons.find((button) => button.testid === 'run-resume');
          const discard = probe.buttons.find((button) => button.testid === 'run-discard');
          assert(
            'resume-label',
            resume?.text === '继续上一局',
            JSON.stringify(resume),
          );
          assert(
            'discard-label',
            discard?.text === '重新开始',
            JSON.stringify(discard),
          );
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
          assert(
            'run-save-written',
            probe.saved !== null &&
              !probe.saved.corrupt &&
              probe.saved.version === 1 &&
              probe.saved.gameId === 'minesweeper' &&
              probe.saved.mode === 'normal' &&
              probe.saved.state.status === 'playing' &&
              probe.saved.state.config?.rows === 9 &&
              probe.saved.state.config?.cols === 9 &&
              probe.saved.state.config?.mines === 10 &&
              typeof probe.saved.state.elapsedMs === 'number' &&
              probe.saved.state.elapsedMs >= 1_000 &&
              probe.saved.state.safeClickRevealed === true &&
              probe.saved.state.revealedCells > 0,
            JSON.stringify(probe.saved),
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
    issue: 1570,
    subtask: 't1',
    title: '重落并修复扫雷续玩：快照往返、配置恢复与提示守卫',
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
        'click the safe cell (7, 4) and wait 1.2s for the clock to run',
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
