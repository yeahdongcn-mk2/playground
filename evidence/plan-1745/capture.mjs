#!/usr/bin/env node
/**
 * Before / After visual evidence for the 2048 hub card controls copy
 * (Issue #1745).
 *
 * Before: baseline main, whose 2048 card lists only direction, touch and R.
 * After:  the product commit, whose 2048 card also lists Space / Enter
 *         start / resume and P / Esc pause / resume.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of `src/games/2048/index.ts` before any Vite build runs. The same hub
 * scene is rendered by real Chromium in the fixed Playwright container at
 * desktop 1440x1000 (DPR 1) and phone 320x640 (DPR 2), dark theme, reduced
 * motion, zh-CN, after scrolling the 2048 card to the same top offset.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1745-before .plan/plan-1745-after
 *   git archive <before> | tar -x -C .plan/plan-1745-before
 *   git archive <after> | tar -x -C .plan/plan-1745-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1745/capture.mjs
 */
import { spawn, execFileSync } from 'node:child_process';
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
import { join, relative, resolve, sep } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1745/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1745';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4698;
const TEMP_DIR = '.plan/plan-1745-captures';
const BEFORE_ROOT = '.plan/plan-1745-before';
const AFTER_ROOT = '.plan/plan-1745-after';
const BEFORE_COMMIT = '29300ba8bb822916e6c3936f66427b6db3882e20';
const AFTER_COMMIT = 'e4678f2b45ba92b1732444b2c28899794e6312ac';
const BEFORE_INDEX_SHA256 =
  'f989b5ce4f95299b4c799f0f758361e55a20dbf42b3ff3b3f751ab0e1de8aeed';
const AFTER_INDEX_SHA256 =
  '6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f';
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const HUB_HASH = '#/';
const CARD_TOP_OFFSET = 96;
const BASE_COPY = '方向键 / WASD 滑动 · 触屏在棋盘上滑动';
const OLD_CONTROLS = `${BASE_COPY} · R 开始 / 重新开始`;
const NEW_CONTROLS = `${BASE_COPY} · Space / Enter 开始 / 继续 · P / Esc 暂停 / 继续 · R 开始 / 重新开始`;
const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const AFTER_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const BEFORE_PORT = AFTER_PORT + 1;
if (BEFORE_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${AFTER_PORT} leaves no free port for the Before preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(CAPTURE_REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(CAPTURE_REPO_ROOT, root);
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  if (existsSync(link)) {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink()) {
      if (readlinkSync(link) === NODE_MODULES) {
        return;
      }
      unlinkSync(link);
    } else {
      check(
        false,
        `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
          'checkout dependency link; remove it and re-run (do not copy node_modules).',
      );
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareTree(root, phase, expectedCommit) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}`,
    );
  }
  const indexPath = join(absolute, 'src', 'games', '2048', 'index.ts');
  check(existsSync(indexPath), `${phase} tree is missing ${indexPath}`);
  const indexSha256 = sha256File(indexPath);
  const expectedSha256 =
    phase === 'before' ? BEFORE_INDEX_SHA256 : AFTER_INDEX_SHA256;
  check(
    indexSha256 === expectedSha256,
    `${phase} tree ${root} has 2048/index.ts sha256 ${indexSha256}; ` +
      `expected ${expectedSha256} for ${expectedCommit}. Refusing to capture a drifted tree.`,
  );
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, indexSha256 };
}

function buildTree(tree, phase) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.commit.slice(0, 8)}): ${tree.root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: tree.absolute,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    [join(tree.absolute, 'scripts', 'generate-pwa.mjs')],
    {
      cwd: tree.absolute,
      stdio: 'inherit',
    },
  );
}

