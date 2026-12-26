#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2051 / PR #2050 (task t1): the app shell
 * now writes the effective motion value to `<html data-motion>` and recomputes
 * `GameServices.reduceMotion` at every game mount.
 *
 *   before: PR base 0e006f40 (the parent of PR #2050): no root `data-motion`
 *           attribute; `GameServices.reduceMotion` is the App-construction
 *           `matchMedia('(prefers-reduced-motion: reduce)')` value and ignores
 *           `settings.motion`.
 *   after:  main-reachable squash commit aee4b9e6 of PR #2050 (product tree
 *           identical to historical PR branch head f346b3df, kept only as
 *           provenance): `<html data-motion>` is `"reduce"` when reduced
 *           motion is effective and `"system"` otherwise; every game mount
 *           receives `resolveReduceMotion({ motion: settings.motion,
 *           systemPrefersReducedMotion: matchMedia(...).matches })`.
 *
 * This change has no visible visual difference. The evidence records the real
 * Chromium runtime values for the full 2x2 matrix
 * (`settings.motion` = system/reduce x `prefers-reduced-motion` = false/true)
 * on both fixed product trees, plus identical-scenario Before / After
 * screenshots. The mount-time `GameServices.reduceMotion` value is observed
 * through Zhen Sha's own DOM mirror in `zhen-sha-view.ts`:
 * `tutorial-hint[data-motion]` is `"static"` when `services.reduceMotion` is
 * true and `"animated"` when false. No route interception, mock page or
 * `setContent` is used.
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-2051-before .plan/plan-2051-after
 *   git archive 0e006f4002e3e7e6ec5835c93c51b0a6a646a45f | tar -x -C .plan/plan-2051-before
 *   git archive aee4b9e655d8bb531f1052573a5d05ef568d98dc | tar -x -C .plan/plan-2051-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-2051/capture.mjs
 *
 * Both trees are built with Vite and served by `vite preview`; real Chromium
 * renders the actual app. The script validates both product-tree digests and
 * the pinned `src/app/app.ts` hashes before building, asserts all 8 matrix
 * rows per the Before / After contract, and writes the screenshots and report.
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
  rmSync,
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

const SCRIPT_NAME = 'evidence/plan-2051/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2051';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2051-before';
const AFTER_ROOT = '.plan/plan-2051-after';
const DEFAULT_PREVIEW_PORT = 4790;

const BEFORE_COMMIT = '0e006f4002e3e7e6ec5835c93c51b0a6a646a45f';
const BEFORE_SHORT = '0e006f40';
const AFTER_PRODUCT_COMMIT = 'aee4b9e655d8bb531f1052573a5d05ef568d98dc';
const AFTER_PRODUCT_SHORT = 'aee4b9e6';
const BEFORE_PRODUCT_TREE_SHA256 =
  'c2c0b93dd6a17b3533fe95856b95cbf54b8e29d645917ec2cbe3be957a3908a2';
const AFTER_PRODUCT_TREE_SHA256 =
  '9dc19d442a80f618f61ce5ffedde89566ae9d46c62592254e325fc31e0d992f1';
const PRODUCT_FILE_COUNT = 180;
const BEFORE_APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const AFTER_APP_TS_SHA256 =
  '64e9a571af108e2a98ddb81d4a0e8415d33d81bedf740b51fe6e33b6e1306bf2';
const ZHEN_SHA_VIEW_SHA256 =
  '48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed';

