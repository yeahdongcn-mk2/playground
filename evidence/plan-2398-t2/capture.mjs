#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2398 task t2: the about page (`#/about`)
 * and settings page (`#/settings`) under the large and xlarge body text scales
 * from PR #2414.
 *
 * Before: main baseline ecf083e1, which already mirrors `settings.textScale`
 *         onto `<html data-text-scale>` and raises the root to 20 / 24px, but
 *         has no about / settings page adaptation rules.
 * After:  PR #2414 synced branch merge commit a5746d64, whose product tree is
 *         current main ecf083e1 merged with the PR product commit c20b5e74.
 *         Relative to Before its product tree adds only the scoped large /
 *         xlarge rules in `about-page.css` and `settings-page.css`. Those
 *         rules let the feature grid, steps, next-game card, switch / radio
 *         labels, volume row and reset confirmation wrap and stay inside their
 *         cards while keeping 44px touch targets.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * validated by product-tree digest / file count, built and served inside the
 * fixed Playwright container. The same seeded local settings (text scale,
 * reduced motion, sound off, volume 65) are installed before the page boots in
 * both phases; only the product build differs. Real Chromium captures both
 * pages at 1440x1000 and 320x640, DPR 1, dark theme, reduced motion, zh-CN and
 * UTC. Seven scenes cover the adapted blocks: `about-features`, `about-steps`,
 * `about-next`, `settings-sound`, `settings-volume`, `settings-motion` and
 * `settings-reset` (reset confirmation opened before capture).
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2398-t2-before .plan/plan-2398-t2-after
 *   git archive ecf083e16261bc93b09ae154633c3c3316e5386e | tar -x -C .plan/plan-2398-t2-before
 *   git archive a5746d6468a07558267b5e2e115e682f20e7ca37 | tar -x -C .plan/plan-2398-t2-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2398-t2/capture.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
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

const SCRIPT_NAME = 'evidence/plan-2398-t2/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2398-t2';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2398-t2-before';
const AFTER_ROOT = '.plan/plan-2398-t2-after';
const DEFAULT_PREVIEW_PORT = 4800;

const BEFORE_COMMIT = 'ecf083e16261bc93b09ae154633c3c3316e5386e';
const BEFORE_SHORT = 'ecf083e1';
// Fixed After is the synced branch merge commit whose product tree is captured
// (current main ecf083e1 + PR product commit c20b5e74); the report keeps the
// afterProductCommit field name used by the plan-2416 evidence schema.
const AFTER_PRODUCT_COMMIT = 'a5746d6468a07558267b5e2e115e682f20e7ca37';
const AFTER_PRODUCT_SHORT = 'a5746d64';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849';
const AFTER_PRODUCT_TREE_SHA256 =
  '473aa5f367a9670935201bdaa701c8ead12018503d6d74e0ff289a1580c45dac';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER = 'Large text scale (Issue #2398)';
const ABOUT_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .about-page .feature-grid';
const SETTINGS_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .settings-volume__row';

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const SEEDED_VOLUME = '65';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const TEXT_SCALES = Object.freeze([
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
]);
const ABOUT_TOKENS = Object.freeze([
  '这个街机厅是怎么造的',
  '共享框架做了什么',
  '主循环与场景',
  '2D / 3D 扩展',
  '三步跑起来',
  '框架使用说明',
  '下一款 你的游戏',
  '等待接入',
]);
const SETTINGS_TOKENS = Object.freeze([
  '设置',
  '音效',
  '音量',
  '动画',
  '跟随系统',
  '始终减弱',
  '清空本机数据',
]);
const SCENES = Object.freeze([
  {
    id: 'about-features',
    kind: 'about',
    route: '#/about',
    wait: '[data-testid="about-features"]',
    scrollTo: '#about-features',
    action: null,
    tokens: ABOUT_TOKENS,
  },
  {
    id: 'about-steps',
    kind: 'about',
    route: '#/about',
    wait: '[data-testid="about-quick-start"]',
    scrollTo: '#about-start',
    action: null,
    tokens: ABOUT_TOKENS,
  },
  {
    id: 'about-next',
    kind: 'about',
    route: '#/about',
    wait: '[data-testid="about-next"]',
    scrollTo: '#about-next',
    action: null,
    tokens: ABOUT_TOKENS,
  },
  {
    id: 'settings-sound',
    kind: 'settings',
    route: '#/settings',
    wait: '[data-testid="settings-sound"]',
    scrollTo: '.settings-card[aria-labelledby="settings-sound-title"]',
    action: null,
    tokens: SETTINGS_TOKENS,
  },
  {
    id: 'settings-volume',
    kind: 'settings',
    route: '#/settings',
    wait: '[data-testid="settings-volume"]',
    scrollTo: '.settings-card[aria-labelledby="settings-volume-title"]',
    action: null,
    tokens: SETTINGS_TOKENS,
  },
  {
    id: 'settings-motion',
    kind: 'settings',
    route: '#/settings',
    wait: '[data-testid="settings-motion-reduce"]',
    scrollTo: '.settings-motion',
    action: null,
    tokens: SETTINGS_TOKENS,
  },
  {
    id: 'settings-reset',
    kind: 'settings',
    route: '#/settings',
    wait: '[data-testid="settings-reset"]',
    scrollTo: '[data-testid="settings-reset-confirm"]',
    action: 'open-reset-confirm',
    tokens: SETTINGS_TOKENS,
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
  let linkExists = true;
  try {
    lstatSync(link);
  } catch {
    linkExists = false;
  }
  if (linkExists) {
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


function checkSourceMarkers(phase, tree) {
  const root = absoluteRoot(tree.root);
  const aboutCss = readFileSync(
    join(root, 'src', 'app', 'about-page.css'),
    'utf8',
  );
  const settingsCss = readFileSync(
    join(root, 'src', 'app', 'settings-page.css'),
    'utf8',
  );
  const present = {
    about:
      aboutCss.includes(ADAPTATION_MARKER) &&
      aboutCss.includes(ABOUT_ADAPTATION_MARKER),
    settings:
      settingsCss.includes(ADAPTATION_MARKER) &&
      settingsCss.includes(SETTINGS_ADAPTATION_MARKER),
  };
  if (phase === 'before') {
    check(
      !present.about && !present.settings,
      `Before tree ${tree.short} unexpectedly contains the #2398 about/settings adaptation marker.`,
    );
  } else {
    check(
      present.about && present.settings,
      `After tree ${tree.short} is missing the #2398 about/settings adaptation marker.`,
    );
  }
  return present;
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

function paethPredictor(left, up, upLeft) {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  return pb <= pc ? up : upLeft;
}

function decodePng(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'pixel comparison expected a PNG',
  );
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9];
      const compression = data[10];
      const filterMethod = data[11];
      const interlace = data[12];
      check(
        bitDepth === 8 &&
          (colorType === 2 || colorType === 6) &&
          compression === 0 &&
          filterMethod === 0 &&
          interlace === 0,
        `unsupported PNG header: bitDepth=${String(bitDepth)}, colorType=${String(colorType)}, interlace=${String(interlace)}`,
      );
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += length + 12;
  }
  check(
    width > 0 && height > 0 && idat.length > 0,
    'PNG is missing IHDR or IDAT chunks',
  );
  const channels = colorType === 6 ? 4 : 3;
  const rowBytes = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  check(
    raw.length === height * (rowBytes + 1),
    `PNG decompressed size ${String(raw.length)} != expected ${String(height * (rowBytes + 1))}`,
  );
  const pixels = Buffer.alloc(height * rowBytes);
  let cursor = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor];
    cursor += 1;
    const source = raw.subarray(cursor, cursor + rowBytes);
    cursor += rowBytes;
    const current = pixels.subarray(y * rowBytes, (y + 1) * rowBytes);
    const previous =
      y === 0 ? null : pixels.subarray((y - 1) * rowBytes, y * rowBytes);
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= channels ? current[x - channels] : 0;
      const up = previous === null ? 0 : previous[x];
      const upLeft =
        previous !== null && x >= channels ? previous[x - channels] : 0;
      const value = source[x];
      if (filter === 0) current[x] = value;
      else if (filter === 1) current[x] = (value + left) & 0xff;
      else if (filter === 2) current[x] = (value + up) & 0xff;
      else if (filter === 3) current[x] = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        current[x] = (value + paethPredictor(left, up, upLeft)) & 0xff;
      } else {
        check(false, `unsupported PNG filter type ${String(filter)} on row ${String(y)}`);
      }
    }
  }
  return { width, height, channels, pixels };
}

