#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2398 task t1: the shell, lobby, report
 * deep link and shared route-state large / xlarge text adaptation.
 *
 * Before: 944fe30e, the task baseline where `body` stays at a fixed 16px and
 *         the shell, lobby, report page and route states have no large/xlarge
 *         reflow rules; the root 16 / 20 / 24px contract already exists.
 * After:  42a8f406, which scales `body` through 1rem, adds the scoped
 *         `html[data-text-scale="large" | "xlarge"]` adaptation block in
 *         `src/styles/app.css` and moves Zhen Sha's clamp() wordmark sizes to
 *         the equivalent rem form. This evidence commit changes no product
 *         tree, so its product tree equals 42a8f406 byte-for-byte.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same scenes in the same context (dark theme,
 * prefers-reduced-motion: no-preference, zh-CN, UTC, DPR 1, fixed clock
 * 2026-12-28T12:00:00Z) at text scale large and xlarge:
 *
 *   - hub: `#/` with a seeded local ghost strip
 *   - report: `#/report/snake/<code>` (valid report deep link)
 *   - report-error: `#/report/snake/AAAA` (unusable link state)
 *   - route-error: `#/not-a-real-route` (unknown route)
 *   - route-loading: the report route while its lazy chunk is held
 *   - zhen-sha: `#/games/zhen-sha?debug=1` (wordmark / seal and game chrome)
 *
 * Every shot asserts its tier attribute, root and body computed font sizes
 * (Before body stays 16px; After body is 20 / 24px), clean page and console
 * errors, zero fetch / XHR / WebSocket requests, no horizontal overflow on the
 * After tree, and PNG dimensions equal to the named viewport.
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2398-before .plan/plan-2398-after
 *   git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2398-before
 *   git archive 42a8f4069967773d081cf033e9608bdcc17ddca7 | tar -x -C .plan/plan-2398-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2398/capture.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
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

const SCRIPT_NAME = 'evidence/plan-2398/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2398';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2398-before';
const AFTER_ROOT = '.plan/plan-2398-after';
const DEFAULT_PREVIEW_PORT = 4798;

const BEFORE_COMMIT = '944fe30e97a5d6d6ab53b0cc0382844b68326fa5';
const BEFORE_SHORT = '944fe30e';
const AFTER_PRODUCT_COMMIT = '42a8f4069967773d081cf033e9608bdcc17ddca7';
const AFTER_PRODUCT_SHORT = '42a8f406';
const BEFORE_PRODUCT_TREE_SHA256 =
  '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810';
const AFTER_PRODUCT_TREE_SHA256 =
  '25e89349ac87bdf39db0a0a3ead128e4074689192620e06dad6ab232c43445f6';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'no-preference';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ';
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
  ghostHistory: 'playground:v1:ghost.history',
});
const GHOST_HISTORY =
  '{"version":1,"entries":[{"game":"zhen-sha","at":1798453800000,"run":{"version":1,"seed":7,"firstTelegraphTicks":180,"inputs":[{"action":"block","tick":180},{"action":"block","tick":360},{"action":"block","tick":540},{"action":"charge","tick":560},{"action":"strike","tick":570}],"result":{"status":"won","elapsedMs":4758.333333333333,"perfects":3}}}]}';
