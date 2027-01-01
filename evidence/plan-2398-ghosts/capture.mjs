#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2398 task t1: the ghost wall page
 * (`#/ghosts`) large / xlarge text-scale adaptation.
 *
 * Before: e7f653e2 (the `origin/main` baseline at capture time, which already
 *         carries the separate daily-page large / xlarge adaptation). The
 *         `settings.textScale` contract already mirrors the tier onto the root
 *         (large 20px / xlarge 24px) and the shell/lobby/report pages already
 *         adapt, but `src/app/ghosts-page.css` still lacks the scoped
 *         `html[data-text-scale="large" | "xlarge"]` adaptation block: the
 *         result chip and replay hint force `white-space: nowrap`, the entry /
 *         meta alignment stays centered / baseline, and action buttons only
 *         carry the shared 44px height.
 * After:  3fad32f0 (this task's product commit: the `#2398` ghosts adaptation
 *         block plus `tests/unit/text-scale-ghosts.test.ts`). Relative to
 *         Before its product tree changes only `src/app/ghosts-page.css`; the
 *         unit test, evidence directory and read-only guard commit are not part
 *         of the product tree, so re-running this script on the final branch
 *         builds the same After product tree recorded here.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Both phases seed the
 * same local settings (`playground:v1:settings.textScale` for the tier plus
 * reduced motion, sound off and volume 65), then reload before capturing. The
 * non-empty and clear-confirmation scenes also seed the same two-entry local
 * ghost ledger (`playground:v1:ghost.history`); the empty scene leaves that key
 * absent. Real Chromium captures three states at large and xlarge on
 * 1440x1000 and 320x640 in the dark theme, reduced motion, zh-CN, UTC, DPR 1
 * and a fixed clock:
 *
 *   - empty:   `#/ghosts` with an empty ledger (empty-state card + actions)
 *   - list:    `#/ghosts` with two saved runs (won + lost rows + actions)
 *   - confirm: the same list after clicking「清空幽灵墙」, keeping the in-page
 *              clear-confirmation panel open without confirming the clear
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2398-ghosts-before .plan/plan-2398-ghosts-after
 *   git archive e7f653e2f344b14f4597c33c95f661f14a65bac2 | tar -x -C .plan/plan-2398-ghosts-before
 *   git archive 3fad32f01c62c642f9336230b18e4a1f1a69eb7f | tar -x -C .plan/plan-2398-ghosts-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2398-ghosts/capture.mjs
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
const SCRIPT_NAME = 'evidence/plan-2398-ghosts/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2398-ghosts';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2398-ghosts-before';
const AFTER_ROOT = '.plan/plan-2398-ghosts-after';
const DEFAULT_PREVIEW_PORT = 4802;

const BEFORE_COMMIT = 'e7f653e2f344b14f4597c33c95f661f14a65bac2';
const BEFORE_SHORT = 'e7f653e2';
const AFTER_PRODUCT_COMMIT = '3fad32f01c62c642f9336230b18e4a1f1a69eb7f';
const AFTER_PRODUCT_SHORT = '3fad32f0';
const BEFORE_PRODUCT_TREE_SHA256 =
  'eaa32fe52c77718ebfd46408714934de2694fac934dba7e084a743d56b4650b2';
const AFTER_PRODUCT_TREE_SHA256 =
  '8c8b3cfed99e99aec337dc18a35372b5cc3fc8e0ee5f042c9e4e6ed788705d42';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';
