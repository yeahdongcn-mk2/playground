#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2031 task t2: the settings page default
 * and adjusted states and the top-bar settings entry.
 *
 * Before: main 108eebe8, the start of the plan work item. The shell has no
 *         settings entry in `.site-nav`, `#/settings` is the unknown route
 *         (the Chinese not-found page), and there is no settings page.
 * After:  origin/main commit 934bba3e, which carries the merged settings page
 *         (`src/app/settings-page.ts` / `.css`), the lazy `#/settings` route
 *         and the top-bar settings entry. This evidence-only subtask changes
 *         no product tree, so the final branch head's product tree equals
 *         934bba3e byte-for-byte. Both reproduction pins are ancestors of
 *         origin/main so a clean clone can expand both trees.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same scenes in the same context (dark theme, no-preference
 * reduced motion, zh-CN, UTC, DPR 1):
 *
 *   - hub: `#/` (top-bar settings entry visible on the lobby)
 *   - settings default: `#/settings` (Before not-found page; After the default
 *     controls: sound on, volume 100, motion system)
 *   - settings adjusted: `#/settings` after real control interaction sets
 *     volume 50, motion "始终减弱" and sound off (After only; Before has no
 *     settings page or controls to adjust)
 *
 * at viewport 1440x1000 and narrow 320x640. The settings states scroll just
 * far enough that the sound, volume and motion controls are all inside the
 * viewport, so the adjusted values are visible at both sizes. Every shot
 * asserts its phase DOM contract, no horizontal overflow, 44px touch targets
 * on the new entry / page controls, persisted storage values, zero
 * fetch / XHR / WebSocket requests and clean page + console errors before
 * capturing.
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2031-before .plan/plan-2031-after
 *   git archive 108eebe897b36d823e141a878645865db4e58a70 | tar -x -C .plan/plan-2031-before
 *   git archive 934bba3eb099e3ee61fd2b2b64793fb302490696 | tar -x -C .plan/plan-2031-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2031/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2031/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2031';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2031-before';
const AFTER_ROOT = '.plan/plan-2031-after';
const DEFAULT_PREVIEW_PORT = 4796;

const BEFORE_COMMIT = '108eebe897b36d823e141a878645865db4e58a70';
const BEFORE_SHORT = '108eebe8';
const AFTER_PRODUCT_COMMIT = '934bba3eb099e3ee61fd2b2b64793fb302490696';
const AFTER_PRODUCT_SHORT = '934bba3e';
const BEFORE_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const AFTER_PRODUCT_TREE_SHA256 =
  '874e9005d776c1adff7f0ef9606da05a08f233283558f142da5aa17eb0dfc3e1';
