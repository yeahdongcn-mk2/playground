#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1140 (work0-t1): the lobby first screen
 * becomes an arcade-hall opening.
 *
 * Before is current `main` at capture time (`e22d5879`): the hero still
 * reads "一块画布，无限种玩法。", promotes the Vite / TypeScript / Phaser stack and
 * owns a "看看框架能力" jump button. After is the product commit recorded in
 * `capture-report.json`, which renders the arcade copy and keeps zhen-sha as the
 * only primary CTA.
 *
 * Both phases are built and captured in the same fixed Playwright container,
 * with the same scene (`#/`), viewports (1440x1000 and 320x640 at DPR 1), dark
 * colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed
 * clock. Each PNG is a viewport screenshot of the unscrolled first screen, so
 * the Before / After pair only differs by the product build.
 *
 * The capture container cannot run git against this worktree's `.git` file, so
 * prepare the two pinned source trees on the host first:
 *
 *   mkdir -p .plan/plan-1140-before .plan/plan-1140-after
 *   git archive e22d5879fe730a645f54751f886fe5ebd8a0e9d2 | tar -x -C .plan/plan-1140-before
 *   git archive <product-commit> | tar -x -C .plan/plan-1140-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1140/capture.mjs \
 *     --after-commit <product-commit>
 *
 * The script validates each prepared tree for the source markers of its phase,
 * symlinks this checkout's `node_modules`, builds both with the same Vite
 * binary, starts both previews on PREVIEW_PORT / PREVIEW_PORT + 1, captures the
 * four PNGs and writes `capture-report.json`. A failed assertion never leaves a
 * half-written image or report: the outputs are written only after every phase
 * and viewport passed.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { chromium } from '@playwright/test';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
  captureEnvironmentFingerprint,
  formatCaptureEnvironmentFingerprint,
} from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1140/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1140';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4352;
const BEFORE_ROOT = '.plan/plan-1140-before';
const AFTER_ROOT = '.plan/plan-1140-after';
const BEFORE_COMMIT = 'e22d5879fe730a645f54751f886fe5ebd8a0e9d2';
// #1151 landed on main as 977777c2; pin a main commit so a default clone can
// `git archive` it. The pre-merge branch commit has the same product tree but
// is not an origin/main ancestor, so it is not a valid pin.
const PINNED_AFTER_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';
// Aggregate digests of each pinned product tree (src/, index.html, package
// files, vite config, public/, plus the controlled scripts/ build inputs;
// test files excluded). They stop a stale `.plan` extraction from being built
// and recorded under a new commit.
const BEFORE_TREE_SHA256 =
  'acbc4576bce4ecbed0c4848fb6f4f93e8b00b39bc0c4b566c03cc4e112839eb8';
const AFTER_TREE_SHA256 =
  'bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d';
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const SETTLE_MS = 300;
const HERO_TIMEOUT_MS = 20_000;
const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
]);
const RETIRED_HERO_COPY = Object.freeze([
  'Vite',
  'TypeScript',
  'Phaser',
  'Three.js',
  '共享游戏底座',
  '框架能力',
  '框架',
]);
const ARGS = process.argv.slice(2);

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, [CAPTURE_TARGET_IDS.DESKTOP], DEFAULT_PREVIEW_PORT);
}

const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

/** Resolve the After product commit from the flag or the committed report. */
function resolveAfterCommit() {
  let commit = AFTER_COMMIT_ARG;
  if (commit === null) {
    try {
      const previous = JSON.parse(
        readFileSync(join(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME), 'utf8'),
      );
      commit =
        previous !== null &&
        typeof previous === 'object' &&
        typeof previous.afterCommit === 'string'
          ? previous.afterCommit
          : null;
    } catch {
      commit = null;
    }
  }
  check(
    typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit),
    `Pass --after-commit <40-hex sha> or keep a committed ${EVIDENCE_DIR}/${REPORT_NAME}. ` +
      `Received ${JSON.stringify(commit)}.`,
  );
  return commit;
}

const AFTER_COMMIT = resolveAfterCommit();
check(
  AFTER_COMMIT === PINNED_AFTER_COMMIT,
  `--after-commit must equal the pinned After commit ${PINNED_AFTER_COMMIT}; ` +
    `received ${AFTER_COMMIT}.`,
);

