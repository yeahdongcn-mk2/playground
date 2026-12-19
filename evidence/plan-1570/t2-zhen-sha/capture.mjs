#!/usr/bin/env node
/**
 * Real Before / After evidence for the Zhen Sha resume prompt (Issue #1570 t2).
 *
 *   before: baseline main 2cbf6dae — no run-save integration; after playing an
 *           ordinary debug duel (three perfect parries, guard broken, four
 *           seconds of game time) and reloading, the page returns to a fresh
 *           duel and `playground:v1:zhen-sha.run` does not exist.
 *   after:  main bcd7b903 (the product tree this task's final head builds; the
 *           zhen-sha resume implementation landed in commit 15069218) — the
 *           same duel is saved under `playground:v1:zhen-sha.run`, and after
 *           reload the opening shows the resume prompt offering 继续上一局 /
 *           重新开始 above the untouched initial scene.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1570-t2-before .plan/plan-1570-t2-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t2-before
 *   git archive bcd7b903f6bd6410578ae674ddbe3f7e601eca49 | tar -x -C .plan/plan-1570-t2-after
 *   npm run screenshots:container -- evidence/plan-1570/t2-zhen-sha/capture.mjs
 *
 * Both trees are built with vite + PWA generation, served by vite preview and
 * rendered by real Chromium at 1440x1000 and 320x640 in the same dark reduced-
 * motion zh-CN UTC environment. Each capture drives the same ordinary duel
 * through its debug seam (perfect parries at ticks 180 / 360 / 540, then 20
 * more ticks to tick 561: 势 3 / 3, guard broken, 4 seconds elapsed), reloads,
 * and screenshots the opening screen before choosing either resume action.
 * Every capture asserts no console / page errors; the After captures also
 * assert that the resume prompt and both buttons are visible, non-overlapping,
 * at least 44px tall, fully inside the viewport and free of horizontal scroll
 * at 320x640.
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

const SCRIPT_NAME = 'evidence/plan-1570/t2-zhen-sha/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1570/t2-zhen-sha';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-1570-t2-before';
const AFTER_ROOT = '.plan/plan-1570-t2-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = 'bcd7b903f6bd6410578ae674ddbe3f7e601eca49';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const DEFAULT_PREVIEW_PORT = 4684;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const REDUCED_MOTION = 'reduce';
const RUN_KEY = 'playground:v1:zhen-sha.run';
const SCENARIO_HASH = '#/games/zhen-sha?debug=1';
const EXPECTED_STEP = 561;
const EXPECTED_SECONDS = 4;
const EXPECTED_MOMENTUM = 3;
const EXPECTED_PERFECTS = 3;
const EXPECTED_SCORE = 900;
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
  const viewPath = join(root, 'src', 'games', 'zhen-sha', 'zhen-sha-view.ts');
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
      source.includes('run-resume') &&
        source.includes('run-discard') &&
        source.includes('run-resume-prompt'),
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

function probeOpening(page) {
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
          const events = Array.isArray(parsed.state?.events) ? parsed.state.events : [];
          saved = {
            version: parsed.version,
            gameId: parsed.gameId,
            mode: parsed.mode ?? null,
            daily: parsed.daily ?? null,
            savedAt: parsed.savedAt ?? null,
            state: {
              engine: {
                status: engine?.status ?? null,
                stepIndex: engine?.stepIndex ?? null,
                elapsedMs:
                  typeof engine?.stepIndex === 'number'
                    ? Math.round((engine.stepIndex * 1000) / 120)
                    : null,
                bossIndex: engine?.bossIndex ?? null,
                phaseIndex: engine?.phaseIndex ?? null,
                moveIndex: engine?.moveIndex ?? null,
                attack: engine?.attack ?? null,
                nextAttackAtStep: engine?.nextAttackAtStep ?? null,
                charging: engine?.charging ?? null,
                momentum: engine?.momentum ?? null,
                perfects: engine?.perfects ?? null,
                hits: engine?.hits ?? null,
                score: engine?.score ?? null,
                breakUntilStep: engine?.breakUntilStep ?? null,
                lastJudgement: engine?.lastJudgement ?? null,
                chartBosses: Array.isArray(engine?.chart?.bosses)
                  ? engine.chart.bosses.length
                  : null,
                pendingInputs: Array.isArray(engine?.pendingInputs)
                  ? engine.pendingInputs.length
                  : null,
              },
              events: events.length,
              eventTypes: [
                ...new Set(
                  events
                    .map((event) => event?.type)
                    .filter((type) => typeof type === 'string'),
                ),
              ],
              lastEvent: events.at(-1) ?? null,
            },
          };
        } catch {
          saved = { corrupt: true };
        }
      }
      const game = document.querySelector('[data-testid="zhen-sha-game"]');
      const momentum = document.querySelector('[data-testid="momentum"]');
      const root = document.documentElement;
      const debugApi = window.__playground;
      let debug = null;
      if (debugApi?.gameId === 'zhen-sha') {
        const state = debugApi.getState();
        debug = {
          step: state.step ?? null,
          elapsedMs: state.elapsedMs ?? null,
          status: state.status ?? null,
          momentum: state.momentum ?? null,
          perfects: state.perfects ?? null,
          hits: state.hits ?? null,
          score: state.score ?? null,
          boss: state.boss ?? null,
          breakTicksLeft: state.breakTicksLeft ?? null,
          seed: state.seed ?? null,
        };
      }
      return {
        status: game?.getAttribute('data-status') ?? null,
        momentumFilled: momentum?.getAttribute('data-filled') ?? null,
        momentumLabel: momentum?.getAttribute('aria-label') ?? null,
        perfects: textOf(document.querySelector('[data-testid="perfects"]')),
        hits: textOf(document.querySelector('[data-testid="hits"]')),
        score: textOf(document.querySelector('[data-testid="score"]')),
        statusText: textOf(document.querySelector('[data-testid="status"]')),
        judgement: textOf(document.querySelector('[data-testid="judgement"]')),
        resumePromptPresent: prompt !== null,
        resumePromptHidden: prompt instanceof HTMLElement ? prompt.hidden : null,
        promptTitle: textOf(document.querySelector('#zhen-sha-resume-title')),
        promptBody: textOf(prompt?.querySelector('.zhen-sha-overlay-body') ?? null),
        runResumePresent: document.querySelector('[data-testid="run-resume"]') !== null,
        runDiscardPresent: document.querySelector('[data-testid="run-discard"]') !== null,
        buttons,
        pairs,
        saved,
        savedRawPresent: raw !== null,
        debug,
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

/** Run the same deterministic ordinary duel in either fixed product tree. */
function playScenario(page) {
  return page.evaluate(() => {
    const api = window.__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Zhen Sha debug API is not available');
    }
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(20);
    const state = api.getState();
    return {
      step: state.step,
      elapsedMs: Math.round(state.elapsedMs),
      status: state.status,
      momentum: state.momentum,
      perfects: state.perfects,
      hits: state.hits,
      score: state.score,
      boss: state.boss,
      breakTicksLeft: state.breakTicksLeft,
      attack: state.attack,
    };
  });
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
        await page.waitForSelector('[data-testid="zhen-sha-game"]');
        await page.waitForFunction(
          () => window.__playground?.gameId === 'zhen-sha',
        );
        const played = await playScenario(page);
        const playedSavedPresent = await page.evaluate(
          (runKey) => window.localStorage.getItem(runKey) !== null,
          RUN_KEY,
        );
        if (phase === 'after') {
          await page.waitForFunction(
            (runKey) => window.localStorage.getItem(runKey) !== null,
            RUN_KEY,
          );
        }
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('[data-testid="zhen-sha-game"]');
        await page.waitForFunction(
          () => window.__playground?.gameId === 'zhen-sha',
        );
        if (phase === 'after') {
          await page.waitForSelector('[data-testid="run-resume-prompt"]');
        }
        await settleCapturePaint(page);
        const savedAfterReload = await page.evaluate(
          (runKey) => window.localStorage.getItem(runKey),
          RUN_KEY,
        );
        // The prompt must leave the stored snapshot untouched and freeze the
        // duel while it waits for a choice.
        await page.waitForTimeout(300);
        const savedWhileWaiting = await page.evaluate(
          (runKey) => window.localStorage.getItem(runKey),
          RUN_KEY,
        );
        const probe = await probeOpening(page);
        const fileName = `${phase}-zhen-sha-resume-${viewport.name}.png`;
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
          'played-before-reload',
          played.step === EXPECTED_STEP &&
            played.status === 'playing' &&
            played.momentum === EXPECTED_MOMENTUM &&
            played.perfects === EXPECTED_PERFECTS &&
            played.hits === 0 &&
            played.score === EXPECTED_SCORE &&
            played.boss?.guard === 'broken' &&
            played.breakTicksLeft > 0 &&
            playedSavedPresent === (phase === 'after'),
          JSON.stringify({ played, playedSavedPresent }),
        );
        assert(
          'reload-prompt-frozen',
          probe.debug !== null &&
            probe.debug.step === 0 &&
            probe.debug.status === 'playing' &&
            probe.debug.momentum === 0 &&
            probe.debug.perfects === 0 &&
            probe.debug.score === 0 &&
            probe.debug.boss?.guard === 'up' &&
            probe.status === 'playing' &&
            probe.momentumFilled === '0' &&
            probe.perfects === '0' &&
            probe.score === '0' &&
            probe.statusText === '进行中',
          JSON.stringify(probe.debug),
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
            probe.promptBody ===
              `上一局已进行 ${EXPECTED_SECONDS} 秒，势 ${EXPECTED_MOMENTUM} / 3。`,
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
          const saved = probe.saved;
          assert(
            'run-save-written',
            saved !== null &&
              saved.corrupt !== true &&
              saved.version === 1 &&
              saved.gameId === 'zhen-sha' &&
              saved.mode === 'normal' &&
              saved.daily === null &&
              saved.state.engine.status === 'playing' &&
              saved.state.engine.stepIndex === EXPECTED_STEP &&
              saved.state.engine.elapsedMs === Math.round((EXPECTED_STEP * 1000) / 120) &&
              saved.state.engine.momentum === EXPECTED_MOMENTUM &&
              saved.state.engine.perfects === EXPECTED_PERFECTS &&
              saved.state.engine.hits === 0 &&
              saved.state.engine.score === EXPECTED_SCORE &&
              saved.state.engine.bossIndex === 0 &&
              saved.state.engine.phaseIndex === 0 &&
              saved.state.engine.breakUntilStep > saved.state.engine.stepIndex &&
              saved.state.engine.lastJudgement === 'perfect' &&
              saved.state.engine.pendingInputs === 0 &&
              saved.state.events > 0 &&
              saved.state.eventTypes.includes('perfect') &&
              saved.state.eventTypes.includes('break'),
            JSON.stringify(saved),
          );
          assert(
            'saved-unchanged-while-waiting',
            savedAfterReload !== null && savedAfterReload === savedWhileWaiting,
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
          playedBeforeReload: { ...played, savedRawPresent: playedSavedPresent },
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
    subtask: 't2',
    title: '补镇煞续玩开局前 Before/After 真实视觉证据与守卫单测',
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
        'load the ordinary debug duel (#/games/zhen-sha?debug=1)',
        'perfect parries at ticks 180, 360 and 540, then advance to tick 561 (4 seconds, 势 3 / 3, guard broken)',
        'reload the page',
        'wait for the opening screen and capture it before choosing resume or discard',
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