const SCENES = Object.freeze({
  hub: {
    route: '#/',
    waitFor: '[data-testid="hub-ghost"]',
    label: '大厅（含页头、hero、六张游戏卡、本机幽灵与关于入口）',
  },
  report: {
    route: `#/report/snake/${REPORT_CODE}`,
    waitFor: '.report-page__card',
    label: '战报深链有效态（卡片、结果、动作与元信息）',
  },
  'report-error': {
    route: '#/report/snake/AAAA',
    waitFor: '.report-page--error',
    label: '战报深链不可用态',
  },
  'route-error': {
    route: '#/not-a-real-route',
    waitFor: '.route-error',
    label: '未知路由错误态',
  },
  'route-loading': {
    route: `#/report/snake/${REPORT_CODE}`,
    waitFor: '.route-loading p',
    label: '路由加载占位态（战报懒加载 chunk 被暂挂）',
  },
  'zhen-sha': {
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    label: '镇煞页面（rem clamp 字标与页头）',
  },
});
const SHOTS = Object.freeze([
  { scene: 'hub', tier: 'large', viewport: '1440x1000' },
  { scene: 'hub', tier: 'xlarge', viewport: '1440x1000' },
  { scene: 'hub', tier: 'large', viewport: '320x640' },
  { scene: 'hub', tier: 'xlarge', viewport: '320x640' },
  { scene: 'report', tier: 'large', viewport: '320x640' },
  { scene: 'report', tier: 'xlarge', viewport: '320x640' },
  { scene: 'report-error', tier: 'large', viewport: '320x640' },
  { scene: 'report-error', tier: 'xlarge', viewport: '320x640' },
  { scene: 'route-error', tier: 'large', viewport: '320x640' },
  { scene: 'route-error', tier: 'xlarge', viewport: '320x640' },
  { scene: 'route-loading', tier: 'large', viewport: '320x640' },
  { scene: 'route-loading', tier: 'xlarge', viewport: '320x640' },
  { scene: 'zhen-sha', tier: 'large', viewport: '1440x1000' },
  { scene: 'zhen-sha', tier: 'xlarge', viewport: '320x640' },
]);
const REPORT_CHUNK_PATTERN = /\/assets\/report-page-[^/]+\.js$/;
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

function seedStorage(tier) {
  return {
    [STORAGE_KEYS.textScale]: tier,
    [STORAGE_KEYS.ghostHistory]: GHOST_HISTORY,
  };
}

/**
 * Read the tier, computed font sizes, scene markers, overflow and storage from
 * the real page before the screenshot is written.
 */