/** Point one prepared source tree at this checkout's node_modules. */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === target) {
      return;
    }
    unlinkSync(link);
  } catch {
    // Missing link: create it below.
  }
  symlinkSync(target, link, 'dir');
}

/** Expand one pinned archive when the tree is not prepared yet (host only). */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  let archive;
  try {
    archive = execFileSync('git', ['archive', commit], {
      cwd: REPO_ROOT,
      encoding: 'buffer',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return false;
  }
  return (
    spawnSync('tar', ['-x', '-C', root], {
      input: archive,
      stdio: ['pipe', 'ignore', 'ignore'],
    }).status === 0
  );
}

/** Prepare one source tree and prove it is the phase it claims to be. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  check(
    existsSync(join(root, 'package.json')),
    `${displayRoot(root)} is missing. Prepare it first with ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const tree = computeProductTreeDigest(root);
  check(
    tree.sha256 === expectedTree,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} != ` +
      `expected ${expectedTree}; remove the stale tree and re-extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const hub = readFileSync(join(root, 'src/app/hub.ts'), 'utf8');
  const app = readFileSync(join(root, 'src/app/app.ts'), 'utf8');
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  if (phase === 'before') {
    check(
      hub.includes('SHARED GAME SHELL') && hub.includes('看看框架能力'),
      `before: ${displayRoot(root)} does not carry the retired arcade copy; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
    check(
      !hub.includes('ARCADE OPEN') && !hub.includes('这是流水线做的'),
      `before: ${displayRoot(root)} already carries the arcade opening; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
    check(
      app.includes('Playground Arcade · 共享游戏框架与六款游戏'),
      `before: ${displayRoot(root)} does not carry the retired document title; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
  } else {
    for (const marker of [
      'ARCADE OPEN',
      '街机厅开场',
      '今天这一局',
      '这是流水线做的',
    ]) {
      check(
        hub.includes(marker),
        `after: ${displayRoot(root)} is missing the expected hero marker ` +
          `${JSON.stringify(marker)}; it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      !hub.includes('看看框架能力') && !hub.includes('SHARED GAME SHELL'),
      `after: ${displayRoot(root)} still carries the retired hero copy.`,
    );
    check(
      app.includes('Playground Arcade · 六款游戏，打开就玩') &&
        !index.includes('共享游戏框架与六款游戏'),
      `after: ${displayRoot(root)} does not carry the product document title.`,
    );
  }
  linkSharedDependencies(root);
}

function buildTree(root, label) {
  check(
    existsSync(VITE_ENTRY),
    `Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree first.`,
  );
  console.log(`building ${label}: ${displayRoot(root)}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}

function startPreview(root, port) {
  return spawn(
    process.execPath,
    [
      VITE_ENTRY,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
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

function contextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'UTC',
  };
}

/** The single readiness sequence every screenshot shares. */
async function waitForHero(page) {
  await page.locator('#hero-title').waitFor({
    state: 'visible',
    timeout: HERO_TIMEOUT_MS,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

function rectFullyInViewport(rect, viewport) {
  return (
    rect !== null &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= viewport.width &&
    rect.y + rect.height <= viewport.height
  );
}

/** Read the pixel dimensions from a PNG's IHDR chunk. */
function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function capturePhase(page, phase, viewport, screenshotPath) {
  const assertions = [];
  const record = (name, value) => {
    assertions.push({ name, value });
  };
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto('http://127.0.0.1:' + (phase === 'before' ? BEFORE_PORT : AFTER_PORT) + '/', {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
  await waitForHero(page);

  const state = await page.evaluate(
    ({ retired }) => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (element === null) {
          return null;
        }
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      const hero = document.querySelector('.hero');
      const h1 = document.querySelector('h1');
      const buttons = [...document.querySelectorAll('.hero .button')].map((element) => ({
        testId: element.getAttribute('data-testid'),
        text: (element.textContent ?? '').trim(),
        height: element.getBoundingClientRect().height,
      }));
      return {
        title: document.title,
        h1: h1?.textContent ?? null,
        h1Count: document.querySelectorAll('h1').length,
        heroText: hero?.innerText ?? '',
        primaryCount: document.querySelectorAll('.hero .button--primary').length,
        primaryTestId:
          document
            .querySelector('.hero .button--primary')
            ?.getAttribute('data-testid') ?? null,
        primaryHref:
          document
            .querySelector('.hero .button--primary')
            ?.getAttribute('href') ?? null,
        cta: rect('.hero [data-testid="enter-zhen-sha"]'),
        daily: rect('.hero [data-testid="enter-daily"]'),
        onlineRoom: rect('.hero [data-testid="enter-online-minesweeper"]'),
        blank: rect('.hero [data-testid="enter-blank"]'),
        madeLink: rect('.hero-made a'),
        madeText: (document.querySelector('.hero-made')?.textContent ?? '').trim(),
        heroH1: rect('#hero-title'),
        buttons,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollY: window.scrollY,
        retired,
      };
    },
    { retired: RETIRED_HERO_COPY },
  );

  check(pageErrors.length === 0, `${phase} ${viewport.label}: page errors ${pageErrors}`);
  check(state.scrollY === 0, `${phase} ${viewport.label}: page must start unscrolled`);
  check(state.h1Count === 1, `${phase} ${viewport.label}: expected exactly one h1`);
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${phase} ${viewport.label}: horizontal scroll ${state.scrollWidth} > ${state.clientWidth}`,
  );
  record('no page errors', true);
  record('one h1', state.h1Count);
  record('no horizontal scroll', `${state.scrollWidth} <= ${state.clientWidth} + 1`);
  record('starts unscrolled', state.scrollY === 0);

  if (phase === 'before') {
    check(
      state.heroText.includes('SHARED GAME SHELL') &&
        state.heroText.includes('一块画布') &&
        state.heroText.includes('看看框架能力'),
      `before ${viewport.label}: the retired hero copy is missing`,
    );
    check(
      state.retired.every((word) => state.heroText.includes(word)),
      `before ${viewport.label}: expected the retired stack terminology in the hero`,
    );
    record('retired hero copy present', true);
    record('retired stack terminology present', true);
  } else {
    check(
      state.primaryCount === 1 && state.primaryTestId === 'enter-zhen-sha',
      `after ${viewport.label}: expected exactly one primary CTA, got ` +
        `${state.primaryCount} (${String(state.primaryTestId)})`,
    );
    check(
      state.primaryHref === '#/games/zhen-sha',
      `after ${viewport.label}: primary CTA href is ${String(state.primaryHref)}`,
    );
    check(
      state.daily !== null,
      `after ${viewport.label}: the daily entry is missing`,
    );
    check(
      state.onlineRoom !== null,
      `after ${viewport.label}: the online room entry is missing`,
    );
    check(
      state.blank !== null,
      `after ${viewport.label}: the blank-canvas entry is missing`,
    );
    check(
      state.heroText.includes('六款游戏') && state.heroText.includes('今天这一局'),
      `after ${viewport.label}: the arcade copy is missing`,
    );
    for (const word of state.retired) {
      check(
        !state.heroText.includes(word),
        `after ${viewport.label}: hero copy still mentions ${word}`,
      );
    }
    check(
      state.title.includes('Playground Arcade') && !state.title.includes('框架'),
      `after ${viewport.label}: document title is ${JSON.stringify(state.title)}`,
    );
    check(
      state.madeText.includes('这是流水线做的'),
      `after ${viewport.label}: the pipeline credit line is missing`,
    );
    check(
      rectFullyInViewport(state.cta, viewport),
      `after ${viewport.label}: the primary CTA is not fully on the first screen ` +
        `(${JSON.stringify(state.cta)})`,
    );
    check(
      (state.cta?.height ?? 0) >= 44,
      `after ${viewport.label}: the primary CTA is only ${state.cta?.height}px tall`,
    );
    for (const button of state.buttons) {
      check(
        button.height >= 44,
        `after ${viewport.label}: CTA ${button.testId ?? button.text} is only ` +
          `${button.height}px tall`,
      );
    }
    record('single primary CTA', String(state.primaryTestId));
    record('primary CTA href', String(state.primaryHref));
    record('daily entry present', true);
    record('online room entry present', true);
    record('blank canvas entry present', true);
    record(
      'primary CTA fully on first screen',
      JSON.stringify(state.cta),
    );
    record('primary CTA height', state.cta?.height ?? null);
    record(
      'all hero CTA heights',
      state.buttons.map((button) => `${button.testId ?? button.text}:${button.height}`),
    );
    record('no retired stack terminology', true);
    record('document title', state.title);
    record('pipeline credit line', state.madeText);
  }

  const buffer = await page.screenshot({ path: screenshotPath, type: 'png' });
  const png = pngSize(buffer);
  check(
    png.width === viewport.width && png.height === viewport.height,
    `${phase} ${viewport.label}: PNG is ${png.width}x${png.height}`,
  );
  record('PNG dimensions', `${png.width}x${png.height}`);

  const fileName = screenshotPath.split(/[\\/]/).pop()?.replace(/\.tmp$/, '') ?? '';
  return {
    file: `${EVIDENCE_DIR}/${fileName}`,
    phase,
    viewport: viewport.label,
    sha256: sha256(buffer),
    png,
    assertions,
    state: {
      title: state.title,
      h1: state.h1,
      heroText: state.heroText,
      primaryCount: state.primaryCount,
      primaryTestId: state.primaryTestId,
      primaryHref: state.primaryHref,
      cta: state.cta,
      daily: state.daily,
      onlineRoom: state.onlineRoom,
      blank: state.blank,
      madeText: state.madeText,
      buttons: state.buttons,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
      scrollY: state.scrollY,
    },
  };
}

async function run() {
  const evidenceDir = join(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });

  const beforeRoot = join(REPO_ROOT, BEFORE_ROOT);
  const afterRoot = join(REPO_ROOT, AFTER_ROOT);
  prepareRoot(beforeRoot, 'before');
  prepareRoot(afterRoot, 'after');
  buildTree(beforeRoot, `Before ${BEFORE_COMMIT.slice(0, 8)}`);
  buildTree(afterRoot, `After ${AFTER_COMMIT.slice(0, 8)}`);

  const beforeServer = startPreview(beforeRoot, BEFORE_PORT);
  const afterServer = startPreview(afterRoot, AFTER_PORT);
  let browser = null;
  const captures = [];
  const temporary = [];

  try {
    await waitForPreviewServer(beforeServer, {
      origin: `http://127.0.0.1:${BEFORE_PORT}/`,
      port: BEFORE_PORT,
    });
    await waitForPreviewServer(afterServer, {
      origin: `http://127.0.0.1:${AFTER_PORT}/`,
      port: AFTER_PORT,
    });
    browser = await chromium.launch();

    const fingerprint = captureEnvironmentFingerprint({
      target: CAPTURE_TARGET_IDS.DESKTOP,
      run: { browserVersion: browser.version() },
    });
    console.log(formatCaptureEnvironmentFingerprint(fingerprint));

    for (const phase of ['before', 'after']) {
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext(contextOptions(viewport));
        try {
          const page = await context.newPage();
          const name = `${phase}-hero-${viewport.label}.png`;
          const screenshotPath = join(evidenceDir, name);
          const partialPath = `${screenshotPath}.tmp`;
          temporary.push(partialPath);
          const capture = await capturePhase(page, phase, viewport, partialPath);
          renameSync(partialPath, screenshotPath);
          temporary.pop();
          captures.push(capture);
          console.log(`captured ${name} (${capture.sha256.slice(0, 12)})`);
        } finally {
          await context.close();
        }
      }
    }

    for (const capture of captures) {
      check(
        existsSync(join(REPO_ROOT, capture.file)),
        `missing screenshot ${capture.file}`,
      );
    }

    const report = {
      script: SCRIPT_NAME,
      issue: 1140,
      scene: '#/',
      beforeCommit: BEFORE_COMMIT,
      afterCommit: AFTER_COMMIT,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      fixedClock: FIXED_CLOCK,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      captures,
    };
    const reportPath = join(evidenceDir, REPORT_NAME);
    const reportPartial = `${reportPath}.tmp`;
    temporary.push(reportPartial);
    writeFileSync(reportPartial, `${JSON.stringify(report, null, 2)}\n`);
    renameSync(reportPartial, reportPath);
    temporary.pop();
    console.log(`capture report: ${EVIDENCE_DIR}/${REPORT_NAME}`);
  } finally {
    for (const path of temporary) {
      try {
        unlinkSync(path);
      } catch {
        // Already renamed or never written.
      }
    }
    if (browser !== null) {
      await browser.close();
    }
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

await run();