const BEFORE_PRODUCT_FILE_COUNT = 178;
const AFTER_PRODUCT_FILE_COUNT = 182;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'no-preference';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const HUB_ROUTE = '#/';
const SETTINGS_ROUTE = '#/settings';
const STORAGE_KEYS = Object.freeze({
  sound: 'playground:v1:settings.sound',
  volume: 'playground:v1:settings.volume',
  motion: 'playground:v1:settings.motion',
});
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SCENES = Object.freeze([
  { id: 'hub', route: HUB_ROUTE },
  { id: 'settings', route: SETTINGS_ROUTE },
]);
const SHOT_SPECS = Object.freeze([
  { phase: 'before', scene: 'hub', state: 'default', prefix: 'before-hub' },
  {
    phase: 'before',
    scene: 'settings',
    state: 'default',
    prefix: 'before-settings',
  },
  { phase: 'after', scene: 'hub', state: 'default', prefix: 'after-hub' },
  {
    phase: 'after',
    scene: 'settings',
    state: 'default',
    prefix: 'after-settings-default',
  },
  {
    phase: 'after',
    scene: 'settings',
    state: 'adjusted',
    prefix: 'after-settings-adjusted',
  },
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

/** Read the header entry, sound toggle, route state, settings controls and storage. */
async function readPageState(page) {
  return page.evaluate((keys) => {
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
    const soundToggle = document.querySelector('[data-testid="sound-toggle"]');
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
    const withinViewport = (element) => {
      if (!(element instanceof Element)) {
        return false;
      }
      const box = element.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.left >= -0.5 &&
        box.right <= window.innerWidth + 0.5 &&
        box.top >= -0.5 &&
        box.bottom <= window.innerHeight + 0.5
      );
    };
    const readStorage = (key) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    };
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
        href:
          entry instanceof HTMLAnchorElement
            ? entry.getAttribute('href')
            : null,
        accessibleName:
          entry instanceof HTMLElement
            ? (entry.getAttribute('aria-label') ?? entry.textContent ?? '').trim()
            : null,
        visible: entryVisible,
        rect: entryBox,
        inNav: entry?.closest('.site-nav') !== null && entry !== null,
      },
      soundToggle: {
        exists: soundToggle !== null,
        pressed:
          soundToggle instanceof HTMLElement
            ? soundToggle.getAttribute('aria-pressed')
            : null,
        ariaLabel:
          soundToggle instanceof HTMLElement
            ? soundToggle.getAttribute('aria-label')
            : null,
        title:
          soundToggle instanceof HTMLElement
            ? soundToggle.getAttribute('title')
            : null,
        rect: rectOf(soundToggle),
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
      controlsVisible:
        pageElement instanceof HTMLElement
          ? {
              sound: withinViewport(sound),
              volume: withinViewport(volume),
              motionReduce: withinViewport(motionReduce),
            }
          : null,
      rootDataMotion: root.getAttribute('data-motion'),
      storage: {
        sound: readStorage(keys.sound),
        volume: readStorage(keys.volume),
        motion: readStorage(keys.motion),
      },
      overflow: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      },
      scroll: {
        y: window.scrollY,
        height: root.scrollHeight,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  }, STORAGE_KEYS);
}

/**
 * Scroll just far enough that the sound, volume and motion controls are all in
 * the viewport. At 1440x1000 nothing scrolls; at 320x640 the page scrolls to
 * the controls so the adjusted values are visible in the narrow capture.
 */
async function scrollControlsIntoView(page) {
  await page.evaluate(() => {
    const selectors = [
      '[data-testid="settings-sound"]',
      '[data-testid="settings-volume"]',
      '[data-testid="settings-motion-reduce"]',
    ];
    const boxes = selectors
      .map((selector) => document.querySelector(selector))
      .filter((element) => element instanceof Element)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return {
          top: box.top + window.scrollY,
          bottom: box.bottom + window.scrollY,
        };
      });
    if (boxes.length !== selectors.length) {
      throw new Error('settings controls are missing before scrolling');
    }
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    const margin = 16;
    let targetY = 0;
    if (bottom + margin > window.innerHeight) {
      targetY = Math.max(0, Math.round(bottom + margin - window.innerHeight));
    }
    if (top - margin < targetY) {
      targetY = Math.max(0, Math.round(top - margin));
    }
    window.scrollTo(0, targetY);
  });
  await settleCapturePaint(page);
}

function rectPassesTarget(rect, label, assertions) {
  assertions.push({
    name: `${label} keeps a 44px touch target`,
    pass: rect !== null && rect.width >= 44 && rect.height >= 44,
    detail:
      rect === null
        ? 'element missing'
        : `${rect.width.toFixed(2)}x${rect.height.toFixed(2)}`,
  });
}

function snapshotFromState(state, step) {
  return {
    step,
    storage: state.storage,
    rootDataMotion: state.rootDataMotion,
    soundTogglePressed: state.soundToggle.pressed,
    soundChecked: state.settingsPage.sound?.checked ?? null,
    soundAriaChecked: state.settingsPage.sound?.ariaChecked ?? null,
    volumeValue: state.settingsPage.volume?.value ?? null,
    volumeDisplay: state.settingsPage.volume?.display ?? null,
    motionSystemChecked: state.settingsPage.motionSystem?.checked ?? null,
    motionReduceChecked: state.settingsPage.motionReduce?.checked ?? null,
  };
}

/**
 * Drive the real settings controls: keyboard on the volume range to 50, click
 * the "始终减弱" radio and the sound switch off. Every step must persist the
 * expected storage value and update the rendered control before continuing.
 */
