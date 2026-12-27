#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2111 task t1: the shell-wide
 * "new version ready" update prompt.
 *
 * Before: main baseline 3fd5bd2a, which has the #2115 update controller and
 *         non-blocking registration but no prompt component, so the waiting
 *         update scenario renders nothing.
 * After:  product commit de6a05c7, which adds the prompt component, subscribes
 *         it to the controller and mounts it between the sticky header and the
 *         route view.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. The same waiting
 * update scenario is installed before the page boots in both phases: a real
 * `installed` waiting worker and a non-null controller are provided on
 * `navigator.serviceWorker` through a pre-page stub, so the production build's
 * own `registerPwa()` / controller / shell wiring run unchanged. Real Chromium
 * captures `#/` (hub with the top-bar settings entry and interactive cards) and
 * `#/games/minesweeper` (game with its announcer and controls) at 1440x1000 and
 * 320x640, DPR 1, dark theme, reduced motion, zh-CN and UTC.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2111-before .plan/plan-2111-after
 *   git archive 3fd5bd2ae4c49bba22986995584710bb5ebd1d7d | tar -x -C .plan/plan-2111-before
 *   git archive de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b | tar -x -C .plan/plan-2111-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2111/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2111/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2111';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2111-before';
const AFTER_ROOT = '.plan/plan-2111-after';
const DEFAULT_PREVIEW_PORT = 4796;

const BEFORE_COMMIT = '3fd5bd2ae4c49bba22986995584710bb5ebd1d7d';
const BEFORE_SHORT = '3fd5bd2a';
const AFTER_PRODUCT_COMMIT = 'de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b';
const AFTER_PRODUCT_SHORT = 'de6a05c7';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d5e70c32548cb19972c09e0f3133a393d287217fb3a4d72a29c3f7063bc0e54';
const AFTER_PRODUCT_TREE_SHA256 =
  '379218de5a754a0d763e61f195cc20e8731ccdc58389da8514c5d53b9bed040a';
