#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2030 task t0: the `#/settings` page, the
 * top-bar settings entry, and immediate preference effects.
 *
 * Before: main 108eebe8, the start of the plan work item. The shell has no
 *         settings entry in `.site-nav`, `#/settings` is an unknown route
 *         (the Chinese not-found page), and there is no settings page.
 * After:  the ticket's product commit recorded in `capture-report.json` (the
 *         branch commit whose product tree adds `src/app/settings-page.ts` and
 *         `.css`, wires the route in `router.ts` and `app.ts`, and adds the
 *         top-bar entry in `app.ts`/`app.css`).
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same two scenes in the same context:
 *
 *   - hub: `#/` (top-bar settings entry visible on the lobby)
 *   - settings: `#/settings` (After settings page; Before not-found page)
 *
 * at viewport 1440x1000 and narrow 320x640, DPR 1, dark theme, reduced motion,
 * zh-CN and UTC. Every shot asserts its phase DOM contract, no horizontal
 * overflow, 44px touch targets on the new entry / page controls, and clean
 * page + console errors before capturing.
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2030-before .plan/plan-2030-after
 *   git archive 108eebe897b36d823e141a878645865db4e58a70 | tar -x -C .plan/plan-2030-before
 *   git archive <after-commit> | tar -x -C .plan/plan-2030-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2030/capture.mjs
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
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  PLAYWRIGHT_IMAGE_PIN,
} from '../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureStableBytes,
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
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-2030/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2030';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2030-before';
const AFTER_ROOT = '.plan/plan-2030-after';
const DEFAULT_PREVIEW_PORT = 4794;

const BEFORE_COMMIT = '108eebe897b36d823e141a878645865db4e58a70';
const BEFORE_SHORT = '108eebe8';
const AFTER_PRODUCT_COMMIT = '567839be0478c004f3ce2ed6be0798441ab70627';
const AFTER_PRODUCT_SHORT = '567839be';
const BEFORE_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const AFTER_PRODUCT_TREE_SHA256 = '3eeebe6b11305517ef3ee72c42868f76312f4eacbffa3ee50c7aa13eb2bc7ed5';
const BEFORE_PRODUCT_FILE_COUNT = 178;
const AFTER_PRODUCT_FILE_COUNT = 182;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const HUB_ROUTE = '#/';
const SETTINGS_ROUTE = '#/settings';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SCENES = Object.freeze([
  { id: 'hub', route: HUB_ROUTE },
  { id: 'settings', route: SETTINGS_ROUTE },
]);
const CAPTURE_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65534.`,
  );
}
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(REPO_ROOT, root);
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

function prepareRoot(root, phase) {
  const absolute = absoluteRoot(root);
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount =
    phase === 'before' ? BEFORE_PRODUCT_FILE_COUNT : AFTER_PRODUCT_FILE_COUNT;
  const prepareCommand = `git archive ${commit} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(absolute, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );
  const tree = computeProductTreeDigest(absolute, { prepareCommand });
  const fileCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && fileCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${String(fileCount)} files) != pinned ${expectedTree} ` +
      `(${String(expectedCount)} files); re-extract with "${prepareCommand}".`,
  );
  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_PRODUCT_SHORT,
    root: displayRoot(absolute),
    productTreeSha256: tree.sha256,
    fileCount,
  };
}

function buildTree(tree, phase) {
  const absolute = absoluteRoot(tree.root);
  linkSharedDependencies(absolute);
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.short}): ${tree.root}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: absolute,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `${phase} vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(absolute, 'scripts', 'generate-pwa.mjs')],
    { cwd: absolute, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `${phase} PWA generation failed with status ${String(pwa.status)}.`,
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
    { cwd: absoluteRoot(tree.root), stdio: ['ignore', 'ignore', 'pipe'] },
  );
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
    'capture did not produce a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** Read the header entry, route state and settings controls from the page. */
