#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2029 / PR #2060 (task t1): the stylesheet
 * reduced-motion blocks now mirror onto `<html data-motion="reduce">`.
 *
 *   before: main 6d626366 (the PR base): the app shell already writes
 *           `<html data-motion>` from `settings.motion` + `matchMedia`, but CSS
 *           only honors the system `@media (prefers-reduced-motion: reduce)`
 *           block, so choosing「始终减弱」does not stop CSS animations.
 *   after:  origin/main commit 215d04e5, the squash merge of PR #2060 (product
 *           tree identical to historical PR branch head 909e3285): every
 *           existing media block keeps its original rule and adds an equivalent
 *           `html[data-motion="reduce"]` mirror, so the in-app preference also
 *           stops CSS transitions and the Zhen Sha decorative loops.
 *
 * The evidence records real Chromium computed styles on the actual app routes
 * for both fixed product trees, under three motion conditions:
 *
 *   - in-app `reduce` + system `no-preference`: Before normal, After reduced
 *   - in-app `system` + system `no-preference`: normal in both
 *   - in-app `system` + system `reduce`: reduced in both (media block remains)
 *
 * It also captures same-scenario Before / After screenshots. About and
 * Minesweeper static screenshots are byte-identical (no static visual change);
 * the Zhen Sha pair pauses the decorative CSS animations at the same phase to
 * show the intended motion difference under the in-app reduce preference.
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-2029-before .plan/plan-2029-after
 *   git archive 6d626366e00b60a62e4c5dc9b9733e88d6c75aff | tar -x -C .plan/plan-2029-before
 *   git archive 215d04e536776af67feeba41542d35a1c0f41196 | tar -x -C .plan/plan-2029-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-2029/capture.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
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

const SCRIPT_NAME = 'evidence/plan-2029/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2029';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2029-before';
const AFTER_ROOT = '.plan/plan-2029-after';
const DEFAULT_PREVIEW_PORT = 4792;

const BEFORE_COMMIT = '6d626366e00b60a62e4c5dc9b9733e88d6c75aff';
const BEFORE_SHORT = '6d626366';
const AFTER_PRODUCT_COMMIT = '215d04e536776af67feeba41542d35a1c0f41196';
const AFTER_PRODUCT_SHORT = '215d04e5';
const BEFORE_PRODUCT_TREE_SHA256 =
  '688ac36da818808e58d824e52f9655c1139db2c699e268cb99554d992227f712';
const AFTER_PRODUCT_TREE_SHA256 =
  '9eaf3c6999bb89c751ffba07e76e83fdac211f97dc11c128d666681ca6de3c82';
const PRODUCT_FILE_COUNT = 180;

const MOTION_SETTING_KEY = 'playground:v1:settings.motion';
const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const VIEWPORT = Object.freeze({ width: 1440, height: 1000 });
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const DPR = 1;
const REDUCED_DURATION_SECONDS = 1e-6;
const CAPTURE_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET]);

/**
 * One real app route with the computed-style probes that isolate one or more
 * mirrored stylesheet blocks. `reduction` names the observed property family.
 */
const PAGES = Object.freeze([
  {
    id: 'about',
    route: '#/about',
    waitFor: '[data-testid="about-page"]',
    probes: [
      {
        key: 'app.css .nav-link',
        selector: '.nav-link',
        reduction: 'transition',
      },
      {
        key: 'about-page.css .about-page .game-card',
        selector: '.about-page .game-card',
        reduction: 'transition',
      },
    ],
  },
  {
    id: 'achievements',
    route: '#/achievements',
    waitFor: '[data-testid="achievements-page"]',
    probes: [
      {
        key: 'achievements-page.css .achievements-page .button',
        selector: '.achievements-page .button',
        reduction: 'transition',
      },
    ],
  },
  {
    id: 'ghosts',
    route: '#/ghosts',
    waitFor: '[data-testid="ghosts-page"]',
    probes: [
      {
        key: 'ghosts-page.css .ghosts-page .button',
        selector: '.ghosts-page .button',
        reduction: 'transition',
      },
    ],
  },
  {
    id: 'minesweeper',
    route: '#/games/minesweeper',
    waitFor: '[data-testid="minesweeper-board"]',
    probes: [
      {
        key: 'minesweeper.css .minesweeper-cell',
        selector: '.minesweeper-cell',
        reduction: 'transition',
      },
    ],
  },
  {
    id: 'zhen-sha',
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    probes: [
      {
        key: 'zhen-sha.css .zhen-sha-stage::before animation',
        selector: '.zhen-sha-stage',
        pseudo: '::before',
        reduction: 'animation',
      },
      {
        key: 'zhen-sha.css .zhen-sha-stage::after animation',
        selector: '.zhen-sha-stage',
        pseudo: '::after',
        reduction: 'animation',
      },
      {
        key: 'zhen-sha.css .zhen-sha-stage --fx-scan',
        selector: '.zhen-sha-stage',
        customProperty: '--fx-scan',
        reduction: 'custom-property',
      },
    ],
  },
]);