const MOTION_SETTING_KEY = 'playground:v1:settings.motion';
const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const SETTINGS_MOTIONS = Object.freeze(['system', 'reduce']);
const SYSTEM_REDUCED_VALUES = Object.freeze([false, true]);
const VIEWPORT = Object.freeze({ width: 1440, height: 1000 });
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const DPR = 1;
const MATRIX_ROUTE = '#/games/zhen-sha?debug=1';
const HUB_ROUTE = '#/';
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
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function fileSha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedApp =
    phase === 'before' ? BEFORE_APP_TS_SHA256 : AFTER_APP_TS_SHA256;
  const prepareCommand = `git archive ${commit} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );

  const tree = computeProductTreeDigest(root, { prepareCommand });
  const fileCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && fileCount === PRODUCT_FILE_COUNT,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${String(fileCount)} files) != pinned ${expectedTree} ` +
      `(${String(PRODUCT_FILE_COUNT)} files); re-extract with "${prepareCommand}".`,
  );

  const appPath = join(root, 'src', 'app', 'app.ts');
  check(existsSync(appPath), `${displayRoot(root)} is missing src/app/app.ts.`);
  const appTsSha256 = fileSha256(appPath);
  check(
    appTsSha256 === expectedApp,
    `${phase}: ${displayRoot(root)}/src/app/app.ts sha256 ${appTsSha256} != ` +
      `expected ${expectedApp}; re-extract the pinned archive.`,
  );

  const viewPath = join(root, 'src', 'games', 'zhen-sha', 'zhen-sha-view.ts');
  check(
    existsSync(viewPath),
    `${displayRoot(root)} is missing src/games/zhen-sha/zhen-sha-view.ts.`,
  );
  const zhenShaViewSha256 = fileSha256(viewPath);
  check(
    zhenShaViewSha256 === ZHEN_SHA_VIEW_SHA256,
    `${phase}: ${displayRoot(root)}/src/games/zhen-sha/zhen-sha-view.ts sha256 ` +
      `${zhenShaViewSha256} != expected ${ZHEN_SHA_VIEW_SHA256}; the mount ` +
      'observation mirror must stay byte-identical across both trees.',
  );

  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_PRODUCT_SHORT,
    root: displayRoot(root),
    productTreeSha256: tree.sha256,
    fileCount,
    appTsSha256,
    zhenShaViewSha256,
  };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `${label} vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'generate-pwa.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `${label} PWA generation failed with status ${String(pwa.status)}.`,
  );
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

function expectedMatrixRow(phase, settingsMotion, systemReduced) {
  const effectiveReduceMotion =
    settingsMotion === 'reduce' || systemReduced;
  if (phase === 'before') {
    return {
      rootDataMotion: null,
      tutorialHintDataMotion: systemReduced ? 'static' : 'animated',
      mountReduceMotion: systemReduced,
    };
  }
  return {
    rootDataMotion: effectiveReduceMotion ? 'reduce' : 'system',
    tutorialHintDataMotion: effectiveReduceMotion ? 'static' : 'animated',
    mountReduceMotion: effectiveReduceMotion,
  };
}

async function openPage(browser, { settingsMotion, systemReduced }) {
  const context = await createDesktopContext(browser, {
    viewport: VIEWPORT,
    colorScheme: SCHEME,
    deviceScaleFactor: DPR,
    locale: LOCALE,
    timezoneId: TIMEZONE,
    reducedMotion: systemReduced ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: MOTION_SETTING_KEY, value: settingsMotion },
  );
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

async function readMotionState(page) {
  return page.evaluate((query) => {
    const root = document.documentElement;
    const hint = document.querySelector('[data-testid="tutorial-hint"]');
    return {
      rootDataMotion: root.getAttribute('data-motion'),
      tutorialHintDataMotion:
        hint instanceof HTMLElement ? hint.getAttribute('data-motion') : null,
      matchMediaMatches: window.matchMedia(query).matches,
      storedMotion: window.localStorage.getItem(
        'playground:v1:settings.motion',
      ),
      gameStatus:
        document
          .querySelector('[data-testid="zhen-sha-game"]')
          ?.getAttribute('data-status') ?? null,
    };
  }, MOTION_QUERY);
}

function mountReduceMotionFromHint(tutorialHintDataMotion) {
  if (tutorialHintDataMotion === 'static') {
    return true;
  }
  if (tutorialHintDataMotion === 'animated') {
    return false;
  }
  return null;
}

async function probeMatrixRow(browser, phase, origin, settingsMotion, systemReduced) {
  const { context, page, pageErrors, consoleErrors } = await openPage(
    browser,
    { settingsMotion, systemReduced },
  );
  try {
    await page.goto(`${origin}/${MATRIX_ROUTE}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="zhen-sha-game"]');
    await page.waitForSelector('[data-testid="tutorial-hint"]', {
      state: 'attached',
    });
    await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
    await settleCapturePaint(page);
    const observed = await readMotionState(page);
    const mountReduceMotion = mountReduceMotionFromHint(
      observed.tutorialHintDataMotion,
    );
    const expected = expectedMatrixRow(phase, settingsMotion, systemReduced);
    const assertions = [
      {
        name: 'browser context provides the requested prefers-reduced-motion value',
        pass: observed.matchMediaMatches === systemReduced,
        detail: `expected matchMedia=${String(systemReduced)}, observed ${String(observed.matchMediaMatches)}`,
      },
      {
        name: 'stored settings.motion equals the seeded preference',
        pass: observed.storedMotion === settingsMotion,
        detail: `expected ${settingsMotion}, observed ${String(observed.storedMotion)}`,
      },
      {
        name: 'document.documentElement.dataset.motion matches the phase contract',
        pass: observed.rootDataMotion === expected.rootDataMotion,
        detail: `expected ${String(expected.rootDataMotion)}, observed ${String(observed.rootDataMotion)}`,
      },
      {
        name: 'GameServices.reduceMotion at mount matches the phase contract',
        pass: mountReduceMotion === expected.mountReduceMotion,
        detail:
          `expected ${String(expected.mountReduceMotion)}, observed ` +
          `${String(mountReduceMotion)} (tutorial-hint data-motion=${String(observed.tutorialHintDataMotion)})`,
      },
      {
        name: 'page has no pageerror',
        pass: pageErrors.length === 0,
        detail: pageErrors.join(' | ') || 'none',
      },
      {
        name: 'page has no console.error',
        pass: consoleErrors.length === 0,
        detail: consoleErrors.join(' | ') || 'none',
      },
    ];
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} motion=${settingsMotion} matchMedia=${String(systemReduced)}: ` +
          `${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      phase,
      route: MATRIX_ROUTE,
      settingsMotion,
      systemReduced,
      ...observed,
      mountReduceMotion,
      expected: {
        rootDataMotion: expected.rootDataMotion,
        tutorialHintDataMotion: expected.tutorialHintDataMotion,
        mountReduceMotion: expected.mountReduceMotion,
      },
      assertions,
    };
  } finally {
    await context.close();
  }
}

