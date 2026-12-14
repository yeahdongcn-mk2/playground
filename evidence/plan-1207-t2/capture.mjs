#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1207 subtask t2: the 2D engine
 * identity and UI copy switch from Phaser to the self-built Canvas 2D runtime.
 *
 * The same two scenes are captured from two pinned product trees:
 *
 *   before: main 2bd16a4c368359e495341df91aac631a1ffec1f6, where the five 2D
 *           registrations still use `engine: 'phaser'`, the lobby cards show
 *           "Phaser 4", and the shell footer / about page describe Phaser;
 *   after:  this ticket's product commit, which switches the GameEngine union,
 *           the five registrations, the lobby label, footer, about page and the
 *           four 2D eyebrows to Canvas 2D without touching the DOM games.
 *
 * Both trees are expanded from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` points
 * outside the container mount:
 *
 *   mkdir -p .plan/plan-1207-t2-before .plan/plan-1207-t2-after
 *   git archive 2bd16a4c368359e495341df91aac631a1ffec1f6 | tar -x -C .plan/plan-1207-t2-before
 *   git archive 8f45d28046bab03dc88670dd8683d0d7c29ae563 | tar -x -C .plan/plan-1207-t2-after
 *   npm run screenshots:container -- evidence/plan-1207-t2/capture.mjs
 *
 * Each phase is built independently with Vite inside the container and served
 * on its own preview port. The scenarios are `#/` (lobby game-card engine
 * labels plus the shell header and footer) and `#/about` (the about page copy
 * plus the shell header and footer), in the dark theme with reduced motion,
 * locale zh-CN, UTC, a fixed clock and full-page viewport screenshots at
 * 1440x1000 and 320x640 (DPR 1). Before each capture the script verifies the
 * source markers, the labels and copy for that phase, the absence of page
 * errors, horizontal overflow and scroll position, then records PNG dimensions
 * and sha256 in `capture-report.json`.
 */
import { spawn, spawnSync } from 'node:child_process';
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
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1207-t2/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1207-t2';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4494;
const BEFORE_ROOT = '.plan/plan-1207-t2-before';
const AFTER_ROOT = '.plan/plan-1207-t2-after';
const BEFORE_COMMIT = '2bd16a4c368359e495341df91aac631a1ffec1f6';
const AFTER_COMMIT = '8f45d28046bab03dc88670dd8683d0d7c29ae563';
const BEFORE_TREE_SHA256 =
  'f3f888fabc72a359e00f49e16553f92db5da9a80fb03dffb07938f682b54df68';
const AFTER_TREE_SHA256 =
  '75303e153bbf855504db6dbf7530f0bde7a767f82f44273bf4f4aeb4d4a8007a';
const TREE_FILE_COUNT = 147;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const SETTLE_MS = 300;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
]);
const CANVAS2D_GAME_IDS = ['2048', 'blank', 'breakout', 'snake', 'tetris'];
const DOM_GAME_IDS = ['minesweeper', 'zhen-sha'];
const ROUTES = Object.freeze([
  { name: 'hub', hash: '#/', wait: '.hub' },
  { name: 'about', hash: '#/about', wait: '[data-testid="about-page"]' },
]);
const DECLARED_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      'use the default port or a value below 65535.',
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

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function readSource(root, file) {
  return readFileSync(join(root, file), 'utf8');
}

