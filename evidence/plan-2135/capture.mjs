#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2135 task t0: the settings-page
 * "清空本机数据" two-step confirmation entry, shared reset contract wiring and
 * responsive layout.
 *
 * Before: main baseline 7f78af7e, whose settings page has the three settings
 *         cards but no local-data reset entry or confirmation panel.
 * After:  product commit eb262c4d, which adds the 本机数据 card, the reset
 *         button/confirmation panel, shared resetLocalData wiring and styles.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures `#/settings` at 1440x1000 and 320x640, DPR 1, dark theme, reduced
 * motion, zh-CN and UTC. After also captures the opened confirmation state and
 * drives Cancel, Escape and the confirmation itself on fresh pages.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2135-before .plan/plan-2135-after
 *   git archive 7f78af7e645983b9840681894e88305660d667ea | tar -x -C .plan/plan-2135-before
 *   git archive eb262c4dce457349091976075e97d637a1364f11 | tar -x -C .plan/plan-2135-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2135/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2135/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2135';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2135-before';
const AFTER_ROOT = '.plan/plan-2135-after';
const DEFAULT_PREVIEW_PORT = 4796;

const BEFORE_COMMIT = '7f78af7e645983b9840681894e88305660d667ea';
const BEFORE_SHORT = '7f78af7e';
const AFTER_PRODUCT_COMMIT = 'eb262c4dce457349091976075e97d637a1364f11';
const AFTER_PRODUCT_SHORT = 'eb262c4d';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d7f82567caf6f29d76690f07b58f37344bbb98810c13faaeb5025089ffc9eb1';
const AFTER_PRODUCT_TREE_SHA256 =
  '19c531041aed00dc5c1798111f132d73c3904c03a40edd13805596d037497af7';
const BEFORE_PRODUCT_FILE_COUNT = 185;
const AFTER_PRODUCT_FILE_COUNT = 185;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SETTINGS_ROUTE = '#/settings';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SHOTS = Object.freeze([
  { phase: 'before', scene: 'settings', stateId: 'default', prefix: 'before-settings' },
  { phase: 'after', scene: 'settings', stateId: 'default', prefix: 'after-settings' },
  { phase: 'after', scene: 'settings', stateId: 'confirm', prefix: 'after-confirm' },
]);
const SEEDED_KEYS = Object.freeze([
  ['playground:v1:report.history', '{"version":1,"entries":[]}'],
  ['playground:v1:snake.best.normal', '12'],
]);
const INTERACTION_KEYS = Object.freeze([
  ['playground:v1:report.history', '{"version":1,"entries":[]}'],
  ['playground:v1:snake.best.normal', '12'],
  ['playground:v1:settings.volume', '55'],
  ['other-app:keep', 'keep'],
  ['playground:v10:keep', 'keep10'],
]);
const EXISTING_CONTROL_IDS = Object.freeze([
  'settings-sound',
  'settings-volume',
  'settings-motion-system',
  'settings-motion-reduce',
  'settings-home',
]);
const CAPTURE_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET]);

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
  let stats = null;
  try {
    stats = lstatSync(link);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      throw error;
    }
  }
  if (stats !== null) {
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

function installCaptureProbe(page) {
  return page.addInitScript(() => {
    const probe = { fetch: 0, xhr: 0, ws: 0 };
    window.__plan2135Probe = probe;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      probe.fetch += 1;
      return nativeFetch(...args);
    };
    const nativeOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function patchedOpen(...args) {
      probe.xhr += 1;
      return nativeOpen.apply(this, args);
    };
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = function PatchedWebSocket(...args) {
      probe.ws += 1;
      return new NativeWebSocket(...args);
    };
    window.WebSocket.prototype = NativeWebSocket.prototype;
  });
}

async function seedStorage(page, pairs) {
  await page.evaluate((entries) => {
    for (const [key, value] of entries) {
      localStorage.setItem(key, value);
    }
  }, pairs);
}

