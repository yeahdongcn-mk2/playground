#!/usr/bin/env node
/**
 * Before / After visual evidence for the minesweeper keyboard help panels
 * (Issue #1689 / PR #1731 review fixes).
 *
 * Before: baseline main 9bcfbf19 (the minesweeper view has no keyboard
 *         shortcut panel and no keyboard-help legends).
 * After:  main-reachable baseline 9bcfbf19 plus the in-repo patch
 *         evidence/plan-1689/fix-0/after-product.patch reconstructs the
 *         historical product commit 2db2d810 (keyboard navigation, native
 *         cell button activation and the shared keyboard legend in the three
 *         side panels). Historical commits are provenance only.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of `src/games/minesweeper/view.ts` before any Vite build runs. The
 * same deterministic ready scene (`?debug=1&mines=...`) is rendered by real
 * Chromium in the fixed Playwright container at desktop 1440x1000 (DPR 1)
 * and Pixel 7 touch 412x839 (DPR 2.625), dark theme, reduced motion, zh-CN.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1689-fix-0-before .plan/plan-1689-fix-0-after
 *   git archive 9bcfbf19 | tar -x -C .plan/plan-1689-fix-0-before
 *   git archive 9bcfbf19 | tar -x -C .plan/plan-1689-fix-0-after
 *   git apply --unidiff-zero --directory=.plan/plan-1689-fix-0-after evidence/plan-1689/fix-0/after-product.patch
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1689/fix-0/capture.mjs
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
import { CAPTURE_REPO_ROOT } from '../../../scripts/lib/capture-env.mjs';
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
  createTouchMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1689/fix-0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1689/fix-0';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4689;
const TEMP_DIR = '.plan/plan-1689-fix-0-captures';
const BEFORE_ROOT = '.plan/plan-1689-fix-0-before';
const AFTER_ROOT = '.plan/plan-1689-fix-0-after';
const BEFORE_COMMIT = '9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25';
const AFTER_COMMIT = '9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25';
const AFTER_PATCH = 'evidence/plan-1689/fix-0/after-product.patch';
const BEFORE_VIEW_SHA256 =
  '07bb6af9283d7544093969dc3c6bde434b977810ec568984ad02f67f0b2d0eca';
const AFTER_VIEW_SHA256 =
  'b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de';
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const MINESWEEPER_HASH = `#/games/minesweeper?${new URLSearchParams({
  debug: '1',
  mines: [
    '0,0',
    '0,1',
    '0,2',
    '1,0',
    '1,1',
    '1,2',
    '2,0',
    '2,1',
    '2,2',
    '0,3',
  ].join(';'),
}).toString()}`;
const LEGEND_IDS = Object.freeze([
  'keyboard-help-controls',
  'keyboard-help-difficulty',
  'keyboard-help-scores',
]);
const EXPECTED_AFTER_LEGENDS = Object.freeze([
  {
    id: 'keyboard-help-controls',
    panel: '.minesweeper-panel .panel-card',
  },
  { id: 'keyboard-help-difficulty', panel: '.minesweeper-difficulty' },
  { id: 'keyboard-help-scores', panel: '[data-testid="scores-panel"]' },
]);
const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE_TOUCH,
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

function prepareTree(root, phase, expectedCommit, patch = null) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}` +
        (patch === null
          ? ''
          : `\n  git apply --unidiff-zero --directory=${root} ${patch}`),
    );
  }
  const viewPath = join(absolute, 'src', 'games', 'minesweeper', 'view.ts');
  check(existsSync(viewPath), `${phase} tree is missing ${viewPath}`);
  const viewSha256 = sha256File(viewPath);
  const expectedSha256 =
    phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256;
  check(
    viewSha256 === expectedSha256,
    `${phase} tree ${root} has minesweeper view.ts sha256 ${viewSha256}; ` +
      `expected ${expectedSha256} for ${expectedCommit}. Refusing to capture a drifted tree.`,
  );
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, viewSha256 };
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
  execFileSync(process.execPath, [join(tree.absolute, 'scripts', 'generate-pwa.mjs')], {
    cwd: tree.absolute,
    stdio: 'inherit',
  });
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

function legendState() {
  const legends = [...document.querySelectorAll('[data-testid^="keyboard-help-"]')]
    .map((element) => {
      const id = element.getAttribute('data-testid') ?? '';
      const keys = [...element.querySelectorAll('kbd')].map(
        (key) => key.textContent ?? '',
      );
      const rect = element.getBoundingClientRect();
      return {
        id,
        text: element.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        keys,
        visible: rect.width > 0 && rect.height > 0,
      };
    });
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    legends,
    overflow,
    status: document.querySelector('[data-testid="status"]')?.textContent ?? '',
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
  };
}

function checkLegendState(phase, state, errors) {
  const legendIds = state.legends.map((legend) => legend.id);
  check(
    state.status.includes('待开始'),
    `${phase}: expected ready status, got ${JSON.stringify(state.status)}`,
  );
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}: page reported errors: ${errors.join('; ')}`,
  );
  for (const legend of state.legends) {
    check(legend.visible, `${phase}: legend ${legend.id} is not visible`);
  }
  if (phase === 'before') {
    check(
      legendIds.length === 0,
      `before: expected no keyboard help legend, got ${legendIds.join(', ')}`,
    );
    return;
  }
  check(
    JSON.stringify(legendIds) === JSON.stringify([...LEGEND_IDS]),
    `after: expected legends ${LEGEND_IDS.join(', ')}, got ${legendIds.join(', ')}`,
  );
  for (const legend of state.legends) {
    check(
      legend.text.includes('棋盘焦点上移') &&
        legend.text.includes('翻开当前格') &&
        legend.text.includes('切换插旗'),
      `after: legend ${legend.id} is missing shared keyboard actions: ${legend.text}`,
    );
    check(
      ['↑', '↓', '←', '→', 'Enter', '空格', 'F'].every((key) =>
        legend.keys.includes(key),
      ),
      `after: legend ${legend.id} is missing key glyphs: ${legend.keys.join(', ')}`,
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
      : await createTouchMobileContext(browser, {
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
    await page.goto(`${origin}/${MINESWEEPER_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.locator('[data-cell]').first().waitFor();
    await page.getByTestId('status').filter({ hasText: '待开始' }).waitFor();
    await settleCapturePaint(page);
    const state = await page.evaluate(legendState);
    checkLegendState(phase, state, errors);
    const name = `${phase}-minesweeper-keyboard-help-${viewport.name}.png`;
    await captureScreenshot(page, name, {
      engine: ENGINE,
      fullPage: true,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    const tempPath = join(CAPTURE_REPO_ROOT, TEMP_DIR, name);
    const buffer = readFileSync(tempPath);
    const png = pngHeader(buffer);
    records.push({
      name,
      phase,
      viewport: viewport.name,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr: viewport.kind === 'desktop' ? 1 : 2.625,
      png,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      state,
      assertions: {
        statusReady: state.status.includes('待开始'),
        noHorizontalOverflow:
          state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
        legendCount: state.legends.length,
        pageErrors: errors.length,
      },
    });
  } finally {
    await context.close();
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({ kind: 'desktop', name: 'desktop-1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ kind: 'touch-mobile', name: 'mobile-pixel7', width: 412, height: 839 }),
]);
const beforeTree = prepareTree(BEFORE_ROOT, 'before', BEFORE_COMMIT);
const afterTree = prepareTree(AFTER_ROOT, 'after', AFTER_COMMIT, AFTER_PATCH);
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
    title:
      'Minesweeper keyboard help panels Before / After evidence (Issue #1689 / PR #1731)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterPatch: AFTER_PATCH,
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        viewSha256: beforeTree.viewSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: afterTree.viewSha256,
      },
    },
    captureCommand:
      'npm run screenshots:container -- evidence/plan-1689/fix-0/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    page: MINESWEEPER_HASH,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS,
    legends: EXPECTED_AFTER_LEGENDS,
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