function comparePngPixels(beforeBytes, afterBytes) {
  const before = decodePng(beforeBytes);
  const after = decodePng(afterBytes);
  check(
    before.width === after.width && before.height === after.height,
    `PNG dimensions differ: ${String(before.width)}x${String(before.height)} vs ${String(after.width)}x${String(after.height)}`,
  );
  const threshold = 8;
  let changedPixels = 0;
  let pixelsOverThreshold = 0;
  let maxChannelDelta = 0;
  for (let y = 0; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const beforeIndex = (y * before.width + x) * before.channels;
      const afterIndex = (y * after.width + x) * after.channels;
      let pixelDelta = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const delta = Math.abs(
          before.pixels[beforeIndex + channel] -
            after.pixels[afterIndex + channel],
        );
        if (delta > pixelDelta) pixelDelta = delta;
      }
      if (pixelDelta > 0) changedPixels += 1;
      if (pixelDelta > threshold) pixelsOverThreshold += 1;
      if (pixelDelta > maxChannelDelta) maxChannelDelta = pixelDelta;
    }
  }
  return {
    threshold,
    totalPixels: before.width * before.height,
    changedPixels,
    pixelsOverThreshold,
    maxChannelDelta,
  };
}


function seededEntries(textScale) {
  return {
    'playground:v1:settings.textScale': textScale.id,
    'playground:v1:settings.motion': 'reduce',
    'playground:v1:settings.sound': 'off',
    'playground:v1:settings.volume': SEEDED_VOLUME,
  };
}

function installProbeAndSeed(page, entries) {
  return page.addInitScript((seeded) => {
    const probe = { fetch: 0, xhr: 0, ws: 0 };
    window.__plan2398t2Probe = probe;
    window.__plan2398t2Marker = 'alive';
    if (sessionStorage.getItem('__plan2398t2Seeded') !== '1') {
      for (const [key, value] of Object.entries(seeded)) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem('__plan2398t2Seeded', '1');
    }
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
  }, entries);
}

async function openPage(browser, viewport, entries) {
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
  await installProbeAndSeed(page, entries);
  await page.clock.setFixedTime(FIXED_NOW_MS);
  return { context, page, pageErrors, consoleErrors, networkRequests };
}