async function captureScreenshotScenario(browser, phase, origin, scenario) {
  const { context, page, pageErrors, consoleErrors } = await openPage(
    browser,
    { settingsMotion: 'system', systemReduced: true },
  );
  try {
    await page.goto(`${origin}/${scenario.route}`, {
      waitUntil: 'networkidle',
    });
    if (scenario.kind === 'game') {
      await page.waitForSelector('[data-testid="zhen-sha-game"]');
      await page.waitForSelector('[data-testid="tutorial-hint"]', {
        state: 'attached',
      });
      await page.waitForFunction(
        () => window.__playground?.gameId === 'zhen-sha',
      );
    } else {
      await page.waitForSelector('[data-testid="game-card-zhen-sha"]');
    }
    await settleCapturePaint(page);
    const observed = await readMotionState(page);
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const expectedRoot = phase === 'before' ? null : 'reduce';
    const expectedHint =
      scenario.kind === 'game' ? 'static' : observed.tutorialHintDataMotion;
    const assertions = [
      {
        name: 'root data-motion matches the phase contract',
        pass: observed.rootDataMotion === expectedRoot,
        detail: `expected ${String(expectedRoot)}, observed ${String(observed.rootDataMotion)}`,
      },
      {
        name: 'reduced system preference is effective',
        pass: observed.matchMediaMatches === true,
        detail: `expected true, observed ${String(observed.matchMediaMatches)}`,
      },
      {
        name: 'page has no pageerror',
        pass: pageErrors.length === 0,
        detail: pageErrors.join(' | ') || 'none',
      },
      {
        name: 'page has no console.error',
        pass: consoleErrors.length === 0,
        detail: consoleErrors.join(' | ') || 'none',
      },
    ];
    if (scenario.kind === 'game') {
      assertions.push({
        name: 'tutorial-hint data-motion mirrors reduceMotion=true',
        pass: observed.tutorialHintDataMotion === expectedHint,
        detail: `expected ${String(expectedHint)}, observed ${String(observed.tutorialHintDataMotion)}`,
      });
    }
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} ${scenario.kind}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      file: `${phase}-${scenario.kind}-${VIEWPORT.width}x${VIEWPORT.height}.png`,
      phase,
      scenario: scenario.kind,
      route: scenario.route,
      settingsMotion: 'system',
      systemReduced: true,
      viewport: VIEWPORT,
      theme: SCHEME,
      reducedMotion: 'reduce',
      rootDataMotion: observed.rootDataMotion,
      tutorialHintDataMotion: observed.tutorialHintDataMotion,
      matchMediaMatches: observed.matchMediaMatches,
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

buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

rmSync(resolve(REPO_ROOT, '.plan', 'plan-2051-captures'), {
  recursive: true,
  force: true,
});
mkdirSync(resolve(REPO_ROOT, '.plan', 'plan-2051-captures'), {
  recursive: true,
});

const browser = await launchCaptureBrowser('chromium');
try {
  const matrix = [];
  const screenshots = [];
  for (const [phase, root, port] of [
    ['before', beforeRoot, BEFORE_PORT],
    ['after', afterRoot, AFTER_PORT],
  ]) {
    const origin = `http://127.0.0.1:${port}`;
    const server = startPreview(root, port);
    try {
      await waitForPreviewServer(server, { origin, port });
      for (const settingsMotion of SETTINGS_MOTIONS) {
        for (const systemReduced of SYSTEM_REDUCED_VALUES) {
          console.log(
            `probing ${phase} motion=${settingsMotion} matchMedia=${String(systemReduced)}`,
          );
          matrix.push(
            await probeMatrixRow(
              browser,
              phase,
              origin,
              settingsMotion,
              systemReduced,
            ),
          );
        }
      }
      for (const scenario of [
        { kind: 'hub', route: HUB_ROUTE },
        { kind: 'game', route: MATRIX_ROUTE },
      ]) {
        console.log(`capturing ${phase} ${scenario.kind} screenshot`);
        screenshots.push(
          await captureScreenshotScenario(browser, phase, origin, scenario),
        );
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = ['hub', 'game'].map((kind) => {
    const beforeShot = byFile.get(`before-${kind}-${VIEWPORT.width}x${VIEWPORT.height}.png`);
    const afterShot = byFile.get(`after-${kind}-${VIEWPORT.width}x${VIEWPORT.height}.png`);
    check(
      beforeShot !== undefined && afterShot !== undefined,
      `missing Before / After screenshot pair for ${kind}.`,
    );
    const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
    return {
      scenario: kind,
      beforeFile: beforeShot.file,
      afterFile: afterShot.file,
      beforeSha256: beforeShot.sha256,
      afterSha256: afterShot.sha256,
      bytesIdentical,
      visibleVisualDifference: !bytesIdentical,
    };
  });

  const assertions = [
    {
      name: 'all eight Before / After motion matrix rows match the contract',
      pass: matrix.every((row) => row.assertions.every((item) => item.pass)),
      detail: `${String(matrix.length)} rows across 2 phases x 2 settings.motion x 2 prefers-reduced-motion values`,
    },
    {
      name: 'both same-scenario Before / After screenshot pairs are byte-identical',
      pass: comparisons.every((item) => item.bytesIdentical),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}: ${item.beforeSha256 === item.afterSha256 ? 'identical' : 'different'}`,
        )
        .join(', '),
    },
    {
      name: 'no visible visual difference is reported',
      pass: comparisons.every((item) => !item.visibleVisualDifference),
      detail: 'static visual appearance is unchanged; only the non-visual root attribute and mount-time boolean differ',
    },
  ];
  for (const assertion of assertions) {
    check(assertion.pass, `report assertion failed: ${assertion.name} (${assertion.detail})`);
  }

  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2051',
    subtask: 't1',
    pullRequest: 2050,
    title:
      'App shell effective motion value (root data-motion and mount reduceMotion) Before / After evidence for #2051/t1 (PR #2050)',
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
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest:
        process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion,
      theme: SCHEME,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: DPR,
    },
    scenario: {
      matrixRoute: MATRIX_ROUTE,
      hubRoute: HUB_ROUTE,
      viewport: VIEWPORT,
      theme: SCHEME,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: DPR,
      motionSettingKey: MOTION_SETTING_KEY,
      motionSettings: SETTINGS_MOTIONS,
      systemReducedValues: SYSTEM_REDUCED_VALUES,
      mountReduceMotionObservation:
        'Zhen Sha sets tutorial-hint[data-motion] from services.reduceMotion at mount: "static" means reduceMotion=true, "animated" means reduceMotion=false (src/games/zhen-sha/zhen-sha-view.ts).',
      visibleVisualDifference: false,
      visibleVisualDifferenceNote:
        'The change writes a non-visual root attribute and recomputes the mount-time boolean; no CSS selector styles document.documentElement[data-motion]. The same-scenario Before / After screenshots are byte-identical, and no mockup is used.',
    },
    matrix,
    screenshots: screenshots.map(stripBytes),
    comparison: {
      scenarios: comparisons,
      bytesIdentical: comparisons.every((item) => item.bytesIdentical),
      visibleVisualDifference: comparisons.some(
        (item) => item.visibleVisualDifference,
      ),
      note: 'Both screenshots use the same viewport, dark theme, locale, timezone, storage seed and system reduced-motion state (system + prefers-reduced-motion: reduce) on the fixed Before and After product trees. They are compared byte-for-byte.',
    },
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
    `wrote ${String(screenshots.length)} screenshots, ${String(matrix.length)} matrix rows and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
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