async function readPageState(page, spec, phase) {
  const expectedBodyPx = phase === 'after' ? (spec.tier === 'large' ? 20 : 24) : 16;
  return page.evaluate(
    ({ keys, expectedBodyPx: expectedBody, scene }) => {
      const root = document.documentElement;
      const body = document.body;
      const view = document.querySelector('#view');
      const bodyStyle = getComputedStyle(body);
      const rootStyle = getComputedStyle(root);
      const text = (selector) => {
        const element = document.querySelector(selector);
        return element === null ? null : (element.textContent ?? '').trim();
      };
      const exists = (selector) => document.querySelector(selector) !== null;
      const wordmark = document.querySelector('.zhen-sha-wordmark');
      const wordmarkSize =
        wordmark instanceof HTMLElement
          ? getComputedStyle(wordmark).fontSize
          : null;
      const sceneState = {
        hub: {
          ghost: exists('[data-testid="hub-ghost"]'),
          heroTitle: text('.hero-copy h1'),
          cardCount: document.querySelectorAll('.game-card').length,
          aboutEntry: exists('[data-testid="enter-about"]'),
        },
        report: {
          card: exists('.report-page__card'),
          title: text('.report-page h1'),
          result: text('.report-page__result'),
          actionButtons: document.querySelectorAll('.report-page__actions .button').length,
        },
        'report-error': {
          errorPage: exists('.report-page--error'),
          title: text('.report-page h1'),
          actionButtons: document.querySelectorAll('.report-page__actions .button').length,
        },
        'route-error': {
          routeError: exists('.route-error'),
          title: text('.route-error h1'),
          actionButtons: document.querySelectorAll('.route-error-actions .button').length,
        },
        'route-loading': {
          loading: exists('.route-loading'),
          title: text('.route-loading p'),
        },
        'zhen-sha': {
          game: exists('[data-testid="zhen-sha-game"]'),
          wordmark: wordmarkSize,
        },
      }[scene];
      return {
        title: document.title,
        viewClass: view instanceof HTMLElement ? view.className : null,
        tier: root.getAttribute('data-text-scale'),
        rootFontSize: rootStyle.fontSize,
        bodyFontSize: bodyStyle.fontSize,
        expectedBodyFontSize: `${String(expectedBody)}px`,
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        rootScrollWidth: root.scrollWidth,
        rootClientWidth: root.clientWidth,
        overflowWithinViewport: root.scrollWidth <= root.clientWidth + 1,
        storage: {
          textScale: window.localStorage.getItem(keys.textScale),
          ghostHistory: window.localStorage.getItem(keys.ghostHistory),
        },
        sceneState,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    },
    { keys: STORAGE_KEYS, expectedBodyPx, scene: spec.scene },
  );
}

function buildAssertions(phase, spec, viewport, state, pageErrors, consoleErrors, networkRequests) {
  const expectedRootPx = spec.tier === 'large' ? '20px' : '24px';
  const assertions = [
    {
      name: 'root data-text-scale matches the requested tier',
      pass: state.tier === spec.tier,
      detail: `expected ${spec.tier}, observed ${String(state.tier)}`,
    },
    {
      name: 'root font size keeps the 20 / 24px tier contract',
      pass: state.rootFontSize === expectedRootPx,
      detail: `expected ${expectedRootPx}, observed ${state.rootFontSize}`,
    },
    {
      name: `body font size ${phase === 'after' ? 'scales with the root' : 'stays at the 16px baseline'}`,
      pass: state.bodyFontSize === state.expectedBodyFontSize,
      detail: `expected ${state.expectedBodyFontSize}, observed ${state.bodyFontSize}`,
    },
    {
      name: 'seeded text scale is readable from localStorage',
      pass: state.storage.textScale === spec.tier,
      detail: `expected ${spec.tier}, observed ${String(state.storage.textScale)}`,
    },
    {
      name: 'page rendered the requested scene state',
      pass: scenePasses(spec.scene, state.sceneState),
      detail: JSON.stringify(state.sceneState),
    },
    {
      name: 'page emitted no pageerror',
      pass: pageErrors.length === 0,
      detail: pageErrors.join(' | ') || 'none',
    },
    {
      name: 'page emitted no console.error',
      pass: consoleErrors.length === 0,
      detail: consoleErrors.join(' | ') || 'none',
    },
    {
      name: 'page made no fetch, XHR or WebSocket requests',
      pass: networkRequests.length === 0,
      detail: networkRequests.join(' | ') || 'none',
    },
    {
      name: 'viewport matches the named capture size',
      pass:
        state.viewport.width === viewport.width &&
        state.viewport.height === viewport.height,
      detail: `${String(state.viewport.width)}x${String(state.viewport.height)}`,
    },
  ];
  if (phase === 'after' && spec.scene !== 'zhen-sha') {
    assertions.push({
      name: 'document has no horizontal overflow after the adaptation',
      pass: state.overflowWithinViewport,
      detail: `scrollWidth=${String(state.rootScrollWidth)} clientWidth=${String(state.rootClientWidth)}`,
    });
  }
  return assertions;
}

function scenePasses(scene, state) {
  if (scene === 'hub') {
    return (
      state.ghost === true &&
      state.cardCount === 7 &&
      state.aboutEntry === true &&
      typeof state.heroTitle === 'string' &&
      state.heroTitle.includes('街机厅开场')
    );
  }
  if (scene === 'report') {
    return (
      state.card === true &&
      state.title === '贪食蛇' &&
      typeof state.result === 'string' &&
      state.result.includes('结果：') &&
      state.actionButtons >= 2
    );
  }
  if (scene === 'report-error') {
    return (
      state.errorPage === true &&
      state.title === '战报链接不可用' &&
      state.actionButtons >= 1
    );
  }
  if (scene === 'route-error') {
    return (
      state.routeError === true &&
      state.title === '没有找到这个页面' &&
      state.actionButtons >= 1
    );
  }
  if (scene === 'route-loading') {
    return (
      state.loading === true &&
      typeof state.title === 'string' &&
      state.title.includes('正在加载战报')
    );
  }
  if (scene === 'zhen-sha') {
    return (
      state.game === true &&
      typeof state.wordmark === 'string' &&
      /^\d+(?:\.\d+)?px$/.test(state.wordmark)
    );
  }
  return false;
}

async function captureShot(browser, phase, origin, spec, viewport) {
  const scene = SCENES[spec.scene];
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
  const networkRequests = [];
  const heldRoutes = [];
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('request', (request) => {
    const type = request.resourceType();
    if (type === 'fetch' || type === 'xhr' || type === 'websocket') {
      networkRequests.push(`${request.method()} ${request.url()}`);
    }
  });
  try {
    await page.addInitScript((seed) => {
      for (const [key, value] of Object.entries(seed)) {
        window.localStorage.setItem(key, value);
      }
    }, seedStorage(spec.tier));
    await page.clock.setFixedTime(FIXED_NOW_MS);
    if (spec.scene === 'route-loading') {
      await page.route(REPORT_CHUNK_PATTERN, (route) => {
        heldRoutes.push(route);
      });
    }
    await page.goto(`${origin}/${scene.route}`, {
      waitUntil: spec.scene === 'route-loading' ? 'domcontentloaded' : 'networkidle',
    });
    await page.waitForSelector(scene.waitFor, { state: 'visible' });
    await settleCapturePaint(page);

    const state = await readPageState(page, spec, phase);
    const assertions = buildAssertions(
      phase,
      spec,
      viewport,
      state,
      pageErrors,
      consoleErrors,
      networkRequests,
    );
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} ${spec.scene} ${spec.tier} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const pngSizePass =
      png.width === viewport.width && png.height === viewport.height;
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: pngSizePass,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
    });
    check(
      pngSizePass,
      `${phase} ${spec.scene} ${spec.tier} ${viewport.id}: PNG dimensions ${png.width}x${png.height} != ${viewport.width}x${viewport.height}.`,
    );
    return {
      file: `${phase}-${spec.scene}-${spec.tier}-${viewport.id}.png`,
      phase,
      scene: spec.scene,
      stateId: spec.tier,
      tier: spec.tier,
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
    for (const route of heldRoutes) {
      try {
        await route.abort();
      } catch {
        // The context closes below anyway; a route already handled is fine.
      }
    }
    await context.close();
  }
}

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