async function readPageState(page, scene, textScale, viewport) {
  return page.evaluate(
    ({
      sceneKind,
      expectedRootPx,
      expectedTextScale,
      tokens,
      expectedResetOpen,
      expectedVolume,
      viewportWidth,
    }) => {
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
          !element.hidden &&
          box.width > 0 &&
          box.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden'
        );
      };
      const trackCount = (value) =>
        value
          .trim()
          .split(/\s+/)
          .filter((token) => token.length > 0).length;
      const describeElement = (element, containerSelectors) => {
        const rect = rectOf(element);
        const style = getComputedStyle(element);
        const container =
          containerSelectors === null
            ? null
            : element.closest(containerSelectors);
        const containerRect = rectOf(container);
        const isInline = style.display === 'inline';
        const clipped =
          !isInline &&
          (element.scrollWidth > element.clientWidth + 2 ||
            (style.overflowY !== 'visible' &&
              element.scrollHeight > element.clientHeight + 2));
        const withinContainer =
          rect !== null &&
          containerRect !== null &&
          rect.left >= containerRect.left - 1 &&
          rect.right <= containerRect.right + 1 &&
          rect.top >= containerRect.top - 1 &&
          rect.bottom <= containerRect.bottom + 1;
        const className =
          typeof element.className === 'string' ? element.className.trim() : '';
        const label =
          element.getAttribute('data-testid') ??
          `${element.tagName.toLowerCase()}${className === '' ? '' : `.${className.split(/\s+/).join('.')}`}`;
        return {
          label,
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
          display: style.display,
          rect,
          clipped,
          scroll: {
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
          },
          withinContainer,
          withinViewportHorizontally:
            rect !== null &&
            rect.left >= -1 &&
            rect.right <= document.documentElement.clientWidth + 1,
        };
      };

      const root = document.documentElement;
      const rootStyle = getComputedStyle(root);
      const pageRoot = document.querySelector(
        sceneKind === 'about' ? '.about-page' : '.settings-page',
      );
      const interactiveSelectors =
        'a[href], button, [role="button"], input:not([type="hidden"]), select, textarea';
      const interactiveTargets = pageRoot
        ? [...pageRoot.querySelectorAll(interactiveSelectors)]
            .filter(isVisible)
            .map((element) => {
              const rect = rectOf(element);
              return {
                tagName: element.tagName,
                testId: element.getAttribute('data-testid'),
                className:
                  typeof element.className === 'string' ? element.className : '',
                text: (element.textContent ?? '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 60),
                rect,
                meets44:
                  rect !== null && rect.width >= 44 && rect.height >= 44,
              };
            })
        : [];

      const signature = {
        rootTextScale: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
      };
      let selectedElements = [];
      let about = null;
      let settings = null;

      if (sceneKind === 'about') {
        const aboutRoot = document.querySelector('.about-page');
        const aboutStyle =
          aboutRoot instanceof HTMLElement ? getComputedStyle(aboutRoot) : null;
        const featureGrid = document.querySelector('.about-page .feature-grid');
        const featureGridStyle =
          featureGrid instanceof HTMLElement
            ? getComputedStyle(featureGrid)
            : null;
        const nextGrid = document.querySelector(
          '.about-page__next .game-grid',
        );
        const nextGridStyle =
          nextGrid instanceof HTMLElement ? getComputedStyle(nextGrid) : null;
        const nextCard = document.querySelector(
          '[data-testid="about-next-game"]',
        );
        const noteLink = document.querySelector(
          '.about-page .section-note a',
        );
        const stepStrong = document.querySelector(
          '.about-page .steps strong',
        );
        const stepSpan = document.querySelector('.about-page .steps span');
        const home = document.querySelector('[data-testid="about-home"]');
        const aboutRect = rectOf(aboutRoot);
        signature.about = {
          pageFontSize: aboutStyle?.fontSize ?? null,
          pageWidth: aboutRect?.width ?? null,
          featureGridColumns: featureGridStyle?.gridTemplateColumns ?? null,
          featureGridTracks:
            featureGridStyle === null
              ? null
              : trackCount(featureGridStyle.gridTemplateColumns),
          nextGameGridColumns: nextGridStyle?.gridTemplateColumns ?? null,
          nextGameGridTracks:
            nextGridStyle === null
              ? null
              : trackCount(nextGridStyle.gridTemplateColumns),
          nextCardWidth: rectOf(nextCard)?.width ?? null,
          noteLinkDisplay:
            noteLink instanceof HTMLElement
              ? getComputedStyle(noteLink).display
              : null,
          noteLinkMinHeight:
            noteLink instanceof HTMLElement
              ? getComputedStyle(noteLink).minHeight
              : null,
          noteLinkHeight: rectOf(noteLink)?.height ?? null,
          stepStrongMinWidth:
            stepStrong instanceof HTMLElement
              ? getComputedStyle(stepStrong).minWidth
              : null,
          stepSpanMinWidth:
            stepSpan instanceof HTMLElement
              ? getComputedStyle(stepSpan).minWidth
              : null,
          homeMinHeight:
            home instanceof HTMLElement
              ? getComputedStyle(home).minHeight
              : null,
          homeMinWidth:
            home instanceof HTMLElement
              ? getComputedStyle(home).minWidth
              : null,
        };
        about = {
          heading:
            document.querySelector('h1')?.textContent?.trim() ?? null,
          featureCount: document.querySelectorAll('.about-page .feature-card')
            .length,
          featureTitles: [
            ...document.querySelectorAll('.about-page .feature-card h3'),
          ].map((element) => (element.textContent ?? '').trim()),
          stepCount: document.querySelectorAll('.about-page .steps li')
            .length,
          stepTitles: [
            ...document.querySelectorAll('.about-page .steps strong'),
          ].map((element) => (element.textContent ?? '').trim()),
          nextCardCount: document.querySelectorAll(
            '[data-testid="about-next-game"]',
          ).length,
          nextCardTitle:
            document
              .querySelector('[data-testid="about-next-game"] h3')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim() ?? null,
          noteLinkText: (noteLink?.textContent ?? '').trim(),
          homeText: (home?.textContent ?? '').trim(),
        };
        selectedElements = [
          ...document.querySelectorAll(
            '.about-page h1, .about-page__lede, .about-page .panel-kicker, ' +
              '.about-page .section-heading h2, .about-page .section-heading > p, ' +
              '.about-page .feature-index, .about-page .feature-card h3, ' +
              '.about-page .feature-card p, .about-page .steps strong, ' +
              '.about-page .steps span, .about-page .section-note, ' +
              '.about-page .section-note a, .about-page .code-card pre, ' +
              '.about-page .game-card h3, .about-page .game-card p, ' +
              '.about-page .game-card-cta, .about-page__home',
          ),
        ]
          .filter(isVisible)
          .map((element) =>
            describeElement(
              element,
              '.feature-card, .section-heading, .steps, .section-note, ' +
                '.code-card, .game-card, .about-page__footer, ' +
                '.about-page__header, .about-page',
            ),
          );
      } else {
        const settingsRoot = document.querySelector('.settings-page');
        const settingsStyle =
          settingsRoot instanceof HTMLElement
            ? getComputedStyle(settingsRoot)
            : null;
        const switchLabel = document.querySelector('.settings-switch__label');
        const choiceText = document.querySelector('.settings-choice__text');
        const volumeRow = document.querySelector('.settings-volume__row');
        const volumeInput = document.querySelector(
          '[data-testid="settings-volume"]',
        );
        const volumeValue = document.querySelector(
          '[data-testid="settings-volume-value"]',
        );
        const volumeUnit = document.querySelector('.settings-volume__unit');
        const resetButton = document.querySelector(
          '[data-testid="settings-reset"]',
        );
        const resetConfirm = document.querySelector(
          '[data-testid="settings-reset-confirm"]',
        );
        const resetYes = document.querySelector(
          '[data-testid="settings-reset-confirm-yes"]',
        );
        const resetCancel = document.querySelector(
          '[data-testid="settings-reset-cancel"]',
        );
        const home = document.querySelector('[data-testid="settings-home"]');
        const motionSystem = document.querySelector(
          '[data-testid="settings-motion-system"]',
        );
        const motionReduce = document.querySelector(
          '[data-testid="settings-motion-reduce"]',
        );
        const soundInput = document.querySelector(
          '[data-testid="settings-sound"]',
        );
        const resetConfirmStyle =
          resetConfirm instanceof HTMLElement
            ? getComputedStyle(resetConfirm)
            : null;
        signature.settings = {
          pageFontSize: settingsStyle?.fontSize ?? null,
          switchLabelFontSize:
            switchLabel instanceof HTMLElement
              ? getComputedStyle(switchLabel).fontSize
              : null,
          switchLabelMinWidth:
            switchLabel instanceof HTMLElement
              ? getComputedStyle(switchLabel).minWidth
              : null,
          switchLabelOverflowWrap:
            switchLabel instanceof HTMLElement
              ? getComputedStyle(switchLabel).overflowWrap
              : null,
          choiceTextFontSize:
            choiceText instanceof HTMLElement
              ? getComputedStyle(choiceText).fontSize
              : null,
          choiceTextMinWidth:
            choiceText instanceof HTMLElement
              ? getComputedStyle(choiceText).minWidth
              : null,
          volumeRowFlexWrap:
            volumeRow instanceof HTMLElement
              ? getComputedStyle(volumeRow).flexWrap
              : null,
          volumeInputFlexBasis:
            volumeInput instanceof HTMLElement
              ? getComputedStyle(volumeInput).flexBasis
              : null,
          volumeInputMinHeight:
            volumeInput instanceof HTMLElement
              ? getComputedStyle(volumeInput).minHeight
              : null,
          volumeValueFlex:
            volumeValue instanceof HTMLElement
              ? getComputedStyle(volumeValue).flex
              : null,
          volumeUnitFlex:
            volumeUnit instanceof HTMLElement
              ? getComputedStyle(volumeUnit).flex
              : null,
          resetButtonMinWidth:
            resetButton instanceof HTMLElement
              ? getComputedStyle(resetButton).minWidth
              : null,
          resetButtonMinHeight:
            resetButton instanceof HTMLElement
              ? getComputedStyle(resetButton).minHeight
              : null,
          resetConfirmDisplay: resetConfirmStyle?.display ?? null,
          resetConfirmMaxWidth: resetConfirmStyle?.maxWidth ?? null,
          resetYesWhiteSpace:
            resetYes instanceof HTMLElement
              ? getComputedStyle(resetYes).whiteSpace
              : null,
          resetYesMinWidth:
            resetYes instanceof HTMLElement
              ? getComputedStyle(resetYes).minWidth
              : null,
          resetYesMinHeight:
            resetYes instanceof HTMLElement
              ? getComputedStyle(resetYes).minHeight
              : null,
          resetCancelMinWidth:
            resetCancel instanceof HTMLElement
              ? getComputedStyle(resetCancel).minWidth
              : null,
          resetCancelMinHeight:
            resetCancel instanceof HTMLElement
              ? getComputedStyle(resetCancel).minHeight
              : null,
          resetButtonExpanded:
            resetButton instanceof HTMLElement
              ? resetButton.getAttribute('aria-expanded')
              : null,
          homeMinWidth:
            home instanceof HTMLElement
              ? getComputedStyle(home).minWidth
              : null,
          homeMinHeight:
            home instanceof HTMLElement
              ? getComputedStyle(home).minHeight
              : null,
        };
        settings = {
          heading:
            document.querySelector('h1')?.textContent?.trim() ?? null,
          switchLabel: (switchLabel?.textContent ?? '').trim(),
          soundChecked:
            soundInput instanceof HTMLInputElement ? soundInput.checked : null,
          volumeLabel:
            document
              .querySelector('.settings-volume__label')
              ?.textContent?.trim() ?? null,
          volumeValue: (volumeValue?.textContent ?? '').trim(),
          volumeUnit: (volumeUnit?.textContent ?? '').trim(),
          motionLabels: [
            ...document.querySelectorAll('.settings-choice__text'),
          ].map((element) => (element.textContent ?? '').trim()),
          motionSystemChecked:
            motionSystem instanceof HTMLInputElement
              ? motionSystem.checked
              : null,
          motionReduceChecked:
            motionReduce instanceof HTMLInputElement
              ? motionReduce.checked
              : null,
          resetOpen:
            resetConfirm instanceof HTMLElement
              ? !resetConfirm.hidden &&
                getComputedStyle(resetConfirm).display !== 'none'
              : false,
          resetButtonExpanded:
            resetButton instanceof HTMLElement
              ? resetButton.getAttribute('aria-expanded')
              : null,
          resetConfirmText: (resetConfirm?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 160),
          resetConfirmButtons: [
            ...(resetConfirm?.querySelectorAll('button') ?? []),
          ].map((element) =>
            (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
          ),
        };
        selectedElements = [
          ...document.querySelectorAll(
            '.settings-page h1, .settings-page__lede, ' +
              '.settings-card__hint, .settings-card__head h2, ' +
              '.settings-switch__label, .settings-volume__label, ' +
              '.settings-volume__value, .settings-volume__unit, ' +
              '.settings-choice__text, [data-testid="settings-reset"], ' +
              '[data-testid="settings-reset-confirm"] > p, ' +
              '[data-testid="settings-reset-confirm"] .button, ' +
              '.settings-page__home',
          ),
        ]
          .filter(isVisible)
          .map((element) =>
            describeElement(
              element,
              '.settings-card, .settings-switch, .settings-volume__row, ' +
                '.settings-choice, [data-testid="settings-reset-confirm"], ' +
                '.settings-page__footer, .settings-page__header, .settings-page',
            ),
          );
      }

      const probe = window.__plan2398t2Probe ?? { fetch: 0, xhr: 0, ws: 0 };
      const pageRootElement = pageRoot instanceof Element ? pageRoot : null;
      const shellOverflow =
        pageRootElement === null
          ? []
          : [...document.querySelectorAll('body *')]
              .filter((element) => {
                if (!(element instanceof HTMLElement)) return false;
                if (
                  element === pageRootElement ||
                  pageRootElement.contains(element)
                ) {
                  return false;
                }
                const style = getComputedStyle(element);
                if (
                  element.hidden ||
                  style.display === 'none' ||
                  style.visibility === 'hidden'
                ) {
                  return false;
                }
                const box = element.getBoundingClientRect();
                return (
                  box.width > 0 &&
                  box.height > 0 &&
                  box.right >
                    document.documentElement.clientWidth + 1
                );
              })
              .slice(0, 12)
              .map((element) => {
                const className =
                  typeof element.className === 'string'
                    ? element.className.trim()
                    : '';
                return {
                  label:
                    element.getAttribute('data-testid') ||
                    element.id ||
                    `${element.tagName.toLowerCase()}${className === '' ? '' : `.${className.split(/\s+/).join('.')}`}`,
                  rect: rectOf(element),
                  scrollWidth: element.scrollWidth,
                  clientWidth: element.clientWidth,
                };
              });
      return {
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        marker: window.__plan2398t2Marker ?? null,
        rootTextScale: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
        expectedRootPx,
        expectedTextScale,
        overflow: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        pageOverflow:
          pageRootElement === null
            ? null
            : {
                scrollWidth: pageRootElement.scrollWidth,
                clientWidth: pageRootElement.clientWidth,
              },
        shellOverflow,
        tokens: Object.fromEntries(
          tokens.map((token) => [token, document.body.innerText.includes(token)]),
        ),
        expectedResetOpen,
        expectedVolume,
        about,
        settings,
        selectedElements,
        interactiveTargets,
        signature,
        storage: {
          textScale: localStorage.getItem('playground:v1:settings.textScale'),
          motion: localStorage.getItem('playground:v1:settings.motion'),
          sound: localStorage.getItem('playground:v1:settings.sound'),
          volume: localStorage.getItem('playground:v1:settings.volume'),
        },
        probe,
        viewportWidth,
      };
    },
    {
      sceneKind: scene.kind,
      expectedRootPx: textScale.rootPx,
      expectedTextScale: textScale.id,
      tokens: scene.tokens,
      expectedResetOpen: scene.action === 'open-reset-confirm',
      expectedVolume: SEEDED_VOLUME,
      viewportWidth: viewport.width,
    },
  );
}