async function adjustSettings(page) {
  const transitions = [
    snapshotFromState(await readPageState(page), 'default'),
  ];
  check(
    transitions[0].volumeValue === '100' &&
      transitions[0].motionSystemChecked === true &&
      transitions[0].soundChecked === true &&
      transitions[0].storage.volume === null &&
      transitions[0].storage.motion === null &&
      transitions[0].storage.sound === null,
    `adjusted capture did not start from the contract defaults: ${JSON.stringify(
      transitions[0],
    )}`,
  );

  const volume = page.locator('[data-testid="settings-volume"]');
  await volume.focus();
  await volume.press('Home');
  for (let index = 0; index < 50; index += 1) {
    await volume.press('ArrowRight');
  }
  const afterVolume = await readPageState(page);
  const volumeSnapshot = snapshotFromState(afterVolume, 'volume-50');
  check(
    volumeSnapshot.storage.volume === '50' &&
      volumeSnapshot.volumeValue === '50' &&
      volumeSnapshot.volumeDisplay === '50',
    `volume interaction did not persist 50: ${JSON.stringify(volumeSnapshot)}`,
  );
  transitions.push(volumeSnapshot);

  await page.locator('[data-testid="settings-motion-reduce"]').check();
  const afterMotion = await readPageState(page);
  const motionSnapshot = snapshotFromState(afterMotion, 'motion-reduce');
  check(
    motionSnapshot.storage.motion === 'reduce' &&
      motionSnapshot.motionReduceChecked === true &&
      motionSnapshot.motionSystemChecked === false &&
      motionSnapshot.rootDataMotion === 'reduce',
    `motion interaction did not apply reduce: ${JSON.stringify(motionSnapshot)}`,
  );
  transitions.push(motionSnapshot);

  // The switch track paints above the visually hidden input, so a real click
  // lands on the label that wraps the input (the label toggles the switch).
  await page.locator('label[for="settings-sound-input"]').click();
  const afterSound = await readPageState(page);
  const soundSnapshot = snapshotFromState(afterSound, 'sound-off');
  check(
    soundSnapshot.storage.sound === 'off' &&
      soundSnapshot.soundChecked === false &&
      soundSnapshot.soundAriaChecked === 'false' &&
      soundSnapshot.soundTogglePressed === 'false',
    `sound interaction did not persist off: ${JSON.stringify(soundSnapshot)}`,
  );
  transitions.push(soundSnapshot);

  return transitions;
}