function startPreview(tree, port) {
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
    { cwd: tree.absolute, stdio: ['ignore', 'ignore', 'pipe'] },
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

function pngHeader(buffer) {
  const signature = buffer.subarray(0, 8).toString('hex');
  check(signature === '89504e470d0a1a0a', 'capture did not produce a PNG');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function hubState() {
  const card = document.querySelector('[data-testid="game-card-2048"]');
  const genre = card?.querySelector('.game-card-genre');
  const rect = card?.getBoundingClientRect();
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
    cardHref: card?.getAttribute('href') ?? null,
    cardGenre: (genre?.textContent ?? '').trim(),
    cardText: (card?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    cardRect: rect
      ? {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        }
      : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    overflow,
  };
}

function checkHubState(phase, state, errors) {
  check(state.cardHref === '#/games/2048', `${phase}: unexpected card href`);
  check(state.cardRect !== null, `${phase}: 2048 hub card is missing`);
  check(
    state.cardRect.width > 0 && state.cardRect.height > 0,
    `${phase}: 2048 hub card is not visible`,
  );
  check(
    state.cardRect.top >= 0 &&
      state.cardRect.bottom <= state.viewport.height + 1,
    `${phase}: 2048 hub card is clipped by the viewport ` +
      `(top ${state.cardRect.top}, bottom ${state.cardRect.bottom}, viewport ${state.viewport.height})`,
  );
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}: page reported errors: ${errors.join('; ')}`,
  );
  const expectedGenre = `益智 · 数字 · ${phase === 'before' ? OLD_CONTROLS : NEW_CONTROLS}`;
  check(
    state.cardGenre === expectedGenre,
    `${phase}: unexpected card controls copy ${JSON.stringify(state.cardGenre)}`,
  );
  if (phase === 'before') {
    check(
      !state.cardText.includes('Space / Enter') &&
        !state.cardText.includes('P / Esc'),
      'before: baseline card should not mention Space / Enter or P / Esc yet',
    );
    return;
  }
  for (const copy of [
    '方向键 / WASD 滑动',
    'Space / Enter 开始 / 继续',
    'P / Esc 暂停 / 继续',
    'R 开始 / 重新开始',
  ]) {
    check(
      state.cardText.includes(copy),
      `after: card copy is missing ${JSON.stringify(copy)}`,
    );
  }
}

async function captureViewport(browser, origin, phase, viewport, records) {
  const context =
    viewport.kind === 'desktop'
      ? await createDesktopContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 1,
          colorScheme: COLOR_SCHEME,
          reducedMotion: REDUCED_MOTION,
          locale: LOCALE,
          timezoneId: TIMEZONE,
        })
      : await createMobileContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          screen: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
          colorScheme: COLOR_SCHEME,
          reducedMotion: REDUCED_MOTION,
          locale: LOCALE,
          timezoneId: TIMEZONE,
        });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  try {
    await page.goto(`${origin}/${HUB_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1');
    await page.waitForSelector('[data-testid="game-card-2048"]');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate((topOffset) => {
      const card = document.querySelector('[data-testid="game-card-2048"]');
      if (card === null) {
        return;
      }
      const rect = card.getBoundingClientRect();
      window.scrollTo(0, Math.max(0, rect.top + window.scrollY - topOffset));
    }, CARD_TOP_OFFSET);
    await settleCapturePaint(page);
    const state = await page.evaluate(hubState);
    checkHubState(phase, state, errors);
    const name = `${phase}-hub-2048-card-${viewport.name}.png`;
    await captureScreenshot(page, name, {
      engine: ENGINE,
      fullPage: false,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    const tempPath = join(CAPTURE_REPO_ROOT, TEMP_DIR, name);
    const buffer = readFileSync(tempPath);
    const png = pngHeader(buffer);
    const dpr = viewport.kind === 'desktop' ? 1 : 2;
    check(
      png.width === viewport.width * dpr &&
        png.height === viewport.height * dpr,
      `${phase}/${viewport.name}: unexpected PNG size ${png.width}x${png.height}`,
    );
    records.push({
      name,
      phase,
      viewport: viewport.name,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr,
      png,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      state,
      assertions: {
        cardVisible:
          state.cardRect !== null &&
          state.cardRect.width > 0 &&
          state.cardRect.height > 0,
        cardFullyInViewport:
          state.cardRect !== null &&
          state.cardRect.top >= 0 &&
          state.cardRect.bottom <= state.viewport.height + 1,
        controlsBefore: phase === 'before',
        controlsAfter: phase === 'after',
        noHorizontalOverflow:
          state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
        pageErrors: errors.length,
      },
    });
  } finally {
    await context.close();
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
  }),
  Object.freeze({
    kind: 'mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
  }),
]);
const beforeTree = prepareTree(BEFORE_ROOT, 'before', BEFORE_COMMIT);
const afterTree = prepareTree(AFTER_ROOT, 'after', AFTER_COMMIT);
buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

mkdirSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
let beforeServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(beforeTree, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, BEFORE_ORIGIN, 'before', viewport, records);
  }
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterTree, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, AFTER_ORIGIN, 'after', viewport, records);
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    title: '2048 hub card controls copy Before / After evidence (Issue #1745)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        indexSha256: beforeTree.indexSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        indexSha256: afterTree.indexSha256,
      },
    },
    captureCommand:
      'npm run screenshots:container -- evidence/plan-1745/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    page: HUB_HASH,
    cardTopOffset: CARD_TOP_OFFSET,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS,
    expectedCardGenre: {
      before: `益智 · 数字 · ${OLD_CONTROLS}`,
      after: `益智 · 数字 · ${NEW_CONTROLS}`,
    },
    records,
  };

  const evidenceDir = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  const reportPath = join(evidenceDir, REPORT_NAME);
  const reportTempPath = `${reportPath}.tmp`;
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const record of records) {
    renameSync(
      join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name),
      join(evidenceDir, record.name),
    );
  }
  renameSync(reportTempPath, reportPath);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      try {
        unlinkSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name));
      } catch {
        // The temporary screenshot may already be gone.
      }
    }
    try {
      unlinkSync(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, `${REPORT_NAME}.tmp`));
    } catch {
      // The report temp was never written or was already published.
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