const EXPECTED_FEATURE_TITLES = Object.freeze([
  '主循环与场景',
  '资源加载',
  '输入统一',
  '渲染适配',
  '页面壳',
  '2D / 3D 扩展',
]);
const EXPECTED_STEP_TITLES = Object.freeze(['安装', '启动', '构建']);

function contentCheck(scene, state) {
  const tokensOk = Object.values(state.tokens).every(Boolean);
  if (scene.kind === 'about') {
    const about = state.about;
    return {
      name: 'about page renders the six framework features, three steps and next-game card',
      pass:
        tokensOk &&
        about !== null &&
        about.heading === '这个街机厅是怎么造的' &&
        about.featureCount === 6 &&
        EXPECTED_FEATURE_TITLES.every(
          (title, index) => about.featureTitles[index] === title,
        ) &&
        about.stepCount === 3 &&
        EXPECTED_STEP_TITLES.every(
          (title, index) => about.stepTitles[index] === title,
        ) &&
        about.nextCardCount === 1 &&
        (about.nextCardTitle ?? '').includes('你的游戏') &&
        about.noteLinkText === '框架使用说明' &&
        about.homeText === '返回大厅',
      detail: JSON.stringify({ tokens: state.tokens, about }),
    };
  }
  const settings = state.settings;
  const expectedOpen = scene.action === 'open-reset-confirm';
  return {
    name: 'settings page renders the seeded settings and the requested reset-confirmation state',
    pass:
      tokensOk &&
      settings !== null &&
      settings.heading === '设置' &&
      settings.switchLabel === '音效' &&
      settings.soundChecked === false &&
      settings.volumeLabel === '音量' &&
      settings.volumeValue === SEEDED_VOLUME &&
      settings.volumeUnit === '%' &&
      settings.motionLabels.length === 2 &&
      settings.motionLabels[0] === '跟随系统' &&
      settings.motionLabels[1] === '始终减弱' &&
      settings.motionSystemChecked === false &&
      settings.motionReduceChecked === true &&
      settings.resetOpen === expectedOpen &&
      settings.resetButtonExpanded === String(expectedOpen) &&
      settings.resetConfirmButtons.length === 2 &&
      settings.resetConfirmButtons[0] === '确认清空' &&
      settings.resetConfirmButtons[1] === '取消' &&
      settings.resetConfirmText.includes('会删除本机'),
    detail: JSON.stringify({ tokens: state.tokens, settings }),
  };
}