function buildAssertions(
  phase,
  scene,
  stateId,
  viewport,
  state,
  pageErrors,
  consoleErrors,
  networkRequests,
) {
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
  assertions.push({
    name: 'page made no fetch, XHR or WebSocket requests',
    pass: networkRequests.length === 0,
    detail: networkRequests.join(' | ') || 'none',
  });

  const entry = state.headerEntry;
  const soundToggle = state.soundToggle;
  if (phase === 'before') {
    assertions.push({
      name: 'baseline top bar has no settings entry',
      pass: entry.exists === false,
      detail: `entry exists=${String(entry.exists)}`,
    });
    assertions.push({
      name: 'baseline top bar keeps the sound toggle on',
      pass:
        soundToggle.exists &&
        soundToggle.pressed === 'true' &&
        soundToggle.ariaLabel === '关闭音效' &&
        soundToggle.title === '关闭音效',
      detail: JSON.stringify(soundToggle),
    });
    assertions.push({
      name: 'baseline has no root data-motion mirror',
      pass: state.rootDataMotion === null,
      detail: `rootDataMotion=${JSON.stringify(state.rootDataMotion)}`,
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
    if (stateId === 'default') {
      assertions.push({
        name: 'effective motion follows the system preference with data-motion=system',
        pass: state.rootDataMotion === 'system',
        detail: `rootDataMotion=${JSON.stringify(state.rootDataMotion)}`,
      });
      assertions.push({
        name: 'top-bar sound toggle is pressed on by default',
        pass:
          soundToggle.exists &&
          soundToggle.pressed === 'true' &&
          soundToggle.ariaLabel === '关闭音效' &&
          soundToggle.title === '关闭音效',
        detail: JSON.stringify(soundToggle),
      });
    } else {
      assertions.push({
        name: 'adjusted motion preference sets data-motion=reduce',
        pass: state.rootDataMotion === 'reduce',
        detail: `rootDataMotion=${JSON.stringify(state.rootDataMotion)}`,
      });
      assertions.push({
        name: 'top-bar sound toggle mirrors the adjusted sound off state',
        pass:
          soundToggle.exists &&
          soundToggle.pressed === 'false' &&
          soundToggle.ariaLabel === '开启音效' &&
          soundToggle.title === '开启音效',
        detail: JSON.stringify(soundToggle),
      });
    }
  }

  if (stateId === 'default') {
    assertions.push({
      name: 'settings storage keys stay untouched in the default state',
      pass:
        state.storage.sound === null &&
        state.storage.volume === null &&
        state.storage.motion === null,
      detail: JSON.stringify(state.storage),
    });
  } else {
    assertions.push({
      name: 'settings storage keys persist the adjusted values',
      pass:
        state.storage.sound === 'off' &&
        state.storage.volume === '50' &&
        state.storage.motion === 'reduce',
      detail: JSON.stringify(state.storage),
    });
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
  rectPassesTarget(page.sound?.rect ?? null, 'sound control', assertions);
  rectPassesTarget(page.volume?.rect ?? null, 'volume control', assertions);
  rectPassesTarget(
    page.motionSystem?.rect ?? null,
    'motion system control',
    assertions,
  );
  rectPassesTarget(
    page.motionReduce?.rect ?? null,
    'motion reduce control',
    assertions,
  );
  assertions.push({
    name: 'settings controls keep visible labels',
    pass:
      page.sound?.label === '音效' &&
      page.volume?.label === '音量' &&
      page.motionSystem?.label === '跟随系统' &&
      page.motionReduce?.label === '始终减弱',
    detail: JSON.stringify({
      sound: page.sound?.label ?? null,
      volume: page.volume?.label ?? null,
      motionSystem: page.motionSystem?.label ?? null,
      motionReduce: page.motionReduce?.label ?? null,
    }),
  });
  assertions.push({
    name: 'all three preference controls are inside the viewport',
    pass:
      state.controlsVisible !== null &&
      state.controlsVisible.sound &&
      state.controlsVisible.volume &&
      state.controlsVisible.motionReduce,
    detail: JSON.stringify({
      controlsVisible: state.controlsVisible,
      scroll: state.scroll,
      viewport: state.viewport,
    }),
  });

  if (stateId === 'default') {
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
  } else {
    assertions.push({
      name: 'settings controls render the adjusted values',
      pass:
        page.sound !== null &&
        page.sound.checked === false &&
        page.sound.ariaChecked === 'false' &&
        page.sound.label === '音效' &&
        page.volume !== null &&
        page.volume.type === 'range' &&
        page.volume.value === '50' &&
        page.volume.min === '0' &&
        page.volume.max === '100' &&
        page.volume.step === '1' &&
        page.volume.display === '50' &&
        page.volume.label === '音量' &&
        page.motionSystem !== null &&
        page.motionSystem.checked === false &&
        page.motionSystem.ariaChecked === 'false' &&
        page.motionSystem.label === '跟随系统' &&
        page.motionReduce !== null &&
        page.motionReduce.checked === true &&
        page.motionReduce.ariaChecked === 'true' &&
        page.motionReduce.label === '始终减弱',
      detail: JSON.stringify({
        sound: page.sound,
        volume: page.volume,
        motionSystem: page.motionSystem,
        motionReduce: page.motionReduce,
      }),
    });
  }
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
  const networkRequests = [];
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
  return { context, page, pageErrors, consoleErrors, networkRequests };
}

async function captureShot(browser, phase, origin, spec, viewport) {
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport);
  try {
    const scene = SCENES.find((candidate) => candidate.id === spec.scene);
    check(scene !== undefined, `unknown scene ${spec.scene}`);
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    if (spec.scene === 'hub') {
      await page.waitForSelector('[data-testid="game-card-zhen-sha"]');
    } else if (phase === 'after') {
      await page.waitForSelector('[data-testid="settings-page"]');
    } else {
      await page.waitForSelector('#view .route-error');
    }
    await settleCapturePaint(page);

    let transitions = null;
    if (spec.scene === 'settings' && phase === 'after') {
      if (spec.state === 'adjusted') {
        transitions = await adjustSettings(page);
      }
      await scrollControlsIntoView(page);
    }

    const state = await readPageState(page);
    const assertions = buildAssertions(
      phase,
      spec.scene,
      spec.state,
      viewport,
      state,
      pageErrors,
      consoleErrors,
      networkRequests,
    );
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${phase} ${spec.scene} ${spec.state} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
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
      `${phase} ${spec.scene} ${spec.state} ${viewport.id}: PNG dimensions ${png.width}x${png.height} != ${viewport.width}x${viewport.height}.`,
    );
    return {
      file: `${spec.prefix}-${viewport.id}.png`,
      phase: spec.phase,
      scene: spec.scene,
      stateId: spec.state,
      route: scene.route,
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      dpr: DPR,
      locale: LOCALE,
      timezone: TIMEZONE,
      state,
      transitions,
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

function comparison(kind, scenario, viewport, left, right) {
  const bytesIdentical = left.sha256 === right.sha256;
  return {
    kind,
    scenario,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    beforeFile: left.file,
    afterFile: right.file,
    beforeSha256: left.sha256,
    afterSha256: right.sha256,
    bytesIdentical,
    visibleVisualDifference: !bytesIdentical,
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
      for (const viewport of VIEWPORTS) {
        for (const spec of SHOT_SPECS.filter((item) => item.phase === phase)) {
          console.log(
            `capturing ${spec.phase} ${spec.scene} ${spec.state} ${viewport.width}x${viewport.height}`,
          );
          screenshots.push(
            await captureShot(browser, phase, origin, spec, viewport),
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
  for (const viewport of VIEWPORTS) {
    const hubBefore = byFile.get(`before-hub-${viewport.id}.png`);
    const hubAfter = byFile.get(`after-hub-${viewport.id}.png`);
    const settingsBefore = byFile.get(`before-settings-${viewport.id}.png`);
    const settingsDefault = byFile.get(
      `after-settings-default-${viewport.id}.png`,
    );
    const settingsAdjusted = byFile.get(
      `after-settings-adjusted-${viewport.id}.png`,
    );
    check(
      hubBefore !== undefined &&
        hubAfter !== undefined &&
        settingsBefore !== undefined &&
        settingsDefault !== undefined &&
        settingsAdjusted !== undefined,
      `missing screenshots for comparison at ${viewport.id}.`,
    );
    comparisons.push(
      comparison('before-after', 'hub', viewport, hubBefore, hubAfter),
      comparison(
        'before-after',
        'settings-default',
        viewport,
        settingsBefore,
        settingsDefault,
      ),
      comparison(
        'state-change',
        'settings-adjustment',
        viewport,
        settingsDefault,
        settingsAdjusted,
      ),
    );
  }

  const assertions = [
    {
      name: 'all ten screenshots pass their per-shot DOM, layout, state and touch-target assertions',
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 scenes x 2 viewports (settings has default + adjusted states)`,
    },
    {
      name: 'every Before / After pair shows the settings entry or settings page',
      pass: comparisons
        .filter((item) => item.kind === 'before-after')
        .every((item) => item.visibleVisualDifference && !item.bytesIdentical),
      detail: comparisons
        .filter((item) => item.kind === 'before-after')
        .map(
          (item) =>
            `${item.scenario}@${item.viewportId}: ${item.beforeSha256 === item.afterSha256 ? 'identical' : 'different'}`,
        )
        .join(', '),
    },
    {
      name: 'the adjusted settings state differs visibly from the default state at both viewports',
      pass: comparisons
        .filter((item) => item.kind === 'state-change')
        .every((item) => item.visibleVisualDifference && !item.bytesIdentical),
      detail: comparisons
        .filter((item) => item.kind === 'state-change')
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
    issue: 'yeahdongcn-mk2/playground#2031',
    subtask: 't2',
    title:
      'Settings page default and adjusted states Before / After evidence for #2031/t2',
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
    scenes: SCENES.map((scene) => ({
      id: scene.id,
      route: scene.route,
      states: scene.id === 'hub' ? ['default'] : ['default', 'adjusted'],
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