const BEFORE_PRODUCT_FILE_COUNT = 183;
const AFTER_PRODUCT_FILE_COUNT = 184;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SCENES = Object.freeze([
  { id: 'hub', route: '#/', wait: '[data-testid="game-card-zhen-sha"]' },
  {
    id: 'game',
    route: '#/games/minesweeper',
    wait: '[data-testid="minesweeper-game"]',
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

/**
 * Install the waiting-update scenario and network probes before app scripts run.
 * The production build still calls `registerPwa()` and renders itself; only the
 * browser service-worker container is replaced so a waiting version exists
 * deterministically without staging a second service worker version.
 */
function installWaitingUpdateScenario(page) {
  return page.addInitScript(() => {
    const probe = {
      messages: [],
      fetch: 0,
      xhr: 0,
      ws: 0,
    };
    window.__pwaProbe = probe;
    const waitingWorker = {
      state: 'installed',
      postMessage(message) {
        probe.messages.push(message);
      },
      addEventListener() {},
    };
    const registration = {
      waiting: waitingWorker,
      installing: null,
      addEventListener() {},
    };
    const serviceWorker = {
      controller: {},
      register() {
        return Promise.resolve(registration);
      },
      addEventListener() {},
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() {
        return serviceWorker;
      },
    });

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

/** Read the prompt, announcer, settings entry and visible interactive rects. */
async function readPageState(page) {
  return page.evaluate(() => {
    const probe = window.__pwaProbe ?? { messages: [], fetch: 0, xhr: 0, ws: 0 };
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
    const describeControl = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      return {
        tagName: element.tagName,
        testId: element.getAttribute('data-testid'),
        type: element.getAttribute('type'),
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ariaLabel: element.getAttribute('aria-label'),
        role: element.getAttribute('role'),
        disabled: element instanceof HTMLButtonElement ? element.disabled : null,
        tabIndex: element.tabIndex,
        hasAutofocus: element.hasAttribute('autofocus'),
        rect: rectOf(element),
        visible: isVisible(element),
      };
    };
    const prompt = document.querySelector('[data-testid="pwa-update"]');
    const message = document.querySelector('[data-testid="pwa-update-message"]');
    const apply = document.querySelector('[data-testid="pwa-update-apply"]');
    const dismiss = document.querySelector('[data-testid="pwa-update-dismiss"]');
    const settings = document.querySelector(
      '.site-nav [data-testid="enter-settings"]',
    );
    const announcer = document.querySelector('[data-testid="announcer"]');
    const interactive = [
      ...document.querySelectorAll(
        '#view a[href], #view button, #view input, #view select, #view textarea, ' +
          '#view [role="button"], .site-header a, .site-header button',
      ),
    ]
      .filter(isVisible)
      .map((element) => ({
        tagName: element.tagName,
        testId: element.getAttribute('data-testid'),
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
        rect: rectOf(element),
      }));
    const active = document.activeElement;
    const root = document.documentElement;
    return {
      title: document.title,
      bodyTextHasReadyCopy: (document.body.textContent ?? '').includes('新版本已就绪'),
      prompt: {
        exists: prompt !== null,
        tagName: prompt instanceof HTMLElement ? prompt.tagName : null,
        role: prompt instanceof HTMLElement ? prompt.getAttribute('role') : null,
        ariaLabel:
          prompt instanceof HTMLElement ? prompt.getAttribute('aria-label') : null,
        ariaModal:
          prompt instanceof HTMLElement ? prompt.getAttribute('aria-modal') : null,
        hidden: prompt instanceof HTMLElement ? prompt.hidden : null,
        visible: isVisible(prompt),
        rect: rectOf(prompt),
        betweenHeaderAndView:
          prompt instanceof HTMLElement &&
          prompt.previousElementSibling?.classList.contains('site-header') === true &&
          prompt.nextElementSibling?.id === 'view',
        text: prompt instanceof HTMLElement ? prompt.textContent ?? '' : '',
      },
      message: {
        exists: message !== null,
        role: message instanceof HTMLElement ? message.getAttribute('role') : null,
        ariaLive:
          message instanceof HTMLElement ? message.getAttribute('aria-live') : null,
        text: message instanceof HTMLElement ? message.textContent ?? '' : '',
      },
      apply: describeControl(apply),
      dismiss: describeControl(dismiss),
      settingsEntry: {
        exists: settings !== null,
        visible: isVisible(settings),
        rect: rectOf(settings),
      },
      announcer: {
        exists: announcer !== null,
        ariaLive:
          announcer instanceof HTMLElement ? announcer.getAttribute('aria-live') : null,
        rect: rectOf(announcer),
      },
      interactive,
      activeElement: {
        tagName: active instanceof HTMLElement ? active.tagName : null,
        testId: active instanceof HTMLElement ? active.getAttribute('data-testid') : null,
        insidePrompt:
          prompt instanceof HTMLElement && active instanceof Node
            ? prompt.contains(active)
            : false,
      },
      overflow: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      probe: {
        messages: probe.messages.length,
        messageTypes: probe.messages.map((message) => message?.type ?? null),
        fetch: probe.fetch,
        xhr: probe.xhr,
        ws: probe.ws,
      },
    };
  });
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

function buildAssertions(phase, sceneId, viewport, state, pageErrors, consoleErrors) {
  const assertions = [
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
      pass: state.probe.fetch === 0 && state.probe.xhr === 0 && state.probe.ws === 0,
      detail: `fetch=${state.probe.fetch}, xhr=${state.probe.xhr}, ws=${state.probe.ws}`,
    },
  ];

  if (phase === 'before') {
    assertions.push({
      name: 'baseline has no update prompt in the waiting update scenario',
      pass:
        state.prompt.exists === false &&
        state.prompt.visible === false &&
        state.bodyTextHasReadyCopy === false,
      detail: `prompt.exists=${String(state.prompt.exists)}, visible=${String(state.prompt.visible)}, readyCopy=${String(state.bodyTextHasReadyCopy)}`,
    });
    assertions.push({
      name: 'baseline has the normal shell with the settings entry',
      pass:
        state.settingsEntry.exists === true &&
        state.settingsEntry.visible === true &&
        state.announcer.exists === (sceneId === 'game'),
      detail: `settings=${String(state.settingsEntry.exists)}, announcer=${String(state.announcer.exists)}`,
    });
    return assertions;
  }

  assertions.push({
    name: 'production waiting update shows the prompt with the ready copy',
    pass:
      state.prompt.exists === true &&
      state.prompt.visible === true &&
      state.prompt.hidden === false &&
      state.prompt.text.includes('新版本已就绪') &&
      state.message.text.includes('新版本已就绪'),
    detail: `exists=${String(state.prompt.exists)}, visible=${String(state.prompt.visible)}, hidden=${String(state.prompt.hidden)}, text=${JSON.stringify(state.message.text)}`,
  });
  assertions.push({
    name: 'prompt is a labelled non-modal region between header and view',
    pass:
      state.prompt.role === 'region' &&
      typeof state.prompt.ariaLabel === 'string' &&
      state.prompt.ariaLabel.length > 0 &&
      state.prompt.ariaModal === null &&
      state.prompt.tagName !== 'DIALOG' &&
      state.prompt.betweenHeaderAndView === true,
    detail: `role=${String(state.prompt.role)}, label=${String(state.prompt.ariaLabel)}, aria-modal=${String(state.prompt.ariaModal)}, between=${String(state.prompt.betweenHeaderAndView)}`,
  });
  assertions.push({
    name: 'prompt message is a polite live region',
    pass:
      state.message.exists === true &&
      state.message.role === 'status' &&
      state.message.ariaLive === 'polite',
    detail: `role=${String(state.message.role)}, aria-live=${String(state.message.ariaLive)}`,
  });
  assertions.push({
    name: 'Apply is a native enabled button named 刷新升级',
    pass:
      state.apply !== null &&
      state.apply.tagName === 'BUTTON' &&
      state.apply.type === 'button' &&
      state.apply.text === '刷新升级' &&
      state.apply.disabled === false &&
      state.apply.tabIndex === 0 &&
      state.apply.hasAutofocus === false,
    detail: `tag=${String(state.apply?.tagName)}, type=${String(state.apply?.type)}, text=${String(state.apply?.text)}, disabled=${String(state.apply?.disabled)}, tabIndex=${String(state.apply?.tabIndex)}`,
  });
  assertions.push({
    name: 'Dismiss is a native enabled button named 稍后',
    pass:
      state.dismiss !== null &&
      state.dismiss.tagName === 'BUTTON' &&
      state.dismiss.type === 'button' &&
      state.dismiss.text === '稍后' &&
      state.dismiss.disabled === false &&
      state.dismiss.tabIndex === 0 &&
      state.dismiss.hasAutofocus === false,
    detail: `tag=${String(state.dismiss?.tagName)}, type=${String(state.dismiss?.type)}, text=${String(state.dismiss?.text)}, disabled=${String(state.dismiss?.disabled)}, tabIndex=${String(state.dismiss?.tabIndex)}`,
  });
  targetPasses(state.apply?.rect ?? null, 'Apply button', assertions);
  targetPasses(state.dismiss?.rect ?? null, 'Dismiss button', assertions);
  assertions.push({
    name: 'showing the prompt did not steal focus into it',
    pass: state.activeElement.insidePrompt === false,
    detail: `active=${String(state.activeElement.tagName)} testid=${String(state.activeElement.testId)}`,
  });
  assertions.push({
    name: 'prompt does not overlap the visible settings entry',
    pass: !overlaps(state.prompt.rect, state.settingsEntry.rect),
    detail: `prompt=${JSON.stringify(state.prompt.rect)}, settings=${JSON.stringify(state.settingsEntry.rect)}`,
  });
  if (state.announcer.exists) {
    assertions.push({
      name: 'prompt does not overlap the game announcer',
      pass: !overlaps(state.prompt.rect, state.announcer.rect),
      detail: `prompt=${JSON.stringify(state.prompt.rect)}, announcer=${JSON.stringify(state.announcer.rect)}`,
    });
  }
  const overlapsInteractive = state.interactive.filter((control) =>
    overlaps(state.prompt.rect, control.rect),
  );
  assertions.push({
    name: 'prompt does not overlap visible interactive controls',
    pass: overlapsInteractive.length === 0,
    detail:
      overlapsInteractive.length === 0
        ? `checked ${String(state.interactive.length)} controls`
        : overlapsInteractive
            .map((control) => `${String(control.tagName)}:${String(control.testId)}`)
            .join(', '),
  });
  assertions.push({
    name: 'prompt issued no update message before interaction',
    pass: state.probe.messages === 0,
    detail: `messages=${String(state.probe.messages)}`,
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
  await installWaitingUpdateScenario(page);
  return { context, page, pageErrors, consoleErrors };
}

async function gotoScene(page, origin, scene) {
  await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector(scene.wait);
  if (scene.id === 'game') {
    await page.waitForSelector('[data-testid="announcer"]');
  }
  if (scene.id === 'hub' && scene.route === '#/') {
    await page.waitForSelector('.site-nav [data-testid="enter-settings"]');
  }
}

async function captureShot(browser, phase, origin, scene, viewport) {
  const { context, page, pageErrors, consoleErrors } = await openPage(
    browser,
    viewport,
  );
  try {
    await gotoScene(page, origin, scene);
    if (phase === 'after') {
      await page.waitForSelector('[data-testid="pwa-update"]:not([hidden])');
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

/**
 * Drive Dismiss, reload and Apply on a fresh After page in the same scenario.
 * The capture container records success without emitting controllerchange, so
 * Apply should message the waiting worker exactly once and stay disabled.
 */
async function runInteractions(browser, origin, scene, viewport) {
  const { context, page, pageErrors, consoleErrors } = await openPage(
    browser,
    viewport,
  );
  try {
    await gotoScene(page, origin, scene);
    await page.waitForSelector('[data-testid="pwa-update"]:not([hidden])');
    const beforeUrl = page.url();

    await page.click('[data-testid="pwa-update-dismiss"]');
    const dismissed = await page.evaluate(() => {
      const prompt = document.querySelector('[data-testid="pwa-update"]');
      const probe = window.__pwaProbe;
      return {
        hidden: prompt instanceof HTMLElement ? prompt.hidden : null,
        messages: probe.messages.length,
        url: window.location.href,
      };
    });

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector(scene.wait);
    await page.waitForSelector('[data-testid="pwa-update"]:not([hidden])');
    const afterReload = await page.evaluate(() => {
      const prompt = document.querySelector('[data-testid="pwa-update"]');
      return {
        hidden: prompt instanceof HTMLElement ? prompt.hidden : null,
        visible: prompt instanceof HTMLElement && prompt.getBoundingClientRect().height > 0,
      };
    });

    await page.click('[data-testid="pwa-update-apply"]');
    const applied = await page.evaluate(() => {
      const apply = document.querySelector('[data-testid="pwa-update-apply"]');
      const probe = window.__pwaProbe;
      return {
        disabled: apply instanceof HTMLButtonElement ? apply.disabled : null,
        messages: probe.messages.length,
        messageTypes: probe.messages.map((message) => message?.type ?? null),
        fetch: probe.fetch,
        xhr: probe.xhr,
        ws: probe.ws,
        url: window.location.href,
      };
    });

    const assertions = [
      {
        name: 'Dismiss hides the prompt without messaging or reloading',
        pass:
          dismissed.hidden === true &&
          dismissed.messages === 0 &&
          dismissed.url === beforeUrl,
        detail: `hidden=${String(dismissed.hidden)}, messages=${String(dismissed.messages)}, urlUnchanged=${String(dismissed.url === beforeUrl)}`,
      },
      {
        name: 'Reloading the page shows the still-waiting update again',
        pass: afterReload.hidden === false && afterReload.visible === true,
        detail: `hidden=${String(afterReload.hidden)}, visible=${String(afterReload.visible)}`,
      },
      {
        name: 'Apply disables immediately and messages the waiting worker once',
        pass:
          applied.disabled === true &&
          applied.messages === 1 &&
          applied.messageTypes[0] === 'PWA_SKIP_WAITING',
        detail: `disabled=${String(applied.disabled)}, messages=${String(applied.messages)}, types=${JSON.stringify(applied.messageTypes)}`,
      },
      {
        name: 'interactions stay free of page fetch, XHR, WebSocket and console errors',
        pass:
          applied.fetch === 0 &&
          applied.xhr === 0 &&
          applied.ws === 0 &&
          pageErrors.length === 0 &&
          consoleErrors.length === 0,
        detail: `fetch=${String(applied.fetch)}, xhr=${String(applied.xhr)}, ws=${String(applied.ws)}, pageErrors=${String(pageErrors.length)}, consoleErrors=${String(consoleErrors.length)}`,
      },
    ];
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `after ${scene.id} ${viewport.id} interaction: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    return {
      phase: 'after',
      scene: scene.id,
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
        for (const scene of SCENES) {
          console.log(
            `capturing ${phase} ${scene.id} ${viewport.width}x${viewport.height}`,
          );
          screenshots.push(
            await captureShot(browser, phase, origin, scene, viewport),
          );
          if (phase === 'after') {
            interactions.push(
              await runInteractions(browser, origin, scene, viewport),
            );
          }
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
      name: 'all eight screenshots pass their DOM, layout, accessibility and overlap assertions',
      pass: screenshots.every((shot) => shot.assertions.every((item) => item.pass)),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 scenes x 2 viewports`,
    },
    {
      name: 'all four After interaction runs pass Dismiss, reload, Apply and side-effect checks',
      pass: interactions.every((entry) => entry.assertions.every((item) => item.pass)),
      detail: `${String(interactions.length)} interaction runs`,
    },
    {
      name: 'every Before / After pair shows the new prompt',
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
    issue: 'yeahdongcn-mk2/playground#2111',
    subtask: 't1',
    title:
      'Shell new-version update prompt Before / After evidence for #2111/t1',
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
      'A real installed waiting worker and non-null controller are provided on navigator.serviceWorker before app scripts run; the production build registerPwa()/controller/shell wiring runs unchanged.',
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