const GHOSTS_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .ghosts-page__entry';

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const SEEDED_VOLUME = '65';
const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';
const MOTION_KEY = 'playground:v1:settings.motion';
const SOUND_KEY = 'playground:v1:settings.sound';
const VOLUME_KEY = 'playground:v1:settings.volume';
const GHOST_HISTORY_KEY = 'playground:v1:ghost.history';
const GHOST_HISTORY =
  '{"version":1,"entries":[{"game":"zhen-sha","at":1798453800000,"run":{"version":1,"seed":7,"firstTelegraphTicks":180,"inputs":[{"action":"block","tick":180},{"action":"block","tick":360},{"action":"block","tick":540},{"action":"charge","tick":560},{"action":"strike","tick":570}],"result":{"status":"won","elapsedMs":4758.333333333333,"perfects":3}}},{"game":"zhen-sha","at":1798451400000,"run":{"version":1,"seed":11,"firstTelegraphTicks":270,"inputs":[{"action":"block","tick":270},{"action":"charge","tick":600},{"action":"strike","tick":720}],"result":{"status":"lost","elapsedMs":92500,"perfects":0}}}]}';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const TEXT_SCALES = Object.freeze([
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
]);
const BASE_TOKENS = Object.freeze([
  '幽灵墙',
  '本机保存的镇煞幽灵，最新在前',
  '返回大厅',
]);
const EMPTY_TOKENS = Object.freeze([
  ...BASE_TOKENS,
  '还没有幽灵',
  '在镇煞里打完一局',
  '去镇煞打一局',
]);
const LIST_TOKENS = Object.freeze([
  ...BASE_TOKENS,
  '清空幽灵墙',
  '再打一局',
  '胜利',
  '失败',
  '2026-12-28 10:30',
  '2026-12-28 09:50',
  '用时 4.76 秒',
  '用时 92.5 秒',
]);
const CONFIRM_TOKENS = Object.freeze([
  ...LIST_TOKENS,
  '确定清空这 2 条幽灵吗？',
  '只删除本机的幽灵记录',
  '确认清空',
  '取消',
]);
const SCENES = Object.freeze([
  {
    id: 'empty',
    state: 'empty',
    route: '#/ghosts',
    wait: '[data-testid="ghosts-empty"]',
    scrollTo: '.ghosts-page__empty',
    action: null,
    ghostHistory: null,
    tokens: EMPTY_TOKENS,
  },
  {
    id: 'list',
    state: 'list',
    route: '#/ghosts',
    wait: '[data-testid="ghosts-list"]',
    scrollTo: '.ghosts-page__list',
    action: null,
    ghostHistory: GHOST_HISTORY,
    tokens: LIST_TOKENS,
  },
  {
    id: 'confirm',
    state: 'confirm',
    route: '#/ghosts',
    wait: '[data-testid="ghosts-list"]',
    scrollTo: '[data-testid="ghosts-clear-confirm"]',
    action: 'open-clear-confirm',
    ghostHistory: GHOST_HISTORY,
    tokens: CONFIRM_TOKENS,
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
  const css = readFileSync(join(root, 'src', 'app', 'ghosts-page.css'), 'utf8');
  const present =
    css.includes(ADAPTATION_MARKER) && css.includes(GHOSTS_ADAPTATION_MARKER);
  if (phase === 'before') {
    check(
      !present,
      `Before tree ${tree.short} unexpectedly contains the #2398 ghosts adaptation marker.`,
    );
  } else {
    check(
      present,
      `After tree ${tree.short} is missing the #2398 ghosts adaptation marker.`,
    );
  }
  return { ghosts: present };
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


function seededSettings(textScale) {
  return {
    [TEXT_SCALE_KEY]: textScale.id,
    [MOTION_KEY]: 'reduce',
    [SOUND_KEY]: 'off',
    [VOLUME_KEY]: SEEDED_VOLUME,
  };
}

function installProbe(page) {
  return page.addInitScript(() => {
    const probe = { fetch: 0, xhr: 0, ws: 0 };
    window.__plan2398GhostsProbe = probe;
    window.__plan2398GhostsMarker = 'alive';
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
  await installProbe(page);
  await page.clock.setFixedTime(FIXED_NOW_MS);
  return { context, page, pageErrors, consoleErrors, networkRequests };
}

async function readPageState(page, scene, textScale) {
  return page.evaluate(
    ({
      sceneState,
      expectedRootPx,
      expectedTextScale,
      tokens,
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
      const styleOf = (element) =>
        element instanceof Element ? getComputedStyle(element) : null;
      const styleValue = (element, property) => {
        const style = styleOf(element);
        return style === null ? null : (style[property] ?? null);
      };
      const buttonSignature = (element) => {
        const style = styleOf(element);
        const rect = rectOf(element);
        if (style === null) {
          return null;
        }
        return {
          flex: style.flex,
          minWidth: style.minWidth,
          minHeight: style.minHeight,
          whiteSpace: style.whiteSpace,
          overflowWrap: style.overflowWrap,
          width: rect?.width ?? 0,
          height: rect?.height ?? 0,
        };
      };
      const describeElement = (element, containerSelectors) => {
        const rect = rectOf(element);
        const style = getComputedStyle(element);
        let container = null;
        if (containerSelectors !== null) {
          const nearest = element.closest(containerSelectors);
          container =
            nearest === element
              ? element.parentElement?.closest(containerSelectors) ?? null
              : nearest;
        }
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
      const pageRoot = document.querySelector('.ghosts-page');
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

      const heading = document.querySelector('.ghosts-page h1');
      const intro = document.querySelector('.ghosts-page__intro');
      const entry = document.querySelector('.ghosts-page__entry');
      const meta = document.querySelector('.ghosts-page__meta');
      const time = document.querySelector('.ghosts-page__time');
      const result = document.querySelector('.ghosts-page__result');
      const duration = document.querySelector('.ghosts-page__duration');
      const replay = document.querySelector('.ghosts-page__open');
      const empty = document.querySelector('.ghosts-page__empty');
      const emptyTitle = document.querySelector('.ghosts-page__empty-title');
      const emptyText = document.querySelector('.ghosts-page__empty-text');
      const emptyActions = document.querySelector('.ghosts-page__empty-actions');
      const list = document.querySelector('.ghosts-page__list');
      const actions = document.querySelector('.ghosts-page__actions');
      const confirm = document.querySelector('.ghosts-page__confirm');
      const confirmTitle = document.querySelector('.ghosts-page__confirm-title');
      const confirmText = document.querySelector('.ghosts-page__confirm-text');
      const confirmActions = document.querySelector(
        '.ghosts-page__confirm-actions',
      );
      const clear = document.querySelector('[data-testid="ghosts-clear"]');
      const home = document.querySelector('[data-testid="ghosts-home"]');
      const start = document.querySelector('[data-testid="ghosts-start"]');
      const confirmYes = document.querySelector(
        '[data-testid="ghosts-clear-confirm-yes"]',
      );
      const confirmCancel = document.querySelector(
        '[data-testid="ghosts-clear-cancel"]',
      );
      const entryStyle = styleOf(entry);
      const metaStyle = styleOf(meta);
      const emptyStyle = styleOf(empty);
      const confirmStyle = styleOf(confirm);
      const emptyActionsStyle = styleOf(emptyActions);
      const actionsStyle = styleOf(actions);
      const confirmActionsStyle = styleOf(confirmActions);
      const signature = {
        rootTextScale: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
        pageFontSize: styleValue(pageRoot, 'fontSize'),
        pageWidth: rectOf(pageRoot)?.width ?? null,
        pageOverflowWrap: styleValue(pageRoot, 'overflowWrap'),
        heading: {
          fontSize: styleValue(heading, 'fontSize'),
          overflowWrap: styleValue(heading, 'overflowWrap'),
          maxWidth: styleValue(heading, 'maxWidth'),
          minWidth: styleValue(heading, 'minWidth'),
        },
        intro: {
          fontSize: styleValue(intro, 'fontSize'),
          overflowWrap: styleValue(intro, 'overflowWrap'),
          maxWidth: styleValue(intro, 'maxWidth'),
          minWidth: styleValue(intro, 'minWidth'),
        },
        entry:
          entryStyle === null
            ? null
            : {
                columns: entryStyle.gridTemplateColumns,
                trackCount: trackCount(entryStyle.gridTemplateColumns),
                alignItems: entryStyle.alignItems,
                minWidth: entryStyle.minWidth,
                minHeight: entryStyle.minHeight,
              },
        meta:
          metaStyle === null
            ? null
            : {
                alignItems: metaStyle.alignItems,
                flexWrap: metaStyle.flexWrap,
                minWidth: metaStyle.minWidth,
                maxWidth: metaStyle.maxWidth,
              },
        time: {
          fontSize: styleValue(time, 'fontSize'),
          overflowWrap: styleValue(time, 'overflowWrap'),
          minWidth: styleValue(time, 'minWidth'),
          maxWidth: styleValue(time, 'maxWidth'),
        },
        result: {
          fontSize: styleValue(result, 'fontSize'),
          whiteSpace: styleValue(result, 'whiteSpace'),
          flex: styleValue(result, 'flex'),
          minWidth: styleValue(result, 'minWidth'),
          maxWidth: styleValue(result, 'maxWidth'),
          overflowWrap: styleValue(result, 'overflowWrap'),
        },
        duration: {
          fontSize: styleValue(duration, 'fontSize'),
          overflowWrap: styleValue(duration, 'overflowWrap'),
          minWidth: styleValue(duration, 'minWidth'),
          maxWidth: styleValue(duration, 'maxWidth'),
        },
        open: {
          fontSize: styleValue(replay, 'fontSize'),
          whiteSpace: styleValue(replay, 'whiteSpace'),
          flex: styleValue(replay, 'flex'),
          minWidth: styleValue(replay, 'minWidth'),
          maxWidth: styleValue(replay, 'maxWidth'),
          overflowWrap: styleValue(replay, 'overflowWrap'),
        },
        empty:
          emptyStyle === null
            ? null
            : {
                minWidth: emptyStyle.minWidth,
                maxWidth: emptyStyle.maxWidth,
              },
        emptyTitle: {
          fontSize: styleValue(emptyTitle, 'fontSize'),
          fontWeight: styleValue(emptyTitle, 'fontWeight'),
          overflowWrap: styleValue(emptyTitle, 'overflowWrap'),
          minWidth: styleValue(emptyTitle, 'minWidth'),
          maxWidth: styleValue(emptyTitle, 'maxWidth'),
        },
        emptyText: {
          fontSize: styleValue(emptyText, 'fontSize'),
          overflowWrap: styleValue(emptyText, 'overflowWrap'),
          minWidth: styleValue(emptyText, 'minWidth'),
          maxWidth: styleValue(emptyText, 'maxWidth'),
        },
        emptyActions:
          emptyActionsStyle === null
            ? null
            : {
                flexDirection: emptyActionsStyle.flexDirection,
                alignItems: emptyActionsStyle.alignItems,
                flexWrap: emptyActionsStyle.flexWrap,
              },
        actions:
          actionsStyle === null
            ? null
            : {
                flexDirection: actionsStyle.flexDirection,
                alignItems: actionsStyle.alignItems,
                flexWrap: actionsStyle.flexWrap,
              },
        confirm:
          confirmStyle === null
            ? null
            : {
                minWidth: confirmStyle.minWidth,
                maxWidth: confirmStyle.maxWidth,
              },
        confirmTitle: {
          fontSize: styleValue(confirmTitle, 'fontSize'),
          overflowWrap: styleValue(confirmTitle, 'overflowWrap'),
          minWidth: styleValue(confirmTitle, 'minWidth'),
          maxWidth: styleValue(confirmTitle, 'maxWidth'),
        },
        confirmText: {
          fontSize: styleValue(confirmText, 'fontSize'),
          overflowWrap: styleValue(confirmText, 'overflowWrap'),
          minWidth: styleValue(confirmText, 'minWidth'),
          maxWidth: styleValue(confirmText, 'maxWidth'),
        },
        confirmActions:
          confirmActionsStyle === null
            ? null
            : {
                flexDirection: confirmActionsStyle.flexDirection,
                alignItems: confirmActionsStyle.alignItems,
                flexWrap: confirmActionsStyle.flexWrap,
              },
        buttons: {
          start: buttonSignature(start),
          home: buttonSignature(home),
          clear: buttonSignature(clear),
          confirmYes: buttonSignature(confirmYes),
          confirmCancel: buttonSignature(confirmCancel),
        },
      };

      const entries = [...document.querySelectorAll('.ghosts-page__entry')];
      const ghosts = {
        heading: (heading?.textContent ?? '').trim(),
        intro: (intro?.textContent ?? '').trim(),
        emptyVisible: isVisible(empty),
        listVisible: isVisible(list),
        confirmVisible: isVisible(confirm),
        itemCount: entries.length,
        times: entries.map(
          (item) =>
            item.querySelector('[data-testid="ghosts-entry-time"]')?.textContent?.trim() ??
            '',
        ),
        results: entries.map(
          (item) =>
            item.querySelector('[data-testid="ghosts-entry-result"]')?.textContent?.trim() ??
            '',
        ),
        durations: entries.map(
          (item) =>
            item.querySelector('[data-testid="ghosts-entry-duration"]')?.textContent?.trim() ??
            '',
        ),
        clearText: (clear?.textContent ?? '').trim(),
        clearExpanded: clear?.getAttribute('aria-expanded') ?? null,
        homeText: (home?.textContent ?? '').trim(),
        startText: (start?.textContent ?? '').trim(),
        actions: [
          ...document.querySelectorAll('.ghosts-page__actions .button'),
        ].map((element) => (element.textContent ?? '').trim()),
        emptyActionLabels: [
          ...document.querySelectorAll(
            '.ghosts-page__empty-actions .button',
          ),
        ].map((element) => (element.textContent ?? '').trim()),
        emptyTitle: (emptyTitle?.textContent ?? '').trim(),
        emptyText: (emptyText?.textContent ?? '').trim(),
        confirmTitle: (confirmTitle?.textContent ?? '').trim(),
        confirmText: (confirmText?.textContent ?? '').trim(),
        confirmButtons: [
          ...(confirmActions?.querySelectorAll('button') ?? []),
        ].map((element) => (element.textContent ?? '').trim()),
      };

      const selectorParts = [
        '.ghosts-page h1',
        '.ghosts-page__intro',
      ];
      if (sceneState === 'empty') {
        selectorParts.push(
          '.ghosts-page__empty',
          '.ghosts-page__empty-title',
          '.ghosts-page__empty-text',
          '.ghosts-page__empty-actions',
          '.ghosts-page__empty-actions .button',
        );
      } else {
        selectorParts.push(
          '.ghosts-page__list',
          '.ghosts-page__entry',
          '.ghosts-page__meta',
          '.ghosts-page__time',
          '.ghosts-page__result',
          '.ghosts-page__duration',
          '.ghosts-page__open',
          '.ghosts-page__actions',
          '.ghosts-page__actions .button',
        );
      }
      if (sceneState === 'confirm') {
        selectorParts.push(
          '.ghosts-page__confirm',
          '.ghosts-page__confirm-title',
          '.ghosts-page__confirm-text',
          '.ghosts-page__confirm-actions',
          '.ghosts-page__confirm-actions .button',
        );
      }
      const selectedElements = [
        ...document.querySelectorAll(selectorParts.join(', ')),
      ]
        .filter(isVisible)
        .map((element) =>
          describeElement(
            element,
            '.ghosts-page__entry, .ghosts-page__empty, .ghosts-page__confirm, ' +
              '.ghosts-page__list, .ghosts-page__actions, ' +
              '.ghosts-page__empty-actions, .ghosts-page__confirm-actions, ' +
              '.ghosts-page',
          ),
        );

      const probe = window.__plan2398GhostsProbe ?? {
        fetch: 0,
        xhr: 0,
        ws: 0,
      };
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
                  box.right > document.documentElement.clientWidth + 1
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
        marker: window.__plan2398GhostsMarker ?? null,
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
        ghosts,
        selectedElements,
        interactiveTargets,
        signature,
        storage: {
          textScale: localStorage.getItem('playground:v1:settings.textScale'),
          motion: localStorage.getItem('playground:v1:settings.motion'),
          sound: localStorage.getItem('playground:v1:settings.sound'),
          volume: localStorage.getItem('playground:v1:settings.volume'),
          ghostHistory: localStorage.getItem('playground:v1:ghost.history'),
        },
        probe,
      };
    },
    {
      sceneState: scene.state,
      expectedRootPx: textScale.rootPx,
      expectedTextScale: textScale.id,
      tokens: scene.tokens,
    },
  );
}

function contentCheck(scene, state) {
  const tokensOk = Object.values(state.tokens).every(Boolean);
  const ghosts = state.ghosts;
  const common =
    state.marker === 'alive' &&
    ghosts.heading === '幽灵墙' &&
    ghosts.intro === '本机保存的镇煞幽灵，最新在前。点一条即可再打一局。' &&
    ghosts.homeText === '返回大厅' &&
    tokensOk;
  let name;
  let pass;
  if (scene.state === 'empty') {
    name = 'ghost wall renders the seeded empty state and its actions';
    pass =
      common &&
      ghosts.emptyVisible &&
      !ghosts.listVisible &&
      !ghosts.confirmVisible &&
      ghosts.itemCount === 0 &&
      ghosts.emptyTitle === '还没有幽灵' &&
      ghosts.emptyText ===
        '在镇煞里打完一局，结算时会把这一局冻结成本机幽灵；之后回到这里，就能再打一局。' &&
      ghosts.startText === '去镇煞打一局' &&
      ghosts.emptyActionLabels.join('|') === '去镇煞打一局|返回大厅';
  } else if (scene.state === 'list') {
    name = 'ghost wall renders the seeded two-row list and its actions';
    pass =
      common &&
      !ghosts.emptyVisible &&
      ghosts.listVisible &&
      !ghosts.confirmVisible &&
      ghosts.itemCount === 2 &&
      ghosts.times.join('|') === '2026-12-28 10:30|2026-12-28 09:50' &&
      ghosts.results.join('|') === '胜利|失败' &&
      ghosts.durations.join('|') === '用时 4.76 秒|用时 92.5 秒' &&
      ghosts.clearText === '清空幽灵墙' &&
      ghosts.clearExpanded === 'false' &&
      ghosts.actions.join('|') === '清空幽灵墙|返回大厅';
  } else {
    name =
      'ghost wall renders the seeded list with the clear-confirmation panel open';
    pass =
      common &&
      !ghosts.emptyVisible &&
      ghosts.listVisible &&
      ghosts.confirmVisible &&
      ghosts.itemCount === 2 &&
      ghosts.clearExpanded === 'true' &&
      ghosts.confirmTitle === '确定清空这 2 条幽灵吗？' &&
      ghosts.confirmText ===
        '只删除本机的幽灵记录，战绩册、每日记录和成就都不受影响。' &&
      ghosts.confirmButtons.join('|') === '确认清空|取消';
  }
  return {
    name,
    pass,
    detail: JSON.stringify({ tokens: state.tokens, ghosts }),
  };
}

function afterChecks(scene, state, textScale, viewport) {
  const { ghosts, signature } = state;
  const narrow = viewport.width <= 560;
  const buttonFlex = narrow ? '1 1 auto' : '0 1 auto';
  const checks = [];

  checks.push({
    name: 'page has no horizontal overflow',
    pass:
      state.pageOverflow !== null &&
      state.pageOverflow.scrollWidth <= state.pageOverflow.clientWidth + 1 &&
      state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    detail: JSON.stringify({
      pageOverflow: state.pageOverflow,
      documentOverflow: state.overflow,
      shellOverflow: state.shellOverflow,
    }),
  });

  const badElements = state.selectedElements.filter(
    (element) =>
      !element.withinContainer ||
      !element.withinViewportHorizontally ||
      element.clipped,
  );
  checks.push({
    name: 'selected text stays inside its card and viewport bounds without clipping',
    pass: state.selectedElements.length > 0 && badElements.length === 0,
    detail:
      badElements.length === 0
        ? `${String(state.selectedElements.length)} selected elements inside bounds`
        : JSON.stringify(
            badElements.map((element) => ({
              label: element.label,
              clipped: element.clipped,
              withinContainer: element.withinContainer,
              withinViewportHorizontally:
                element.withinViewportHorizontally,
            })),
          ),
  });

  const badTargets = state.interactiveTargets.filter(
    (target) => !target.meets44,
  );
  checks.push({
    name: 'every visible interactive target in the page area stays at least 44x44 CSS px',
    pass: state.interactiveTargets.length > 0 && badTargets.length === 0,
    detail:
      badTargets.length === 0
        ? `${String(state.interactiveTargets.length)} targets >= 44x44`
        : JSON.stringify(
            badTargets.map((target) => ({
              testId: target.testId,
              text: target.text,
              rect: target.rect,
            })),
          ),
  });

  checks.push({
    name: 'ghost wall inherits the scaled root font and wraps its heading and intro',
    pass:
      signature.pageFontSize === `${String(textScale.rootPx)}px` &&
      signature.heading.overflowWrap === 'anywhere' &&
      signature.heading.maxWidth === '100%' &&
      signature.intro.overflowWrap === 'anywhere' &&
      signature.intro.maxWidth === '100%',
    detail: JSON.stringify({
      rootFontSize: signature.rootFontSize,
      pageFontSize: signature.pageFontSize,
      heading: signature.heading,
      intro: signature.intro,
    }),
  });

  if (ghosts.itemCount > 0) {
    checks.push({
      name: 'ghost entries reflow their metadata, result chip and replay hint',
      pass:
        signature.entry !== null &&
        signature.entry.alignItems === 'start' &&
        signature.entry.minWidth === '0px' &&
        signature.entry.minHeight === '44px' &&
        signature.entry.trackCount === (narrow ? 1 : 2) &&
        signature.meta !== null &&
        signature.meta.alignItems === 'flex-start' &&
        signature.meta.minWidth === '0px' &&
        signature.meta.maxWidth === '100%' &&
        signature.time.overflowWrap === 'anywhere' &&
        signature.time.maxWidth === '100%' &&
        signature.result.whiteSpace === 'normal' &&
        signature.result.flex === '0 1 auto' &&
        signature.result.minWidth === '0px' &&
        signature.result.maxWidth === '100%' &&
        signature.result.overflowWrap === 'anywhere' &&
        signature.duration.overflowWrap === 'anywhere' &&
        signature.duration.maxWidth === '100%' &&
        signature.open.whiteSpace === 'normal' &&
        signature.open.flex === '0 1 auto' &&
        signature.open.minWidth === '0px' &&
        signature.open.maxWidth === '100%' &&
        signature.open.overflowWrap === 'anywhere',
      detail: JSON.stringify({
        entry: signature.entry,
        meta: signature.meta,
        time: signature.time,
        result: signature.result,
        duration: signature.duration,
        open: signature.open,
      }),
    });
  }

  if (scene.state === 'empty') {
    checks.push({
      name: 'empty-state title, copy and action group wrap and stay inside the card',
      pass:
        signature.empty !== null &&
        signature.empty.minWidth === '0px' &&
        signature.empty.maxWidth === '100%' &&
        signature.emptyTitle.overflowWrap === 'anywhere' &&
        signature.emptyTitle.maxWidth === '100%' &&
        signature.emptyTitle.minWidth === '0px' &&
        signature.emptyText.overflowWrap === 'anywhere' &&
        signature.emptyText.maxWidth === '100%' &&
        signature.emptyText.minWidth === '0px' &&
        signature.emptyActions !== null &&
        (narrow
          ? signature.emptyActions.flexDirection === 'column' &&
            signature.emptyActions.alignItems === 'stretch'
          : signature.emptyActions.flexWrap === 'wrap'),
      detail: JSON.stringify({
        empty: signature.empty,
        emptyTitle: signature.emptyTitle,
        emptyText: signature.emptyText,
        emptyActions: signature.emptyActions,
      }),
    });
  }

  if (scene.state === 'confirm') {
    const confirmYes = signature.buttons.confirmYes;
    const confirmCancel = signature.buttons.confirmCancel;
    checks.push({
      name: 'clear-confirmation panel keeps wrapping copy and 44px buttons',
      pass:
        signature.confirm !== null &&
        signature.confirm.minWidth === '0px' &&
        signature.confirm.maxWidth === '100%' &&
        signature.confirmTitle.overflowWrap === 'anywhere' &&
        signature.confirmTitle.maxWidth === '100%' &&
        signature.confirmTitle.minWidth === '0px' &&
        signature.confirmText.overflowWrap === 'anywhere' &&
        signature.confirmText.maxWidth === '100%' &&
        signature.confirmText.minWidth === '0px' &&
        signature.confirmActions !== null &&
        (narrow
          ? signature.confirmActions.flexDirection === 'column' &&
            signature.confirmActions.alignItems === 'stretch'
          : signature.confirmActions.flexWrap === 'wrap') &&
        confirmYes !== null &&
        confirmCancel !== null &&
        [confirmYes, confirmCancel].every(
          (button) =>
            button.minWidth === '44px' &&
            button.minHeight === '44px' &&
            button.whiteSpace === 'normal' &&
            button.overflowWrap === 'anywhere' &&
            button.flex === buttonFlex &&
            button.width >= 44 &&
            button.height >= 44,
        ),
      detail: JSON.stringify({
        confirm: signature.confirm,
        confirmTitle: signature.confirmTitle,
        confirmText: signature.confirmText,
        confirmActions: signature.confirmActions,
        confirmYes,
        confirmCancel,
      }),
    });
  }

  const actionButtons =
    scene.state === 'empty'
      ? [signature.buttons.start, signature.buttons.home]
      : [signature.buttons.clear, signature.buttons.home];
  checks.push({
    name: 'page action buttons keep at least a 44px target with wrapping labels',
    pass: actionButtons.every(
      (button) =>
        button !== null &&
        button.minWidth === '44px' &&
        button.minHeight === '44px' &&
        button.whiteSpace === 'normal' &&
        button.overflowWrap === 'anywhere' &&
        button.flex === buttonFlex &&
        button.width >= 44 &&
        button.height >= 44,
    ),
    detail: JSON.stringify({
      actions:
        scene.state === 'empty'
          ? signature.emptyActions
          : signature.actions,
      buttons: actionButtons,
    }),
  });

  return checks;
}

function shotFileName(phase, scene, textScale, viewport) {
  return `${phase}-${scene.id}-${textScale.id}-${viewport.id}.png`;
}

async function scrollScene(page, scene) {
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
      const box = target.getBoundingClientRect();
      return {
        targetSelector: selector,
        y: window.scrollY,
        targetTop: box.top,
        targetBottom: box.bottom,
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
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport);
  try {
    const url = `${origin}/${scene.route}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const settings = seededSettings(textScale);
    await page.evaluate(
      ({ seededSettingsValue, ghostHistory }) => {
        for (const [key, value] of Object.entries(seededSettingsValue)) {
          localStorage.setItem(key, value);
        }
        if (ghostHistory === null) {
          localStorage.removeItem('playground:v1:ghost.history');
        } else {
          localStorage.setItem('playground:v1:ghost.history', ghostHistory);
        }
      },
      { seededSettingsValue: settings, ghostHistory: scene.ghostHistory },
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector(scene.wait, { state: 'visible' });
    if (scene.action === 'open-clear-confirm') {
      await page.click('[data-testid="ghosts-clear"]');
      await page.waitForSelector('[data-testid="ghosts-clear-confirm"]', {
        state: 'visible',
      });
    }
    const scroll = await scrollScene(page, scene);
    const file = shotFileName(phase, scene, textScale, viewport);
    console.log(`capturing ${file}`);
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const size = pngSize(bytes);
    const state = await readPageState(page, scene, textScale);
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
        name: 'scene is captured at the requested scrolled content',
        pass:
          scroll.targetTop !== null &&
          scroll.targetTop >= 0 &&
          scroll.targetTop < viewport.height &&
          scroll.targetBottom !== null &&
          scroll.targetBottom <= viewport.height + 1,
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
        detail: JSON.stringify({
          textScale: state.storage.textScale,
          motion: state.storage.motion,
          sound: state.storage.sound,
          volume: state.storage.volume,
        }),
      },
      {
        name: 'seeded local ghost ledger survives the capture',
        pass: state.storage.ghostHistory === scene.ghostHistory,
        detail:
          scene.ghostHistory === null
            ? `ghost history absent: ${String(state.storage.ghostHistory === null)}`
            : `ghost history ${state.storage.ghostHistory === scene.ghostHistory ? 'intact' : 'changed'} (${String(state.storage.ghostHistory?.length ?? 0)} chars)`,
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
      sceneState: scene.state,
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
      ghosts: state.ghosts,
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
          sceneState: scene.state,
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
    for (const textScale of TEXT_SCALES) {
      for (const viewport of VIEWPORTS) {
        for (const scene of SCENES) {
          expectedFiles.push(
            shotFileName(phase, scene, textScale, viewport),
          );
        }
      }
    }
  }
  const narrowAfterShots = allAfterShots.filter(
    (shot) => shot.viewport.width === 320,
  );
  const assertions = [
    {
      name: 'all screenshots pass their common render, scale, storage and network checks',
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 text scales x ${String(VIEWPORTS.length)} viewports x ${String(SCENES.length)} states`,
    },
    {
      name: 'every After layout, clipping, wrapping and 44px target check passes',
      pass: allAfterChecks.every((item) => item.pass),
      detail: `${String(allAfterChecks.length)} After checks`,
    },
    {
      name: 'every After 320x640 capture has no horizontal scroll in the page or document and no overflowing shell element',
      pass: narrowAfterShots.every(
        (shot) =>
          shot.overflow.scrollWidth <= shot.overflow.clientWidth + 1 &&
          shot.pageOverflow !== null &&
          shot.pageOverflow.scrollWidth <= shot.pageOverflow.clientWidth + 1 &&
          shot.shellOverflow.length === 0,
      ),
      detail: narrowAfterShots
        .map(
          (shot) =>
            `${shot.file}: doc=${String(shot.overflow.scrollWidth)}/${String(shot.overflow.clientWidth)}, page=${String(shot.pageOverflow?.scrollWidth ?? 0)}/${String(shot.pageOverflow?.clientWidth ?? 0)}, shellOverflow=${String(shot.shellOverflow.length)}`,
        )
        .join('; '),
    },
    {
      name: 'every Before / After pair differs in computed layout signature and keeps the same document overflow',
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
      name: 'the Before tree lacks and the After tree contains the #2398 ghosts adaptation marker',
      pass: !beforeMarkers.ghosts && afterMarkers.ghosts,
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
    subtask: 't1',
    title:
      '幽灵墙页 large / xlarge 字号适配 Before / After 证据（#2398/t1）',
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
        selector: GHOSTS_ADAPTATION_MARKER,
        before: beforeMarkers,
        after: afterMarkers,
      },
    },
    fixedNow: {
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
    },
    scenario:
      'Before and After are two fixed product trees built and served inside the fixed container, with the same seeded local settings (text scale, reduced motion, sound off, volume 65), the same ghost ledger seed and the same scroll target per capture, seeded before a page reload. Before is the origin/main baseline e7f653e2 (settings.textScale mirrors large 20px / xlarge 24px onto the root, the shell and the separate daily page are already adapted, but src/app/ghosts-page.css has no #2398 adaptation block). After is this task product commit 3fad32f0, whose product tree differs from Before only by the scoped #2398 large / xlarge rules in src/app/ghosts-page.css; the unit test, evidence and guard commits change no product tree. Three states cover the page: empty (empty-state card and actions), list (two saved ghost runs and the clear/home actions) and confirm (the same list with the in-page clear-confirmation panel opened by clicking 清空幽灵墙, never confirming the clear). The empty state leaves playground:v1:ghost.history absent; list and confirm seed the same two valid runs (won at 2026-12-28 10:30, lost at 2026-12-28 09:50). No DOM, CSS, storage value or image is mocked.',
    seed: {
      settings: {
        textScale: TEXT_SCALES.map((textScale) => textScale.id),
        motion: 'reduce',
        sound: 'off',
        volume: SEEDED_VOLUME,
      },
      ghostLedger: {
        key: GHOST_HISTORY_KEY,
        empty: null,
        list: 'two seeded entries (won / lost)',
        confirm: 'same two seeded entries as list',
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
      state: scene.state,
      route: scene.route,
      scrollTo: scene.scrollTo,
      action: scene.action,
      ghostHistory: scene.ghostHistory === null ? null : scene.ghostHistory,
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