async function readPageState(page) {
  return page.evaluate((existingIds) => {
    const probe = window.__plan2135Probe ?? { fetch: 0, xhr: 0, ws: 0 };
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
    const isVisible = (element) => {
      if (!(element instanceof HTMLElement)) {
        return false;
      }
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        box.width > 0 &&
        box.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };
    const describe = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      return {
        tagName: element.tagName,
        type: element.getAttribute('type'),
        testId: element.getAttribute('data-testid'),
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        role: element.getAttribute('role'),
        disabled: element instanceof HTMLButtonElement ? element.disabled : null,
        tabIndex: element.tabIndex,
        rect: rectOf(element),
        visible: isVisible(element),
      };
    };
    const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
    const reset = byTestId('settings-reset');
    const confirm = byTestId('settings-reset-confirm');
    const status = byTestId('settings-reset-status');
    const alert = byTestId('settings-reset-alert');
    const existing = existingIds.map((id) => ({
      testId: id,
      ...describe(byTestId(id)),
    }));
    const interactive = [
      ...document.querySelectorAll(
        '#view a[href], #view button, #view input, #view select, #view textarea, ' +
          '.site-header a, .site-header button',
      ),
    ]
      .filter(isVisible)
      .map((element) => ({
        tagName: element.tagName,
        testId: element.getAttribute('data-testid'),
        rect: rectOf(element),
      }));
    const active = document.activeElement;
    const root = document.documentElement;
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        keys.push(key);
      }
    }
    keys.sort();
    return {
      title: document.title,
      settingsPageExists: byTestId('settings-page') !== null,
      bodyText: (document.body.textContent ?? '').replace(/\s+/g, ' ').trim(),
      reset: reset instanceof HTMLElement
        ? {
            ...describe(reset),
            expanded: reset.getAttribute('aria-expanded'),
            hidden: reset.hidden,
          }
        : null,
      confirm: confirm instanceof HTMLElement
        ? { ...describe(confirm), hidden: confirm.hidden }
        : null,
      confirmYes: describe(byTestId('settings-reset-confirm-yes')),
      confirmCancel: describe(byTestId('settings-reset-cancel')),
      status: status instanceof HTMLElement
        ? { found: true, role: status.getAttribute('role'), text: status.textContent ?? '' }
        : { found: false, role: null, text: '' },
      alert: alert instanceof HTMLElement
        ? { found: true, role: alert.getAttribute('role'), text: alert.textContent ?? '' }
        : { found: false, role: null, text: '' },
      existing,
      interactive,
      activeElement: {
        tagName: active instanceof HTMLElement ? active.tagName : null,
        testId: active instanceof HTMLElement ? active.getAttribute('data-testid') : null,
      },
      overflow: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      storage: { keys, length: keys.length },
      probe: {
        fetch: probe.fetch,
        xhr: probe.xhr,
        ws: probe.ws,
      },
      marker: window.__plan2135Marker ?? null,
      origin: window.location.origin,
      url: window.location.href,
    };
  }, EXISTING_CONTROL_IDS);
}