/** Motion conditions in the report; expected state is per phase/condition. */
const CONDITIONS = Object.freeze([
  {
    id: 'in-app-reduce-system-no-preference',
    settingsMotion: 'reduce',
    systemReduced: false,
    expectedBefore: 'normal',
    expectedAfter: 'reduced',
    expectedRootDataMotion: 'reduce',
  },
  {
    id: 'in-app-system-system-no-preference',
    settingsMotion: 'system',
    systemReduced: false,
    expectedBefore: 'normal',
    expectedAfter: 'normal',
    expectedRootDataMotion: 'system',
  },
  {
    id: 'in-app-system-system-reduce',
    settingsMotion: 'system',
    systemReduced: true,
    expectedBefore: 'reduced',
    expectedAfter: 'reduced',
    expectedRootDataMotion: 'reduce',
  },
]);

/** Screenshot scenario definitions, all at the in-app reduce condition. */
const SCREENSHOTS = Object.freeze([
  { id: 'about', kind: 'page', page: PAGES[0] },
  { id: 'minesweeper', kind: 'page', page: PAGES[3] },
  { id: 'zhen-sha', kind: 'zhen-sha', page: PAGES[4] },
]);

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

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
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

  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_PRODUCT_SHORT,
    root: displayRoot(root),
    productTreeSha256: tree.sha256,
    fileCount,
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

function durationSeconds(value) {
  const match = /^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(ms|s)$/i.exec(
    value.trim(),
  );
  check(match !== null, `unrecognized CSS duration "${value}"`);
  const number = Number(match[1]);
  return match[2].toLowerCase() === 'ms' ? number / 1000 : number;
}

function transitionsAreReduced(value) {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return (
    parts.length > 0 &&
    parts.every((part) => durationSeconds(part) <= REDUCED_DURATION_SECONDS)
  );
}

function animationsAreReduced(value) {
  const names = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return names.length > 0 && names.every((name) => name === 'none');
}