function afterChecks(scene, state, textScale, viewport) {
  const checks = [];
  checks.push({
    name: 'page section has no horizontal overflow',
    pass:
      state.pageOverflow !== null &&
      state.pageOverflow.scrollWidth <= state.pageOverflow.clientWidth + 1,
    detail: `page=${JSON.stringify(state.pageOverflow)}, document=${JSON.stringify(state.overflow)}`,
  });
  const outside = state.selectedElements.filter(
    (element) =>
      !element.withinViewportHorizontally || !element.withinContainer,
  );
  const clipped = state.selectedElements.filter((element) => element.clipped);
  checks.push({
    name: 'selected text stays inside its card and horizontal viewport bounds without clipping',
    pass: outside.length === 0 && clipped.length === 0,
    detail: JSON.stringify({
      outside: outside.map((element) => element.label),
      clipped: clipped.map((element) => ({
        label: element.label,
        display: element.display,
        scroll: element.scroll,
        rect: element.rect,
      })),
    }),
  });
  const tooSmall = state.interactiveTargets.filter(
    (target) => !target.meets44,
  );
  checks.push({
    name: 'every visible interactive target in the page area stays at least 44x44 CSS px',
    pass: state.interactiveTargets.length > 0 && tooSmall.length === 0,
    detail:
      tooSmall.length === 0
        ? `${String(state.interactiveTargets.length)} targets checked`
        : JSON.stringify(tooSmall),
  });
  if (scene.kind === 'about') {
    const signature = state.signature.about;
    const expectedFeatureTracks =
      viewport.width > 560 ? (textScale.id === 'large' ? 3 : 2) : 1;
    const expectedNextWidth = Math.min(
      signature.pageWidth ?? 0,
      26 * textScale.rootPx,
    );
    checks.push({
      name: 'about page inherits the scaled root font and reflows its feature cards',
      pass:
        signature.pageFontSize === `${String(textScale.rootPx)}px` &&
        signature.featureGridTracks === expectedFeatureTracks,
      detail: `expected tracks ${String(expectedFeatureTracks)}, observed ${JSON.stringify(signature.featureGridTracks)} (${String(signature.featureGridColumns)}), pageFontSize=${String(signature.pageFontSize)}`,
    });
    checks.push({
      name: 'about quick-start steps keep shrinkable copy and the guide link keeps a 44px target',
      pass:
        signature.noteLinkDisplay === 'inline-flex' &&
        signature.noteLinkMinHeight === '44px' &&
        signature.noteLinkHeight >= 44 &&
        signature.stepStrongMinWidth === '0px' &&
        signature.stepSpanMinWidth === '0px' &&
        signature.homeMinHeight === '44px' &&
        signature.homeMinWidth === '44px',
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'about next-game card reflows to the 26rem column without exceeding the page',
      pass:
        signature.nextGameGridTracks === 1 &&
        signature.nextCardWidth !== null &&
        Math.abs(signature.nextCardWidth - expectedNextWidth) <= 1,
      detail: `expected width ${String(expectedNextWidth)}, observed ${JSON.stringify(signature.nextCardWidth)}, signature=${JSON.stringify(signature)}`,
    });
  } else {
    const signature = state.signature.settings;
    checks.push({
      name: 'settings labels inherit the scaled root font with shrinkable copy',
      pass:
        signature.pageFontSize === `${String(textScale.rootPx)}px` &&
        signature.switchLabelFontSize === `${String(textScale.rootPx)}px` &&
        signature.choiceTextFontSize === `${String(textScale.rootPx)}px` &&
        signature.switchLabelMinWidth === '0px' &&
        signature.choiceTextMinWidth === '0px' &&
        signature.switchLabelOverflowWrap === 'anywhere',
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'settings volume row allows wrapping and keeps a 44px input with an intact readout',
      pass:
        signature.volumeRowFlexWrap === 'wrap' &&
        signature.volumeInputMinHeight === '44px' &&
        signature.volumeValueFlex === '0 0 auto' &&
        signature.volumeUnitFlex === '0 0 auto' &&
        state.settings?.volumeValue === SEEDED_VOLUME,
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'settings reset confirmation stays inside its card and keeps 44px wrapping buttons',
      pass:
        signature.resetConfirmMaxWidth === '100%' &&
        signature.resetButtonMinWidth === '44px' &&
        signature.resetButtonMinHeight === '44px' &&
        signature.resetYesWhiteSpace === 'normal' &&
        signature.resetYesMinWidth === '44px' &&
        signature.resetYesMinHeight === '44px' &&
        signature.resetCancelMinWidth === '44px' &&
        signature.resetCancelMinHeight === '44px',
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'settings home link keeps a 44px minimum on both axes',
      pass:
        signature.homeMinWidth === '44px' &&
        signature.homeMinHeight === '44px',
      detail: JSON.stringify(signature),
    });
  }
  check(
    textScale.rootPx > 0 && viewport.width > 0,
    'capture parameters must be positive',
  );
  return checks;
}