async function readPageState(page) {
  return page.evaluate(() => {
    const rectOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const labelOf = (input) =>
      input instanceof HTMLInputElement
        ? (input.labels?.[0]?.textContent ?? '').trim()
        : null;
    const entry = document.querySelector(
      '.site-nav [data-testid="enter-settings"]',
    );
    const entryBox = rectOf(entry);
    const entryVisible =
      entry instanceof HTMLElement &&
      entryBox !== null &&
      entryBox.width > 0 &&
      entryBox.height > 0 &&
      getComputedStyle(entry).display !== 'none' &&
      getComputedStyle(entry).visibility !== 'hidden';
    const pageElement = document.querySelector('[data-testid="settings-page"]');
    const sound = document.querySelector('[data-testid="settings-sound"]');
    const volume = document.querySelector('[data-testid="settings-volume"]');
    const volumeValue = document.querySelector(
      '[data-testid="settings-volume-value"]',
    );
    const motionSystem = document.querySelector(
      '[data-testid="settings-motion-system"]',
    );
    const motionReduce = document.querySelector(
      '[data-testid="settings-motion-reduce"]',
    );
    const home = document.querySelector('[data-testid="settings-home"]');
    const routeError = document.querySelector('#view .route-error');
    const root = document.documentElement;
    return {
      title: document.title,
      viewClass: document.querySelector('#view')?.className ?? null,
      routeErrorTitle:
        routeError instanceof HTMLElement
          ? (routeError.querySelector('h1')?.textContent ?? '').trim()
          : null,
      headerEntry: {
        exists: entry !== null,
        tagName: entry instanceof HTMLElement ? entry.tagName : null,
        href: entry instanceof HTMLAnchorElement ? entry.getAttribute('href') : null,
        accessibleName:
          entry instanceof HTMLElement
            ? (entry.getAttribute('aria-label') ?? entry.textContent ?? '').trim()
            : null,
        visible: entryVisible,
        rect: entryBox,
        inNav: entry?.closest('.site-nav') !== null && entry !== null,
      },
      settingsPage: {
        exists: pageElement !== null,
        tagName: pageElement instanceof HTMLElement ? pageElement.tagName : null,
        h1:
          pageElement instanceof HTMLElement
            ? (pageElement.querySelector('h1')?.textContent ?? '').trim()
            : null,
        homeHref:
          home instanceof HTMLAnchorElement ? home.getAttribute('href') : null,
        homeText:
          home instanceof HTMLElement ? (home.textContent ?? '').trim() : null,
        homeRect: rectOf(home),
        sound:
          sound instanceof HTMLInputElement
            ? {
                checked: sound.checked,
                ariaChecked: sound.getAttribute('aria-checked'),
                label: labelOf(sound),
                rect: rectOf(sound),
              }
            : null,
        volume:
          volume instanceof HTMLInputElement
            ? {
                type: volume.type,
                value: volume.value,
                min: volume.min,
                max: volume.max,
                step: volume.step,
                display:
                  volumeValue instanceof HTMLElement
                    ? (volumeValue.textContent ?? '').trim()
                    : null,
                label: labelOf(volume),
                rect: rectOf(volume),
              }
            : null,
        motionSystem:
          motionSystem instanceof HTMLInputElement
            ? {
                checked: motionSystem.checked,
                ariaChecked: motionSystem.getAttribute('aria-checked'),
                label: labelOf(motionSystem),
                rect: rectOf(motionSystem),
              }
            : null,
        motionReduce:
          motionReduce instanceof HTMLInputElement
            ? {
                checked: motionReduce.checked,
                ariaChecked: motionReduce.getAttribute('aria-checked'),
                label: labelOf(motionReduce),
                rect: rectOf(motionReduce),
              }
            : null,
      },
      rootDataMotion: root.getAttribute('data-motion'),
      overflow: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

function rectPassesTarget(rect, label, assertions) {
  assertions.push({
    name: `${label} keeps a 44px touch target`,
    pass:
      rect !== null && rect.width >= 44 && rect.height >= 44,
    detail: rect === null
      ? 'element missing'
      : `${rect.width.toFixed(2)}x${rect.height.toFixed(2)}`,
  });
}

function buildAssertions(phase, scene, viewport, state, pageErrors, consoleErrors) {
  const assertions = [];
  const width = viewport.width;
  const height = viewport.height;

  assertions.push({
    name: 'viewport matches the captured size',
    pass: state.viewport.width === width && state.viewport.height === height,
    detail: `expected ${width}x${height}, observed ${state.viewport.width}x${state.viewport.height}`,
  });
  assertions.push({
    name: 'document has no horizontal scroll',
    pass: state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    detail: `scrollWidth=${state.overflow.scrollWidth}, clientWidth=${state.overflow.clientWidth}`,
  });
  assertions.push({
    name: 'page emitted no pageerror',
    pass: pageErrors.length === 0,
    detail: pageErrors.join(' | ') || 'none',
  });
  assertions.push({
    name: 'page emitted no console.error',
    pass: consoleErrors.length === 0,
    detail: consoleErrors.join(' | ') || 'none',
  });

  const entry = state.headerEntry;
  if (phase === 'before') {
    assertions.push({
      name: 'baseline top bar has no settings entry',
      pass: entry.exists === false,
      detail: `entry exists=${String(entry.exists)}`,
    });
  } else {
    assertions.push({
      name: 'after top bar has the settings entry in the site nav',
      pass:
        entry.exists &&
        entry.tagName === 'A' &&
        entry.inNav &&
        entry.href === '#/settings',
      detail: `exists=${String(entry.exists)} tag=${String(entry.tagName)} href=${String(entry.href)} inNav=${String(entry.inNav)}`,
    });
    assertions.push({
      name: 'after settings entry has accessible name 设置',
      pass: entry.accessibleName === '设置',
      detail: `accessibleName=${JSON.stringify(entry.accessibleName)}`,
    });
    assertions.push({
      name: 'after settings entry is visible at this viewport',
      pass:
        entry.visible &&
        entry.rect !== null &&
        entry.rect.left >= -0.5 &&
        entry.rect.right <= width + 0.5,
      detail: `visible=${String(entry.visible)} rect=${JSON.stringify(entry.rect)}`,
    });
    rectPassesTarget(entry.rect, 'top-bar settings entry', assertions);
  }

  if (scene === 'hub') {
    assertions.push({
      name: 'hub renders the lobby and no settings page',
      pass:
        state.settingsPage.exists === false &&
        state.routeErrorTitle === null &&
        state.viewClass === 'view',
      detail: `settingsPage=${String(state.settingsPage.exists)} routeError=${String(state.routeErrorTitle)} viewClass=${String(state.viewClass)}`,
    });
    return assertions;
  }

  if (phase === 'before') {
    assertions.push({
      name: 'baseline #/settings is the unknown route page',
      pass:
        state.settingsPage.exists === false &&
        state.routeErrorTitle === '没有找到这个页面',
      detail: `settingsPage=${String(state.settingsPage.exists)} routeErrorTitle=${JSON.stringify(state.routeErrorTitle)}`,
    });
    return assertions;
  }

  const page = state.settingsPage;
  assertions.push({
    name: 'after #/settings renders the settings page title',
    pass:
      page.exists &&
      page.tagName === 'SECTION' &&
      page.h1 === '设置' &&
      state.routeErrorTitle === null &&
      state.viewClass === 'view view--settings',
    detail: `exists=${String(page.exists)} h1=${JSON.stringify(page.h1)} viewClass=${String(state.viewClass)}`,
  });
  assertions.push({
    name: 'settings page links back to the lobby',
    pass: page.homeHref === '#/' && page.homeText === '返回大厅',
    detail: `href=${String(page.homeHref)} text=${JSON.stringify(page.homeText)}`,
  });
  rectPassesTarget(page.homeRect, '返回大厅 link', assertions);
  assertions.push({
    name: 'settings controls render the contract defaults with visible labels',
    pass:
      page.sound !== null &&
      page.sound.checked === true &&
      page.sound.ariaChecked === 'true' &&
      page.sound.label === '音效' &&
      page.volume !== null &&
      page.volume.type === 'range' &&
      page.volume.value === '100' &&
      page.volume.min === '0' &&
      page.volume.max === '100' &&
      page.volume.step === '1' &&
      page.volume.display === '100' &&
      page.volume.label === '音量' &&
      page.motionSystem !== null &&
      page.motionSystem.checked === true &&
      page.motionSystem.ariaChecked === 'true' &&
      page.motionSystem.label === '跟随系统' &&
      page.motionReduce !== null &&
      page.motionReduce.checked === false &&
      page.motionReduce.ariaChecked === 'false' &&
      page.motionReduce.label === '始终减弱',
    detail: JSON.stringify({
      sound: page.sound,
      volume: page.volume,
      motionSystem: page.motionSystem,
      motionReduce: page.motionReduce,
    }),
  });
  rectPassesTarget(page.sound?.rect ?? null, 'sound control', assertions);
  rectPassesTarget(page.volume?.rect ?? null, 'volume control', assertions);
  rectPassesTarget(page.motionSystem?.rect ?? null, 'motion system control', assertions);
  rectPassesTarget(page.motionReduce?.rect ?? null, 'motion reduce control', assertions);
  assertions.push({
    name: 'effective motion is mirrored on the root element',
    pass: state.rootDataMotion === 'reduce',
    detail: `expected reduce, observed ${String(state.rootDataMotion)}`,
  });
  return assertions;
}

async function openPage(browser, viewport) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: DPR,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  return { context, page, pageErrors, consoleErrors };
}

async function captureShot(browser, phase, origin, scene, viewport) {
  const { context, page, pageErrors, consoleErrors } = await openPage(
    browser,
    viewport,
  );
  try {
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    if (scene.id === 'hub') {
      await page.waitForSelector('[data-testid="game-card-zhen-sha"]');
    } else if (phase === 'after') {
      await page.waitForSelector('[data-testid="settings-page"]');
    } else {
      await page.waitForSelector('#view .route-error');
    }
    await settleCapturePaint(page);
    const state = await readPageState(page);
    const assertions = buildAssertions(
      phase,
      scene.id,
      viewport,
      state,
      pageErrors,
      consoleErrors,
    );
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} ${scene.id} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const pngSizePass = png.width === viewport.width && png.height === viewport.height;
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: pngSizePass,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
    });
    check(
      pngSizePass,
      `${phase} ${scene.id} ${viewport.id}: PNG dimensions ${png.width}x${png.height} != ${viewport.width}x${viewport.height}.`,
    );
    return {
      file: `${phase}-${scene.id}-${viewport.id}.png`,
      phase,
      scene: scene.id,
      route: scene.route,
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      dpr: DPR,
      locale: LOCALE,
      timezone: TIMEZONE,
      state,
      png,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      assertions,
      data: bytes,
    };
  } finally {
    await context.close();
  }
}

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