function overlaps(a, b) {
  if (a === null || b === null) {
    return false;
  }
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function targetPasses(rect, label, assertions) {
  const pass = rect !== null && rect.width >= 44 && rect.height >= 44;
  assertions.push({
    name: `${label} hit area is at least 44x44 CSS px`,
    pass,
    detail: rect === null ? 'missing' : `${rect.width}x${rect.height}`,
  });
}

function commonAssertions(viewport, state, pageErrors, consoleErrors, networkRequests) {
  return [
    {
      name: 'viewport matches the captured size',
      pass:
        state.viewport.width === viewport.width &&
        state.viewport.height === viewport.height,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${state.viewport.width}x${state.viewport.height}`,
    },
    {
      name: 'document has no horizontal scroll',
      pass: state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
      detail: `scrollWidth=${state.overflow.scrollWidth}, clientWidth=${state.overflow.clientWidth}`,
    },
    {
      name: 'page emitted no pageerror',
      pass: pageErrors.length === 0,
      detail: pageErrors.length === 0 ? 'none' : pageErrors.join(' | '),
    },
    {
      name: 'page emitted no console.error',
      pass: consoleErrors.length === 0,
      detail: consoleErrors.length === 0 ? 'none' : consoleErrors.join(' | '),
    },
    {
      name: 'page itself issued no fetch, XHR or WebSocket',
      pass:
        state.probe.fetch === 0 &&
        state.probe.xhr === 0 &&
        state.probe.ws === 0 &&
        networkRequests.length === 0,
      detail: `fetch=${state.probe.fetch}, xhr=${state.probe.xhr}, ws=${state.probe.ws}, requests=${networkRequests.length}`,
    },
  ];
}

function existingControlsPresent(state) {
  return EXISTING_CONTROL_IDS.every((id) => {
    const control = state.existing.find((item) => item.testId === id);
    return control !== undefined && control.visible === true;
  });
}

function buildAssertions(phase, stateId, viewport, state, pageErrors, consoleErrors, networkRequests) {
  const assertions = commonAssertions(
    viewport,
    state,
    pageErrors,
    consoleErrors,
    networkRequests,
  );
  assertions.push({
    name: 'settings page rendered its existing controls',
    pass:
      state.settingsPageExists === true &&
      existingControlsPresent(state) &&
      state.storage.length === (phase === 'after' && stateId === 'confirm' ? SEEDED_KEYS.length : 0),
    detail: `settingsPage=${String(state.settingsPageExists)}, existing=${String(existingControlsPresent(state))}, keys=${JSON.stringify(state.storage.keys)}`,
  });

  if (phase === 'before') {
    assertions.push({
      name: 'baseline has no local-data reset entry or confirmation panel',
      pass:
        state.reset === null &&
        state.confirm === null &&
        state.confirmYes === null &&
        state.confirmCancel === null &&
        state.status.found === false &&
        state.alert.found === false &&
        !state.bodyText.includes('清空本机数据') &&
        !state.bodyText.includes('本机数据'),
      detail: `reset=${String(state.reset !== null)}, confirm=${String(state.confirm !== null)}, hasCopy=${String(state.bodyText.includes('清空本机数据'))}`,
    });
    return assertions;
  }

  if (stateId === 'default') {
    assertions.push({
      name: 'After default renders the 本机数据 card entry with collapsed confirmation',
      pass:
        state.reset !== null &&
        state.reset.tagName === 'BUTTON' &&
        state.reset.type === 'button' &&
        state.reset.text === '清空本机数据' &&
        state.reset.expanded === 'false' &&
        state.reset.visible === true &&
        state.confirm !== null &&
        state.confirm.hidden === true &&
        state.confirm.visible === false &&
        state.confirmYes !== null &&
        state.confirmYes.text === '确认清空' &&
        state.confirmCancel !== null &&
        state.confirmCancel.text === '取消' &&
        state.bodyText.includes('本机数据'),
      detail: JSON.stringify({
        reset: state.reset,
        confirmHidden: state.confirm?.hidden,
        yes: state.confirmYes?.text,
        cancel: state.confirmCancel?.text,
      }),
    });
    assertions.push({
      name: 'status and alert live regions exist with their roles and stay empty',
      pass:
        state.status.found === true &&
        state.status.role === 'status' &&
        state.status.text === '' &&
        state.alert.found === true &&
        state.alert.role === 'alert' &&
        state.alert.text === '',
      detail: JSON.stringify({ status: state.status, alert: state.alert }),
    });
    targetPasses(state.reset?.rect ?? null, 'Reset trigger', assertions);
    return assertions;
  }

  assertions.push({
    name: 'opened confirmation explains the deleted data and keeps the reset trigger marked',
    pass:
      state.reset !== null &&
      state.reset.expanded === 'true' &&
      state.confirm !== null &&
      state.confirm.hidden === false &&
      state.confirm.visible === true &&
      state.confirm.text.includes('本机最高分') &&
      state.confirm.text.includes('战绩册') &&
      state.confirm.text.includes('每日打卡') &&
      state.confirm.text.includes('成就') &&
      state.confirm.text.includes('幽灵') &&
      state.confirm.text.includes('未完成续玩') &&
      state.confirm.text.includes('设置') &&
      state.confirm.text.includes('不会碰其他应用的数据'),
    detail: `expanded=${String(state.reset?.expanded)}, hidden=${String(state.confirm?.hidden)}, text=${JSON.stringify(state.confirm?.text)}`,
  });
  assertions.push({
    name: 'confirmation buttons are native enabled buttons named 确认清空 and 取消',
    pass:
      state.confirmYes !== null &&
      state.confirmYes.tagName === 'BUTTON' &&
      state.confirmYes.type === 'button' &&
      state.confirmYes.text === '确认清空' &&
      state.confirmYes.disabled === false &&
      state.confirmYes.visible === true &&
      state.confirmCancel !== null &&
      state.confirmCancel.tagName === 'BUTTON' &&
      state.confirmCancel.type === 'button' &&
      state.confirmCancel.text === '取消' &&
      state.confirmCancel.disabled === false &&
      state.confirmCancel.visible === true,
    detail: JSON.stringify({ yes: state.confirmYes, cancel: state.confirmCancel }),
  });
  assertions.push({
    name: 'status and alert live regions keep their roles and stay empty before confirmation',
    pass:
      state.status.found === true &&
      state.status.role === 'status' &&
      state.status.text === '' &&
      state.alert.found === true &&
      state.alert.role === 'alert' &&
      state.alert.text === '',
    detail: JSON.stringify({ status: state.status, alert: state.alert }),
  });
  targetPasses(state.reset?.rect ?? null, 'Reset trigger', assertions);
  targetPasses(state.confirmYes?.rect ?? null, 'Confirm button', assertions);
  targetPasses(state.confirmCancel?.rect ?? null, 'Cancel button', assertions);
  assertions.push({
    name: 'opening the confirmation keeps focus on the reset trigger',
    pass:
      state.activeElement.tagName === 'BUTTON' &&
      state.activeElement.testId === 'settings-reset',
    detail: `active=${String(state.activeElement.tagName)} testid=${String(state.activeElement.testId)}`,
  });
  const existingOverlaps = state.existing.filter((control) =>
    overlaps(state.confirm?.rect ?? null, control.rect),
  );
  assertions.push({
    name: 'confirmation panel does not overlap existing settings controls',
    pass: existingOverlaps.length === 0,
    detail:
      existingOverlaps.length === 0
        ? `checked ${String(state.existing.length)} controls`
        : existingOverlaps.map((control) => control.testId).join(', '),
  });
  assertions.push({
    name: 'opening the confirmation deleted no local storage keys',
    pass:
      state.storage.keys.length === SEEDED_KEYS.length &&
      SEEDED_KEYS.every(([key]) => state.storage.keys.includes(key)),
    detail: JSON.stringify(state.storage.keys),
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
  const networkRequests = [];
  let navigations = 0;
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
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      navigations += 1;
    }
  });
  await installCaptureProbe(page);
  return { context, page, pageErrors, consoleErrors, networkRequests, getNavigations: () => navigations };
}

async function gotoSettings(page, origin) {
  await page.goto(`${origin}/${SETTINGS_ROUTE}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="settings-page"]');
  await page.waitForSelector('[data-testid="settings-home"]');
}

async function captureShot(browser, origin, spec, viewport) {
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport);
  try {
    await gotoSettings(page, origin);
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    if (spec.phase === 'after' && spec.stateId === 'confirm') {
      await seedStorage(page, SEEDED_KEYS);
      await page.click('[data-testid="settings-reset"]');
      await page.waitForSelector('[data-testid="settings-reset-confirm"]:not([hidden])');
      await page
        .locator('[data-testid="settings-reset-confirm"]')
        .scrollIntoViewIfNeeded();
    }
    await settleCapturePaint(page);
    const state = await readPageState(page);
    const assertions = buildAssertions(
      spec.phase,
      spec.stateId,
      viewport,
      state,
      pageErrors,
      consoleErrors,
      networkRequests,
    );
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${spec.phase} ${spec.stateId} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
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
      `${spec.phase} ${spec.stateId} ${viewport.id}: PNG dimensions ${png.width}x${png.height} != ${viewport.width}x${viewport.height}.`,
    );
    return {
      file: `${spec.prefix}-${viewport.id}.png`,
      phase: spec.phase,
      scene: spec.scene,
      stateId: spec.stateId,
      route: SETTINGS_ROUTE,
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

async function storageKeys(page) {
  return page.evaluate(() => {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        keys.push(key);
      }
    }
    keys.sort();
    return keys;
  });
}

async function activeTestId(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return null;
    }
    return active.getAttribute('data-testid');
  });
}