function shotFileName(phase, scene, textScale, viewport) {
  return `${phase}-${scene.id}-${textScale.id}-${viewport.id}.png`;
}

async function scrollScene(page, scene) {
  if (scene.scrollTo === null) {
    return page.evaluate(() => {
      window.scrollTo(0, 0);
      const header = document.querySelector('.site-header');
      return {
        targetSelector: null,
        y: window.scrollY,
        targetTop: null,
        headerHeight:
          header instanceof HTMLElement
            ? header.getBoundingClientRect().height
            : 0,
      };
    });
  }
  const result = await page.evaluate(
    ({ selector }) => {
      const target = document.querySelector(selector);
      if (!(target instanceof Element)) {
        throw new Error(`missing scroll target ${selector}`);
      }
      const header = document.querySelector('.site-header');
      const headerHeight =
        header instanceof HTMLElement
          ? header.getBoundingClientRect().height
          : 0;
      const y = Math.max(
        0,
        window.scrollY +
          target.getBoundingClientRect().top -
          headerHeight -
          12,
      );
      window.scrollTo(0, y);
      return {
        targetSelector: selector,
        y: window.scrollY,
        targetTop: target.getBoundingClientRect().top,
        headerHeight,
      };
    },
    { selector: scene.scrollTo },
  );
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
      }),
  );
  return result;
}