function probeState(probe, observed) {
  if (observed === null) {
    return null;
  }
  if (probe.reduction === 'transition') {
    return transitionsAreReduced(observed.transitionDuration)
      ? 'reduced'
      : 'normal';
  }
  if (probe.reduction === 'animation') {
    return animationsAreReduced(observed.animationName) ? 'reduced' : 'normal';
  }
  return observed.customPropertyValue === 'transparent' ? 'reduced' : 'normal';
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

async function waitForRoute(page, origin, definition) {
  await page.goto(`${origin}/${definition.route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector(definition.waitFor);
  if (definition.id === 'zhen-sha') {
    await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
  }
  await settleCapturePaint(page);
}

async function readPageState(page) {
  return page.evaluate((query) => {
    const root = document.documentElement;
    return {
      rootDataMotion: root.getAttribute('data-motion'),
      matchMediaMatches: window.matchMedia(query).matches,
      storedMotion: window.localStorage.getItem(
        'playground:v1:settings.motion',
      ),
    };
  }, MOTION_QUERY);
}

async function readProbes(page, probes) {
  return page.evaluate((list) => {
    const result = {};
    for (const probe of list) {
      const element = document.querySelector(probe.selector);
      if (element === null) {
        result[probe.key] = null;
        continue;
      }
      const style = window.getComputedStyle(
        element,
        probe.pseudo ?? null,
      );
      const observed = {
        transitionDuration: style.transitionDuration,
        transitionProperty: style.transitionProperty,
        animationName: style.animationName,
        animationDuration: style.animationDuration,
      };
      if (probe.customProperty !== undefined) {
        observed.customPropertyName = probe.customProperty;
        observed.customPropertyValue = style
          .getPropertyValue(probe.customProperty)
          .trim();
      }
      result[probe.key] = observed;
    }
    return result;
  }, probes);
}

async function probePageCondition(browser, phase, origin, pageDef, condition) {
  const { context, page, pageErrors, consoleErrors } = await openPage(browser, {
    settingsMotion: condition.settingsMotion,
    systemReduced: condition.systemReduced,
  });
  try {
    await waitForRoute(page, origin, pageDef);
    const state = await readPageState(page);
    const observations = await readProbes(page, pageDef.probes);
    const expectedState =
      phase === 'before' ? condition.expectedBefore : condition.expectedAfter;
    const probes = pageDef.probes.map((probe) => {
      const observed = observations[probe.key];
      const actualState = probeState(probe, observed);
      return {
        key: probe.key,
        selector: probe.selector,
        pseudo: probe.pseudo ?? null,
        reduction: probe.reduction,
        expectedState,
        actualState,
        pass: actualState === expectedState,
        observed,
      };
    });
    const assertions = [
      {
        name: 'document.documentElement data-motion matches the condition contract',
        pass: state.rootDataMotion === condition.expectedRootDataMotion,
        detail: `expected ${condition.expectedRootDataMotion}, observed ${String(state.rootDataMotion)}`,
      },
      {
        name: 'browser context provides the requested prefers-reduced-motion value',
        pass: state.matchMediaMatches === condition.systemReduced,
        detail: `expected ${String(condition.systemReduced)}, observed ${String(state.matchMediaMatches)}`,
      },
      {
        name: 'stored settings.motion equals the seeded preference',
        pass: state.storedMotion === condition.settingsMotion,
        detail: `expected ${condition.settingsMotion}, observed ${String(state.storedMotion)}`,
      },
      {
        name: 'every computed-style probe matches the phase / condition contract',
        pass: probes.every((probe) => probe.pass),
        detail: probes
          .map(
            (probe) =>
              `${probe.key}: expected ${probe.expectedState}, observed ${String(probe.actualState)}`,
          )
          .join('; '),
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
        `${phase} ${pageDef.id} ${condition.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      phase,
      route: pageDef.route,
      page: pageDef.id,
      condition: condition.id,
      settingsMotion: condition.settingsMotion,
      systemReduced: condition.systemReduced,
      expectedRootDataMotion: condition.expectedRootDataMotion,
      rootDataMotion: state.rootDataMotion,
      matchMediaMatches: state.matchMediaMatches,
      storedMotion: state.storedMotion,
      probes,
      assertions,
    };
  } finally {
    await context.close();
  }
}

async function captureScreenshot(browser, phase, origin, scenario) {
  const condition = CONDITIONS[0];
  const { context, page, pageErrors, consoleErrors } = await openPage(browser, {
    settingsMotion: condition.settingsMotion,
    systemReduced: condition.systemReduced,
  });
  try {
    if (scenario.kind === 'zhen-sha') {
      await page.clock.install({ time: new Date('2026-01-01T00:00:00.000Z') });
      await page.clock.pauseAt(new Date('2026-01-01T00:00:01.000Z'));
    }
    await page.goto(`${origin}/${scenario.page.route}`, {
      waitUntil: 'networkidle',
    });
    if (scenario.kind === 'zhen-sha') {
      await page.clock.runFor(900);
      await page.clock.runFor(32);
      await page.evaluate(() => {
        const stage = document.querySelector('.zhen-sha-stage');
        if (stage === null) {
          throw new Error('missing zhen-sha stage');
        }
        const rect = stage.getBoundingClientRect();
        if (rect.bottom > window.innerHeight) {
          window.scrollBy(0, Math.ceil(rect.bottom - window.innerHeight + 8));
        }
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = 1500;
        }
      });
      await page.waitForTimeout(120);
    } else {
      await page.waitForSelector(scenario.page.waitFor);
      await settleCapturePaint(page);
    }
    const bytes =
      scenario.kind === 'zhen-sha'
        ? await page.screenshot({ animations: 'allow' })
        : await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const state = await readPageState(page);
    const assertions = [
      {
        name: 'document.documentElement data-motion matches the condition contract',
        pass: state.rootDataMotion === condition.expectedRootDataMotion,
        detail: `expected ${condition.expectedRootDataMotion}, observed ${String(state.rootDataMotion)}`,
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
    if (scenario.kind === 'zhen-sha') {
      const expectedState = phase === 'before' ? 'normal' : 'reduced';
      const observations = await readProbes(page, scenario.page.probes);
      const probes = scenario.page.probes.map((probe) => {
        const observed = observations[probe.key];
        return {
          key: probe.key,
          expectedState,
          actualState: probeState(probe, observed),
          pass: probeState(probe, observed) === expectedState,
          observed,
        };
      });
      assertions.push({
        name: 'decorative motion probes match the phase contract under the in-app reduce preference',
        pass: probes.every((probe) => probe.pass),
        detail: probes
          .map(
            (probe) =>
              `${probe.key}: expected ${probe.expectedState}, observed ${String(probe.actualState)}`,
          )
          .join('; '),
      });
    }
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} ${scenario.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      file: `${phase}-${scenario.id}-${VIEWPORT.width}x${VIEWPORT.height}.png`,
      phase,
      scenario: scenario.id,
      route: scenario.page.route,
      settingsMotion: condition.settingsMotion,
      systemReduced: condition.systemReduced,
      viewport: VIEWPORT,
      theme: SCHEME,
      reducedMotion: 'no-preference',
      rootDataMotion: state.rootDataMotion,
      matchMediaMatches: state.matchMediaMatches,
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

buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

rmSync(resolve(REPO_ROOT, '.plan', 'plan-2029-captures'), {
  recursive: true,
  force: true,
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
      for (const pageDef of PAGES) {
        for (const condition of CONDITIONS) {
          console.log(
            `probing ${phase} ${pageDef.id} ${condition.id}`,
          );
          matrix.push(
            await probePageCondition(browser, phase, origin, pageDef, condition),
          );
        }
      }
      for (const scenario of SCREENSHOTS) {
        console.log(`capturing ${phase} ${scenario.id} screenshot`);
        screenshots.push(
          await captureScreenshot(browser, phase, origin, scenario),
        );
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = SCREENSHOTS.map((scenario) => {
    const beforeShot = byFile.get(
      `before-${scenario.id}-${VIEWPORT.width}x${VIEWPORT.height}.png`,
    );
    const afterShot = byFile.get(
      `after-${scenario.id}-${VIEWPORT.width}x${VIEWPORT.height}.png`,
    );
    check(
      beforeShot !== undefined && afterShot !== undefined,
      `missing Before / After screenshot pair for ${scenario.id}.`,
    );
    const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
    return {
      scenario: scenario.id,
      beforeFile: beforeShot.file,
      afterFile: afterShot.file,
      beforeSha256: beforeShot.sha256,
      afterSha256: afterShot.sha256,
      bytesIdentical,
      visibleVisualDifference: !bytesIdentical,
      note:
        scenario.kind === 'zhen-sha'
          ? 'The decorative CSS loops are paused at the same phase on both trees; the in-app reduce preference intentionally stops them under the new root-attribute mirror, so the motion layer differs while the static design stays the same.'
          : 'Static appearance is unchanged; the in-app reduce preference only changes transition timing, which the computed-style matrix records.',
    };
  });

  const assertions = [
    {
      name: 'every Before / After page / condition computed-style probe matches the contract',
      pass: matrix.every((row) => row.assertions.every((item) => item.pass)),
      detail: `${String(matrix.length)} rows across 2 phases x ${String(PAGES.length)} pages x ${String(CONDITIONS.length)} motion conditions`,
    },
    {
      name: 'static-scene Before / After screenshot pairs are byte-identical',
      pass: comparisons
        .filter((item) => item.scenario !== 'zhen-sha')
        .every((item) => item.bytesIdentical),
      detail: comparisons
        .filter((item) => item.scenario !== 'zhen-sha')
        .map(
          (item) =>
            `${item.scenario}: ${item.beforeSha256 === item.afterSha256 ? 'identical' : 'different'}`,
        )
        .join(', '),
    },
    {
      name: 'the Zhen Sha decorative motion layer differs only because the reduce preference now stops it',
      pass:
        byFile.get('before-zhen-sha-1440x1000.png')?.sha256 !==
        byFile.get('after-zhen-sha-1440x1000.png')?.sha256,
      detail: 'same scenario, viewport, theme, storage seed and paused animation phase',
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
    issue: 'yeahdongcn-mk2/playground#2029',
    subtask: 't1',
    pullRequest: 2060,
    title:
      'Reduced-motion CSS root-attribute mirror Before / After evidence for #2029/t1 (PR #2060)',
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
      pages: PAGES.map((pageDef) => ({
        id: pageDef.id,
        route: pageDef.route,
        probes: pageDef.probes.map((probe) => ({
          key: probe.key,
          selector: probe.selector,
          pseudo: probe.pseudo ?? null,
          reduction: probe.reduction,
        })),
      })),
      conditions: CONDITIONS,
      viewport: VIEWPORT,
      theme: SCHEME,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: DPR,
      motionSettingKey: MOTION_SETTING_KEY,
      reducedDurationSeconds: REDUCED_DURATION_SECONDS,
      onlineBoardNote:
        'src/games/minesweeper/online/client/board.css keeps its original media block and adds the equivalent html[data-motion="reduce"] .online-board__cell transition: none mirror; it is asserted by tests/unit/motion-css.test.ts rather than this runtime capture because the cell board only exists inside an online room.',
    },
    matrix,
    screenshots: screenshots.map(stripBytes),
    comparison: {
      scenarios: comparisons,
      note: 'All screenshots use the same viewport, dark theme, locale, timezone and storage seed (settings.motion=reduce, system prefers-reduced-motion: no-preference) on fixed Before and After product trees. About and Minesweeper static pixels are byte-identical; Zhen Sha pauses its decorative loops at the same phase so the intended reduced-motion difference is visible.',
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
    `wrote ${String(screenshots.length)} screenshots, ${String(matrix.length)} computed-style rows and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}