function comparison(scenario, tier, viewport, left, right) {
  const bytesDiffer = left.sha256 !== right.sha256;
  return {
    scenario,
    tier,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    beforeFile: left.file,
    afterFile: right.file,
    beforeSha256: left.sha256,
    afterSha256: right.sha256,
    bytesDiffer,
  };
}

function writeFileAtomically(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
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
      for (const spec of SHOTS) {
        const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
        check(viewport !== undefined, `unknown viewport ${spec.viewport}`);
        console.log(
          `capturing ${phase} ${spec.scene} ${spec.tier} ${viewport.width}x${viewport.height}`,
        );
        screenshots.push(
          await captureShot(browser, phase, origin, spec, viewport),
        );
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  for (const spec of SHOTS) {
    const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
    check(viewport !== undefined, `unknown viewport ${spec.viewport}`);
    const before = byFile.get(`before-${spec.scene}-${spec.tier}-${viewport.id}.png`);
    const after = byFile.get(`after-${spec.scene}-${spec.tier}-${viewport.id}.png`);
    check(
      before !== undefined && after !== undefined,
      `missing screenshots for comparison ${spec.scene} ${spec.tier} ${viewport.id}.`,
    );
    comparisons.push(
      comparison(spec.scene, spec.tier, viewport, before, after),
    );
  }

  const assertions = [
    {
      name: `all ${String(screenshots.length)} screenshots pass their per-shot DOM, layout and state assertions`,
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x ${String(SHOTS.length)} scene/tier/viewport combinations`,
    },
    {
      name: 'every Before / After pair has different screenshot bytes',
      pass: comparisons.every((item) => item.bytesDiffer),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}@${item.tier}/${item.viewportId}: ${item.bytesDiffer ? 'bytes differ' : 'bytes identical'}`,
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
    issue: 'yeahdongcn-mk2/playground#2398',
    subtask: 't1',
    title:
      'Shell, lobby, report and route-state large text adaptation Before / After evidence for #2398/t1',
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
    scenes: Object.entries(SCENES).map(([id, scene]) => ({
      id,
      route: scene.route,
      label: scene.label,
    })),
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