async function captureShot(
  browser,
  phase,
  origin,
  scene,
  textScale,
  viewport,
) {
  const entries = seededEntries(textScale);
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport, entries);
  try {
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(scene.wait, { state: 'visible' });
    if (scene.action === 'open-reset-confirm') {
      await page.click('[data-testid="settings-reset"]');
      await page.waitForSelector('[data-testid="settings-reset-confirm"]', {
        state: 'visible',
      });
    }
    const scroll = await scrollScene(page, scene);
    const file = shotFileName(phase, scene, textScale, viewport);
    console.log(`capturing ${file}`);
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const size = pngSize(bytes);
    const state = await readPageState(page, scene, textScale, viewport);
    const checks = afterChecks(scene, state, textScale, viewport);
    const commonAssertions = [
      {
        name: 'captured PNG, window and requested viewport have the same dimensions',
        pass:
          state.viewport.width === viewport.width &&
          state.viewport.height === viewport.height &&
          size.width === viewport.width &&
          size.height === viewport.height,
        detail: `expected ${viewport.width}x${viewport.height}, window ${state.viewport.width}x${state.viewport.height}, PNG ${size.width}x${size.height}`,
      },
      {
        name:
          scene.scrollTo === null
            ? 'scene is captured at the top of the page'
            : 'scene is captured at the requested scrolled content',
        pass:
          scene.scrollTo === null
            ? scroll.y === 0
            : scroll.y > 0 &&
              scroll.targetTop !== null &&
              scroll.targetTop >= 0 &&
              scroll.targetTop < viewport.height,
        detail: JSON.stringify({ ...scroll, viewportHeight: viewport.height }),
      },
      {
        name: 'root mirrors the selected text scale with the expected font size',
        pass:
          state.rootTextScale === textScale.id &&
          state.rootFontSize === `${String(textScale.rootPx)}px` &&
          state.storage.textScale === textScale.id,
        detail: `data-text-scale=${String(state.rootTextScale)}, rootFontSize=${String(state.rootFontSize)}, storage=${String(state.storage.textScale)}`,
      },
      contentCheck(scene, state),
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
        detail: `fetch=${String(state.probe.fetch)}, xhr=${String(state.probe.xhr)}, ws=${String(state.probe.ws)}, requests=${String(networkRequests.length)}`,
      },
      {
        name: 'seeded settings survive the capture',
        pass:
          state.storage.textScale === textScale.id &&
          state.storage.motion === 'reduce' &&
          state.storage.sound === 'off' &&
          state.storage.volume === SEEDED_VOLUME,
        detail: JSON.stringify(state.storage),
      },
    ];
    for (const assertion of commonAssertions) {
      check(
        assertion.pass,
        `${phase} ${scene.id} ${textScale.id} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
      );
    }
    if (phase === 'after') {
      for (const assertion of checks) {
        check(
          assertion.pass,
          `After ${scene.id} ${textScale.id} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
        );
      }
    }
    return {
      file,
      phase,
      scene: scene.id,
      textScale: textScale.id,
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      width: size.width,
      height: size.height,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      data: bytes,
      marker: state.marker,
      rootTextScale: state.rootTextScale,
      rootFontSize: state.rootFontSize,
      overflow: state.overflow,
      pageOverflow: state.pageOverflow,
      shellOverflow: state.shellOverflow,
      scroll,
      signature: state.signature,
      storage: state.storage,
      about: state.about,
      settings: state.settings,
      interactiveTargets: state.interactiveTargets,
      selectedElements: state.selectedElements,
      assertions: commonAssertions,
      afterChecks: phase === 'after' ? checks : [],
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


const beforeTree = prepareRoot(BEFORE_ROOT, 'before');
const afterTree = prepareRoot(AFTER_ROOT, 'after');
const beforeMarkers = checkSourceMarkers('before', beforeTree);
const afterMarkers = checkSourceMarkers('after', afterTree);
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
      for (const textScale of TEXT_SCALES) {
        for (const viewport of VIEWPORTS) {
          for (const scene of SCENES) {
            screenshots.push(
              await captureShot(
                browser,
                phase,
                origin,
                scene,
                textScale,
                viewport,
              ),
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
  for (const textScale of TEXT_SCALES) {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        const beforeFile = shotFileName('before', scene, textScale, viewport);
        const afterFile = shotFileName('after', scene, textScale, viewport);
        const beforeShot = byFile.get(beforeFile);
        const afterShot = byFile.get(afterFile);
        check(
          beforeShot !== undefined && afterShot !== undefined,
          `missing Before / After pair for ${scene.id} ${textScale.id} ${viewport.id}.`,
        );
        const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
        const signatureDiffers =
          JSON.stringify(beforeShot.signature) !==
          JSON.stringify(afterShot.signature);
        const pixelDifference = comparePngPixels(
          beforeShot.data,
          afterShot.data,
        );
        comparisons.push({
          scenario: scene.id,
          sceneKind: scene.kind,
          textScale: textScale.id,
          viewport: { width: viewport.width, height: viewport.height },
          viewportId: viewport.id,
          beforeFile,
          afterFile,
          beforeSha256: beforeShot.sha256,
          afterSha256: afterShot.sha256,
          bytesIdentical,
          signatureDiffers,
          pixelDifference,
          visibleVisualDifference: pixelDifference.pixelsOverThreshold > 0,
          documentOverflowIdentical:
            JSON.stringify(beforeShot.overflow) ===
            JSON.stringify(afterShot.overflow),
        });
      }
    }
  }

  const allAfterShots = screenshots.filter((shot) => shot.phase === 'after');
  const allAfterChecks = allAfterShots.flatMap((shot) =>
    shot.afterChecks.map((item) => ({
      file: shot.file,
      ...item,
    })),
  );
  const expectedFiles = [];
  for (const phase of ['before', 'after']) {
    for (const scene of SCENES) {
      for (const textScale of TEXT_SCALES) {
        for (const viewport of VIEWPORTS) {
          expectedFiles.push(
            shotFileName(phase, scene, textScale, viewport),
          );
        }
      }
    }
  }
  const layoutChanging = (item) =>
    item.scenario === 'about-steps' ||
    item.scenario === 'settings-sound' ||
    item.scenario === 'settings-motion' ||
    (item.viewport.width > 560 &&
      (item.scenario === 'about-features' ||
        item.scenario === 'about-next'));
  const assertions = [
    {
      name: 'all screenshots pass their common render, scale, storage and network checks',
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 text scales x ${String(VIEWPORTS.length)} viewports x ${String(SCENES.length)} scenes`,
    },
    {
      name: 'every After layout, clipping, wrapping and 44px target check passes',
      pass: allAfterChecks.every((item) => item.pass),
      detail: `${String(allAfterChecks.length)} After checks`,
    },
    {
      name: 'every Before / After pair differs in computed layout signature and keeps the same viewport and document overflow',
      pass: comparisons.every(
        (item) =>
          item.signatureDiffers &&
          item.documentOverflowIdentical &&
          item.pixelDifference.totalPixels ===
            item.viewport.width * item.viewport.height,
      ),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}/${item.textScale}@${item.viewportId}: bytes=${item.bytesIdentical ? 'identical' : 'different'}, signature=${item.signatureDiffers ? 'different' : 'identical'}, pixelsOver${String(item.pixelDifference.threshold)}=${String(item.pixelDifference.pixelsOverThreshold)}, maxDelta=${String(item.pixelDifference.maxChannelDelta)}, docOverflow=${item.documentOverflowIdentical ? 'same' : 'different'}`,
        )
        .join('; '),
    },
    {
      name: 'every layout-changing scene pair shows a visible pixel difference',
      pass: comparisons
        .filter(layoutChanging)
        .every((item) => item.visibleVisualDifference),
      detail: comparisons
        .filter(layoutChanging)
        .map(
          (item) =>
            `${item.scenario}/${item.textScale}@${item.viewportId}: changed=${String(item.pixelDifference.changedPixels)}, overThreshold=${String(item.pixelDifference.pixelsOverThreshold)}, maxDelta=${String(item.pixelDifference.maxChannelDelta)}`,
        )
        .join('; '),
    },
    {
      name: 'the Before tree lacks and the After tree contains the #2398 about/settings adaptation marker',
      pass:
        !beforeMarkers.about &&
        !beforeMarkers.settings &&
        afterMarkers.about &&
        afterMarkers.settings,
      detail: JSON.stringify({
        before: beforeMarkers,
        after: afterMarkers,
      }),
    },
    {
      name: `exactly the ${String(expectedFiles.length)} expected PNGs were captured`,
      pass:
        screenshots.length === expectedFiles.length &&
        expectedFiles.every((file) => byFile.has(file)),
      detail: `${String(screenshots.length)} captures, expected ${String(expectedFiles.length)}`,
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
    subtask: 't2',
    title:
      '关于页与设置页 large / xlarge 正文大小 Before / After 证据（#2398/t2，PR #2414）',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
      adaptationMarker: {
        marker: ADAPTATION_MARKER,
        aboutSelector: ABOUT_ADAPTATION_MARKER,
        settingsSelector: SETTINGS_ADAPTATION_MARKER,
        before: beforeMarkers,
        after: afterMarkers,
      },
    },
    fixedNow: {
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
    },
    scenario:
      'Before and After are two fixed product trees built and served inside the fixed container, with the same seeded local settings (text scale, reduced motion, sound off, volume 65) and scroll target per capture. Before is main baseline ecf083e1 (settings.textScale mirrors to the root but has no about/settings adaptation). After is PR #2414 synced branch merge commit a5746d64, whose product tree merges current main ecf083e1 with the PR product commit c20b5e74 and differs from Before only by the scoped #2398 about-page.css and settings-page.css rules. Seven scenes cover the adapted blocks: about-features, about-steps, about-next, settings-sound, settings-volume, settings-motion and settings-reset (the reset confirmation is opened before capture). No DOM, CSS, storage value or image is mocked.',
    seed: {
      settings: {
        textScale: TEXT_SCALES.map((textScale) => textScale.id),
        motion: 'reduce',
        sound: 'off',
        volume: SEEDED_VOLUME,
      },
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
      kind: scene.kind,
      route: scene.route,
      scrollTo: scene.scrollTo,
      action: scene.action,
    })),
    textScales: TEXT_SCALES.map(({ id, rootPx }) => ({ id, rootPx })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({
      id,
      width,
      height,
    })),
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