const browser = await launchCaptureBrowser('chromium');
try {
  const screenshots = [];
  for (const [phase, tree, port] of [
    ['before', beforeTree, BEFORE_PORT],
    ['after', afterTree, AFTER_PORT],
  ]) {
    const origin = `http://127.0.0.1:${port}`;
    const server = startPreview(tree, port);
    try {
      await waitForPreviewServer(server, { origin, port });
      for (const viewport of VIEWPORTS) {
        for (const scene of SCENES) {
          console.log(
            `capturing ${phase} ${scene.id} ${viewport.width}x${viewport.height}`,
          );
          screenshots.push(
            await captureShot(browser, phase, origin, scene, viewport),
          );
        }
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  for (const scene of SCENES) {
    for (const viewport of VIEWPORTS) {
      const beforeShot = byFile.get(`before-${scene.id}-${viewport.id}.png`);
      const afterShot = byFile.get(`after-${scene.id}-${viewport.id}.png`);
      check(
        beforeShot !== undefined && afterShot !== undefined,
        `missing Before / After screenshot pair for ${scene.id} ${viewport.id}.`,
      );
      const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
      comparisons.push({
        scenario: scene.id,
        viewport: { width: viewport.width, height: viewport.height },
        viewportId: viewport.id,
        beforeFile: beforeShot.file,
        afterFile: afterShot.file,
        beforeSha256: beforeShot.sha256,
        afterSha256: afterShot.sha256,
        bytesIdentical,
        visibleVisualDifference: !bytesIdentical,
      });
    }
  }

  const assertions = [
    {
      name: 'all eight screenshots pass their per-shot DOM, layout and touch-target assertions',
      pass: screenshots.every((shot) => shot.assertions.every((item) => item.pass)),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 scenes x 2 viewports`,
    },
    {
      name: 'every Before / After pair shows the new entry / settings page',
      pass: comparisons.every(
        (item) => item.visibleVisualDifference && !item.bytesIdentical,
      ),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}@${item.viewportId}: ${item.beforeSha256 === item.afterSha256 ? 'identical' : 'different'}`,
        )
        .join(', '),
    },
  ];
  for (const assertion of assertions) {
    check(
      assertion.pass,
      `report assertion failed: ${assertion.name} (${assertion.detail})`,
    );
  }

  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2030',
    subtask: 't0',
    title:
      'Settings page and top-bar settings entry Before / After evidence for #2030/t0',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET,
      engine: 'chromium',
      dpr: DPR,
      platform:
        process.env[CAPTURE_PLATFORM_VAR] ??
        (process.env[CAPTURE_CONTAINER_FLAG] === '1'
          ? CAPTURE_PLATFORM
          : 'unavailable'),
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? null,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      node: process.version,
      playwright: PLAYWRIGHT_IMAGE_PIN.version,
      browser: browser.version(),
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
    },
    scenes: SCENES.map((scene) => ({ id: scene.id, route: scene.route })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    comparisons,
    assertions,
  };

  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceRoot, { recursive: true });
  for (const shot of screenshots) {
    writeFileAtomically(join(evidenceRoot, shot.file), shot.data);
  }
  writeFileAtomically(
    join(evidenceRoot, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `wrote ${String(screenshots.length)} screenshots and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}

function writeFileAtomically(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}