/** Point one prepared source tree at this checkout's shared node_modules. */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === NODE_MODULES) {
      return;
    }
    check(
      !stats.isDirectory() || stats.isSymbolicLink(),
      `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
        'checkout dependency link; remove it and re-run (do not copy node_modules).',
    );
    unlinkSync(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes('is a real directory')) {
      throw error;
    }
    // Missing link or stale symlink: create the shared link below.
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function assertPhaseMarkers(root, phase) {
  const game = stripComments(readSource(root, 'src/core/game.ts'));
  const hub = stripComments(readSource(root, 'src/app/hub.ts'));
  const app = stripComments(readSource(root, 'src/app/app.ts'));
  const about = stripComments(readSource(root, 'src/app/about-page.ts'));

  if (phase === 'before') {
    check(
      game.includes("'phaser'") && !game.includes("'canvas2d'"),
      `${phase}: ${displayRoot(root)} GameEngine is not the Phaser union.`,
    );
    check(
      hub.includes("return 'Phaser 4'") && !hub.includes("return 'Canvas 2D'"),
      `${phase}: ${displayRoot(root)} hub engineLabel is not the Phaser label.`,
    );
    check(
      app.includes('Vite 8 · TypeScript 7 · Phaser 4'),
      `${phase}: ${displayRoot(root)} footer is not the Phaser footer.`,
    );
    check(
      about.includes('Phaser 游戏的 update 循环') && about.includes('2D 可用 Phaser'),
      `${phase}: ${displayRoot(root)} about page is not the Phaser copy.`,
    );
    for (const id of CANVAS2D_GAME_IDS) {
      const index = stripComments(readSource(root, `src/games/${id}/index.ts`));
      check(
        index.includes("engine: 'phaser'"),
        `${phase}: ${displayRoot(root)} src/games/${id}/index.ts is not Phaser.`,
      );
    }
    return;
  }

  check(
    game.includes("export type GameEngine = 'canvas2d' | 'three' | 'dom';"),
    `${phase}: ${displayRoot(root)} GameEngine is not the Canvas 2D union.`,
  );
  check(
    hub.includes("case 'canvas2d':") && hub.includes("return 'Canvas 2D';"),
    `${phase}: ${displayRoot(root)} hub engineLabel is not Canvas 2D.`,
  );
  check(
    app.includes('Vite 8 · TypeScript 7 · Canvas 2D'),
    `${phase}: ${displayRoot(root)} footer is not the Canvas 2D footer.`,
  );
  check(
    !/Phaser/i.test(app),
    `${phase}: ${displayRoot(root)} app.ts still mentions Phaser.`,
  );
  check(
    about.includes('自研 Canvas 2D 运行时') &&
      about.includes('2D 使用自研 Canvas 2D 运行时或原生 DOM') &&
      !/Phaser/i.test(about),
    `${phase}: ${displayRoot(root)} about page is not the Canvas 2D copy.`,
  );
  for (const id of CANVAS2D_GAME_IDS) {
    const index = stripComments(readSource(root, `src/games/${id}/index.ts`));
    check(
      index.includes("engine: 'canvas2d'"),
      `${phase}: ${displayRoot(root)} src/games/${id}/index.ts is not Canvas 2D.`,
    );
  }
  for (const id of DOM_GAME_IDS) {
    const index = stripComments(readSource(root, `src/games/${id}/index.ts`));
    check(
      index.includes("engine: 'dom'"),
      `${phase}: ${displayRoot(root)} src/games/${id}/index.ts is not DOM.`,
    );
  }
  const eyebrows = {
    'src/games/2048/view.ts': '2D · 益智 · Canvas 2D',
    'src/games/breakout/view.ts': '2D · 街机 · Canvas 2D',
    'src/games/snake/snake-view.ts': '2D · 街机 · Canvas 2D',
    'src/games/tetris/tetris-view.ts': '2D · 街机 · Canvas 2D',
  };
  for (const [file, eyebrow] of Object.entries(eyebrows)) {
    const source = readSource(root, file);
    check(
      source.includes(eyebrow) && !/Phaser/i.test(source),
      `${phase}: ${displayRoot(root)} ${file} eyebrow is not "${eyebrow}".`,
    );
  }
}

/** Validate one prepared tree against its pinned product commit and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}\n` +
      `  git archive ${commit} | tar -x -C ${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}`,
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === TREE_FILE_COUNT,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${TREE_FILE_COUNT} files); ` +
      `remove the stale tree and re-extract "git archive ${commit} | tar -x -C ` +
      `${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}".`,
  );
  assertPhaseMarkers(root, phase);
  return { commit, sha256: tree.sha256, fileCount: actualCount };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  check(built.status === 0, `${label} vite build failed with status ${String(built.status)}.`);
  const pwa = spawnSync(process.execPath, [join(root, 'scripts', 'generate-pwa.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  check(pwa.status === 0, `${label} PWA generation failed with status ${String(pwa.status)}.`);
}

function startPreview(root, port) {
  let stderr = '';
  const child = spawn(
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
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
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

function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function createContextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
}

function readPageState(page, route) {
  return page.evaluate((scene) => {
    const text = (element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const labels = {};
    for (const id of [
      '2048',
      'blank',
      'breakout',
      'snake',
      'tetris',
      'minesweeper',
      'zhen-sha',
    ]) {
      labels[id] = text(
        document.querySelector(`[data-testid="game-card-${id}"] .game-card-engine`),
      );
    }
    const pageWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
    );
    const viewWidth = Math.max(
      document.documentElement.clientWidth,
      document.body.clientWidth,
    );
    return {
      hash: window.location.hash,
      title: document.title,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      scrollWidth: pageWidth,
      clientWidth: viewWidth,
      header: text(document.querySelector('.site-header')),
      footer: text(document.querySelector('.site-footer')),
      labels,
      aboutFeatures:
        scene === 'about'
          ? text(document.querySelector('[data-testid="about-features"]'))
          : null,
      aboutPage:
        scene === 'about'
          ? text(document.querySelector('[data-testid="about-page"]'))
          : null,
    };
  }, route.name);
}

async function captureScene(browser, root, port, phase, route, viewport) {
  const origin = `http://127.0.0.1:${String(port)}`;
  const context = await createDesktopContext(browser, createContextOptions(viewport));
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

    await page.clock.install({ time: new Date(FIXED_CLOCK) });
    await page.goto(`${origin}/${route.hash}`, {
      waitUntil: 'networkidle',
      timeout: 30_000,
    });
    await page.waitForSelector(route.wait, { timeout: 20_000 });
    if (route.name === 'about') {
      await page.locator('#about-title').waitFor({ state: 'visible', timeout: 20_000 });
    } else {
      await page.locator('.game-card-engine').first().waitFor({
        state: 'visible',
        timeout: 20_000,
      });
    }
    await page.evaluate(() => document.fonts.ready);
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.evaluate(() => window.scrollTo(0, 0));
    await settleCapturePaint(page);
    await page.waitForTimeout(SETTLE_MS);

    const state = await readPageState(page, route);
    const where = `${phase} ${route.name} ${viewport.name}`;
    check(errors.length === 0, `${where}: page errors ${errors.join(' | ')}`);
    check(state.hash === route.hash, `${where}: hash is ${JSON.stringify(state.hash)}`);
    check(
      state.title.includes('Playground Arcade'),
      `${where}: document title is ${JSON.stringify(state.title)}`,
    );
    check(
      state.scrollWidth <= state.clientWidth + 1,
      `${where}: horizontal scroll ${state.scrollWidth} > ${state.clientWidth}`,
    );
    check(state.scrollY === 0, `${where}: expected page top, scrollY=${state.scrollY}`);
    check(
      state.viewport.width === viewport.width && state.viewport.height === viewport.height,
      `${where}: viewport is ${state.viewport.width}x${state.viewport.height}`,
    );
    check(!/Phaser/i.test(state.header), `${where}: header still mentions Phaser`);

    if (route.name === 'hub') {
      for (const id of DOM_GAME_IDS) {
        check(
          state.labels[id] === 'DOM / Canvas',
          `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
        );
      }
    }

    if (phase === 'before') {
      if (route.name === 'hub') {
        for (const id of CANVAS2D_GAME_IDS) {
          check(
            state.labels[id] === 'Phaser 4',
            `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
          );
        }
      }
      check(
        state.footer.includes('Phaser 4'),
        `${where}: footer does not carry the Phaser label: ${state.footer}`,
      );
      if (route.name === 'about') {
        check(
          state.aboutFeatures.includes('Phaser 游戏的 update 循环') &&
            state.aboutFeatures.includes('2D 可用 Phaser'),
          `${where}: about features do not carry the Phaser copy`,
        );
      }
    } else {
      if (route.name === 'hub') {
        for (const id of CANVAS2D_GAME_IDS) {
          check(
            state.labels[id] === 'Canvas 2D',
            `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
          );
        }
      }
      check(
        state.footer.includes('Canvas 2D') && !/Phaser/i.test(state.footer),
        `${where}: footer is not the Canvas 2D footer: ${state.footer}`,
      );
      if (route.name === 'about') {
        check(
          state.aboutPage.includes('自研 Canvas 2D 运行时') &&
            !/Phaser/i.test(state.aboutPage),
          `${where}: about page is not the Canvas 2D copy`,
        );
      }
    }

    const file = `${phase}-${route.name}-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      fullPage: true,
      stable: true,
    });
    const path = resolve(REPO_ROOT, EVIDENCE_DIR, file);
    const bytes = readFileSync(path);
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height >= viewport.height,
      `${where}: PNG is ${size.width}x${size.height}, expected width ${viewport.width} ` +
        `and height >= ${viewport.height}`,
    );
    check(
      bytes.length > 10_000 && bytes.length < 3_900_000,
      `${where}: PNG is ${bytes.length} bytes, outside the safe evidence range`,
    );
    return {
      phase,
      scene: route.name,
      hash: state.hash,
      viewport: viewport.name,
      target: CAPTURE_TARGET_IDS.DESKTOP,
      file: `${EVIDENCE_DIR}/${file}`,
      width: size.width,
      height: size.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      title: state.title,
      scrollY: state.scrollY,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
      header: state.header,
      footer: state.footer,
      labels: state.labels,
      aboutFeatures: state.aboutFeatures,
    };
  } finally {
    await context.close();
  }
}

async function captureTree(browser, root, port, phase) {
  const server = startPreview(root, port);
  const origin = `http://127.0.0.1:${String(port)}`;
  try {
    await waitForPreviewServer(server, { origin, port });
    const records = [];
    for (const route of ROUTES) {
      for (const viewport of VIEWPORTS) {
        records.push(await captureScene(browser, root, port, phase, route, viewport));
      }
    }
    return records;
  } catch (error) {
    if (server.exitCode !== null) {
      throw new Error(
        `${phase} preview exited early: ${error instanceof Error ? error.message : String(error)}` +
          (server.stderrText().trim() === '' ? '' : `\n${server.stderrText()}`),
      );
    }
    throw error;
  } finally {
    await stopPreview(server);
  }
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (main ${BEFORE_COMMIT.slice(0, 8)} Phaser copy)`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} Canvas 2D copy)`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    script: SCRIPT_NAME,
    issue: 1207,
    subtask: 't2',
    title: '2D engine identity, lobby label, footer, about page and eyebrows switch to Canvas 2D',
    beforeCommit: beforeTree,
    afterCommit: afterTree,
    scenario: {
      routes: ['#/ (lobby game-card labels, header, footer)', '#/about (about copy, header, footer)'],
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      fixedClock: FIXED_CLOCK,
      viewports: VIEWPORTS,
      deviceScaleFactor: 1,
      screenshot: 'fullPage, stable frames, scrollY 0',
    },
    environment: {
      source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
      target: process.env.CAPTURE_TARGET ?? 'desktop',
      dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
      platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
      imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
      imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
    },
    captures: [...before, ...after],
  };
  const reportPath = resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  const tempPath = `${reportPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(tempPath, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