async function panelState(page) {
  return page.evaluate(() => {
    const reset = document.querySelector('[data-testid="settings-reset"]');
    const confirm = document.querySelector('[data-testid="settings-reset-confirm"]');
    const yes = document.querySelector('[data-testid="settings-reset-confirm-yes"]');
    const status = document.querySelector('[data-testid="settings-reset-status"]');
    const alert = document.querySelector('[data-testid="settings-reset-alert"]');
    return {
      expanded: reset instanceof HTMLElement ? reset.getAttribute('aria-expanded') : null,
      hidden: confirm instanceof HTMLElement ? confirm.hidden : null,
      yesDisabled: yes instanceof HTMLButtonElement ? yes.disabled : null,
      statusText: status instanceof HTMLElement ? status.textContent ?? '' : null,
      alertText: alert instanceof HTMLElement ? alert.textContent ?? '' : null,
      url: window.location.href,
      marker: window.__plan2135Marker ?? null,
      probe: window.__plan2135Probe ?? { fetch: 0, xhr: 0, ws: 0 },
    };
  });
}

async function runInteractions(browser, origin, viewport) {
  const {
    context,
    page,
    pageErrors,
    consoleErrors,
    networkRequests,
    getNavigations,
  } = await openPage(browser, viewport);
  try {
    await gotoSettings(page, origin);
    const initialUrl = page.url();
    const baseNavigations = getNavigations();
    await seedStorage(page, INTERACTION_KEYS);
    const seededKeys = (await storageKeys(page)).sort();

    await page.click('[data-testid="settings-reset"]');
    const opened = await panelState(page);
    const activeOnOpen = await activeTestId(page);
    const keysAfterOpen = await storageKeys(page);

    await page.keyboard.press('Tab');
    const afterTab1 = await activeTestId(page);
    await page.keyboard.press('Tab');
    const afterTab2 = await activeTestId(page);
    await page.keyboard.press('Tab');
    const afterTab3 = await activeTestId(page);

    await page.click('[data-testid="settings-reset-cancel"]');
    const cancelled = await panelState(page);
    const activeAfterCancel = await activeTestId(page);
    const keysAfterCancel = await storageKeys(page);

    await page.click('[data-testid="settings-reset"]');
    await page.keyboard.press('Escape');
    const escaped = await panelState(page);
    const activeAfterEscape = await activeTestId(page);
    const keysAfterEscape = await storageKeys(page);

    await page.click('[data-testid="settings-reset"]');
    await page.evaluate(() => {
      window.__plan2135Marker = 'alive';
    });
    await page.click('[data-testid="settings-reset-confirm-yes"]');
    const confirmed = await panelState(page);
    const activeAfterConfirm = await activeTestId(page);
    const keysAfterConfirm = await storageKeys(page);
    const navigationsAfter = getNavigations();

    const assertions = [
      {
        name: 'opening the confirmation does not delete any storage key and leaves focus on the trigger',
        pass:
          opened.expanded === 'true' &&
          opened.hidden === false &&
          activeOnOpen === 'settings-reset' &&
          JSON.stringify(keysAfterOpen) === JSON.stringify(seededKeys),
        detail: `expanded=${String(opened.expanded)}, hidden=${String(opened.hidden)}, active=${String(activeOnOpen)}, keys=${JSON.stringify(keysAfterOpen)}`,
      },
      {
        name: 'natural focus order runs reset trigger -> 确认清空 -> 取消 -> 返回大厅',
        pass:
          afterTab1 === 'settings-reset-confirm-yes' &&
          afterTab2 === 'settings-reset-cancel' &&
          afterTab3 === 'settings-home',
        detail: `tab1=${String(afterTab1)}, tab2=${String(afterTab2)}, tab3=${String(afterTab3)}`,
      },
      {
        name: 'Cancel collapses only the confirmation, returns focus and deletes no key',
        pass:
          cancelled.expanded === 'false' &&
          cancelled.hidden === true &&
          activeAfterCancel === 'settings-reset' &&
          JSON.stringify(keysAfterCancel) === JSON.stringify(seededKeys),
        detail: `expanded=${String(cancelled.expanded)}, hidden=${String(cancelled.hidden)}, active=${String(activeAfterCancel)}, keys=${JSON.stringify(keysAfterCancel)}`,
      },
      {
        name: 'Escape collapses only the confirmation, returns focus and deletes no key',
        pass:
          escaped.expanded === 'false' &&
          escaped.hidden === true &&
          activeAfterEscape === 'settings-reset' &&
          JSON.stringify(keysAfterEscape) === JSON.stringify(seededKeys),
        detail: `expanded=${String(escaped.expanded)}, hidden=${String(escaped.hidden)}, active=${String(activeAfterEscape)}, keys=${JSON.stringify(keysAfterEscape)}`,
      },
      {
        name: 'Confirm disables the button immediately, clears only playground:v1 keys and announces the removed count',
        pass:
          confirmed.expanded === 'false' &&
          confirmed.hidden === true &&
          confirmed.yesDisabled === true &&
          confirmed.statusText === '已清空 3 条' &&
          confirmed.alertText === '' &&
          activeAfterConfirm === 'settings-reset' &&
          JSON.stringify(keysAfterConfirm) ===
            JSON.stringify(['other-app:keep', 'playground:v10:keep']),
        detail: `expanded=${String(confirmed.expanded)}, hidden=${String(confirmed.hidden)}, disabled=${String(confirmed.yesDisabled)}, status=${JSON.stringify(confirmed.statusText)}, alert=${JSON.stringify(confirmed.alertText)}, active=${String(activeAfterConfirm)}, keys=${JSON.stringify(keysAfterConfirm)}`,
      },
      {
        name: 'interactions do not refresh, navigate or issue page fetch/XHR/WebSocket requests',
        pass:
          confirmed.url === initialUrl &&
          confirmed.marker === 'alive' &&
          navigationsAfter === baseNavigations &&
          confirmed.probe.fetch === 0 &&
          confirmed.probe.xhr === 0 &&
          confirmed.probe.ws === 0 &&
          networkRequests.length === 0 &&
          pageErrors.length === 0 &&
          consoleErrors.length === 0,
        detail: `urlUnchanged=${String(confirmed.url === initialUrl)}, marker=${String(confirmed.marker)}, navigations=${String(navigationsAfter - baseNavigations)}, fetch=${confirmed.probe.fetch}, xhr=${confirmed.probe.xhr}, ws=${confirmed.probe.ws}, networkRequests=${networkRequests.length}, pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`,
      },
    ];
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `after interactions ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      phase: 'after',
      scene: 'settings',
      viewportId: viewport.id,
      assertions,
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
  const interactions = [];
  for (const [phase, tree, port] of [
    ['before', beforeTree, BEFORE_PORT],
    ['after', afterTree, AFTER_PORT],
  ]) {
    const origin = `http://127.0.0.1:${port}`;
    const server = startPreview(tree, port);
    try {
      await waitForPreviewServer(server, { origin, port });
      for (const viewport of VIEWPORTS) {
        for (const spec of SHOTS.filter((item) => item.phase === phase)) {
          console.log(
            `capturing ${phase} ${spec.stateId} ${viewport.width}x${viewport.height}`,
          );
          screenshots.push(await captureShot(browser, origin, spec, viewport));
        }
        if (phase === 'after') {
          console.log(`asserting interactions ${viewport.width}x${viewport.height}`);
          interactions.push(await runInteractions(browser, origin, viewport));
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
    const beforeShot = byFile.get(`before-settings-${viewport.id}.png`);
    const afterShot = byFile.get(`after-settings-${viewport.id}.png`);
    check(
      beforeShot !== undefined && afterShot !== undefined,
      `missing Before / After settings screenshot pair for ${viewport.id}.`,
    );
    const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
    comparisons.push({
      scenario: 'settings',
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

  const assertions = [
    {
      name: 'all six screenshots pass their DOM, layout, accessibility and overlap assertions',
      pass: screenshots.every((shot) => shot.assertions.every((item) => item.pass)),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 viewports plus After opened confirmation`,
    },
    {
      name: 'both After interaction runs pass Cancel, Escape, focus order, confirmation and side-effect checks',
      pass: interactions.every((entry) => entry.assertions.every((item) => item.pass)),
      detail: `${String(interactions.length)} interaction runs`,
    },
    {
      name: 'every Before / After settings pair shows the new local-data entry',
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
    issue: 'yeahdongcn-mk2/playground#2135',
    subtask: 't0',
    title:
      'Settings local-data reset confirmation Before / After evidence for #2135/t0',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    scenario:
      'Both fixed product trees build and serve the real settings route; Before shows the existing settings cards only, After shows the 本机数据 card and its opened two-step confirmation. No DOM or CSS is mocked.',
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
    scenes: [{ id: 'settings', route: SETTINGS_ROUTE }],
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    interactions,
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
