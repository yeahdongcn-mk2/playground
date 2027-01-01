#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2416 task t1: the records page
 * (`#/records`) and achievements wall (`#/achievements`) under the large and
 * xlarge body text scales from PR #2415.
 *
 * Before: main baseline 944fe30e, which already mirrors `settings.textScale`
 *         onto `<html data-text-scale>` and raises the root to 20 / 24px, but
 *         has no page-specific records / achievements adaptation rules.
 * After:  PR #2415 branch commit 15640a04, whose product tree contains the
 *         scoped large / xlarge rules introduced by its parent 471e6496
 *         (15640a04 itself only syncs the budget docs and baseline bytes).
 *         Those rules wrap long titles, numbers and dates, reflow the records
 *         board and badge cards, and keep the page controls at a >=44px target.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * validated by product-tree digest/file count, built and served inside the
 * fixed Playwright container. The same seeded local data (long report history,
 * best scores and achievement progress) is installed before the page boots in
 * both phases for each text scale; only the product build differs. Real
 * Chromium captures both pages at 1440x1000 and 320x640, DPR 1, dark theme,
 * reduced motion, zh-CN and UTC. Each page has a top view and a scrolled
 * content view (`records-list` / `achievements-badges`) so the adapted records
 * list and badge grid are visible in the evidence rather than only asserted.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2416-before .plan/plan-2416-after
 *   git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2416-before
 *   git archive 15640a0487c6f4837a9a8496f7a68850893234d6 | tar -x -C .plan/plan-2416-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2416/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2416/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2416';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2416-before';
const AFTER_ROOT = '.plan/plan-2416-after';
const DEFAULT_PREVIEW_PORT = 4800;

const BEFORE_COMMIT = '944fe30e97a5d6d6ab53b0cc0382844b68326fa5';
const BEFORE_SHORT = '944fe30e';
const AFTER_PRODUCT_COMMIT = '15640a0487c6f4837a9a8496f7a68850893234d6';
const AFTER_PRODUCT_SHORT = '15640a04';
const BEFORE_PRODUCT_TREE_SHA256 =
  '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810';
const AFTER_PRODUCT_TREE_SHA256 =
  '1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const TEXT_SCALES = Object.freeze([
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
]);
const RECORDS_TOKENS = Object.freeze([
  '战绩册',
  '长夜无尽试炼加时挑战赛',
  '123456789',
  '第 128 届无尽杯决赛加时',
  '返回大厅',
]);
const RECORDS_EXPECTED_BEST = Object.freeze({
  'records-best-snake-hard': '123456789',
  'records-best-tetris-hard': '12345678',
  'records-best-2048-hard': '123456',
  'records-best-breakout-hard': '12345',
});
const ACHIEVEMENTS_TOKENS = Object.freeze([
  '成就墙',
  '已解锁 8 / 18',
  '下一枚徽章',
  '六款全能',
  '三日打卡',
]);
const SCENES = Object.freeze([
  {
    id: 'records-top',
    kind: 'records',
    route: '#/records',
    wait: '[data-testid="records-list"]',
    scrollTo: null,
    tokens: RECORDS_TOKENS,
    expectedBest: RECORDS_EXPECTED_BEST,
  },
  {
    id: 'records-list',
    kind: 'records',
    route: '#/records',
    wait: '[data-testid="records-list"]',
    scrollTo: '.records-page__list',
    tokens: RECORDS_TOKENS,
    expectedBest: RECORDS_EXPECTED_BEST,
  },
  {
    id: 'achievements-top',
    kind: 'achievements',
    route: '#/achievements',
    wait: '[data-testid="achievements-summary"]',
    scrollTo: null,
    tokens: ACHIEVEMENTS_TOKENS,
    expectedBest: {},
  },
  {
    id: 'achievements-badges',
    kind: 'achievements',
    route: '#/achievements',
    wait: '[data-testid="achievements-summary"]',
    scrollTo: '.achievements-page__badges',
    tokens: ACHIEVEMENTS_TOKENS,
    expectedBest: {},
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

const REPORT_HISTORY = Object.freeze({
  version: 1,
  entries: [
    {
      at: 1_798_504_800_000,
      card: {
        gameId: 'zhen-sha',
        gameTitle: '镇煞·长夜无尽试炼加时挑战赛',
        result: 'won',
        primaryNumber: 123456789,
        secondaryNumbers: [987654, 12345, 6789],
        timeLabel: '2026-12-28 23:59:59（第 128 届无尽杯决赛加时）',
        accent: '#f0abfc',
      },
    },
    {
      at: 1_798_416_000_000,
      card: {
        gameId: 'snake',
        gameTitle: '贪吃蛇·极速无尽模式周末挑战赛',
        result: 'lost',
        primaryNumber: 98765,
        secondaryNumbers: [4321, 987],
        timeLabel: '2026-12-27 08:05:09（连续第 30 日打卡）',
        accent: '#4ade80',
      },
    },
    {
      at: 1_798_320_000_000,
      card: {
        gameId: 'tetris',
        gameTitle: '俄罗斯方块·大师难度马拉松',
        result: 'ended',
        primaryNumber: 1234567,
        secondaryNumbers: [42, 18],
        timeLabel: '2026-12-26 00:00:00（跨年倒计时特别场）',
        accent: '#60a5fa',
      },
    },
    {
      at: 1_798_228_800_000,
      card: {
        gameId: 'blank',
        gameTitle: '空白画布·不可生成战报链接的存档',
        result: 'ended',
        primaryNumber: 0,
        secondaryNumbers: [],
        timeLabel: '2026-12-25 12:00:00（不可生成链接示例）',
        accent: '#857f87',
      },
    },
  ],
});

const ACHIEVEMENT_PROGRESS = Object.freeze({
  version: 1,
  plays: {
    snake: 10,
    tetris: 1,
    '2048': 2,
    breakout: 0,
    minesweeper: 4,
    'zhen-sha': 1,
  },
  dailyDays: 3,
});

const BEST_SCORES = Object.freeze({
  'snake.best.easy': '12345',
  'snake.best.normal': '98765',
  'snake.best.hard': '123456789',
  'tetris.best.easy': '120',
  'tetris.best.normal': '9876',
  'tetris.best.hard': '12345678',
  '2048.best.easy': '512',
  '2048.best.normal': '4096',
  '2048.best.hard': '123456',
  'breakout.best.easy': '40',
  'breakout.best.normal': '500',
  'breakout.best.hard': '12345',
});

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

function checkSourceMarkers(phase, tree) {
  const root = absoluteRoot(tree.root);
  const recordsCss = readFileSync(
    join(root, 'src', 'app', 'records-page.css'),
    'utf8',
  );
  const achievementsCss = readFileSync(
    join(root, 'src', 'app', 'achievements-page.css'),
    'utf8',
  );
  const present = {
    records: recordsCss.includes(ADAPTATION_MARKER),
    achievements: achievementsCss.includes(ADAPTATION_MARKER),
  };
  if (phase === 'before') {
    check(
      !present.records && !present.achievements,
      `Before tree ${tree.short} unexpectedly contains the #2398 adaptation marker.`,
    );
  } else {
    check(
      present.records && present.achievements,
      `After tree ${tree.short} is missing the #2398 adaptation marker.`,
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
    'playground:v1:report.history': JSON.stringify(REPORT_HISTORY),
    'playground:v1:achievement.progress': JSON.stringify(ACHIEVEMENT_PROGRESS),
    ...Object.fromEntries(
      Object.entries(BEST_SCORES).map(([key, value]) => [
        `playground:v1:${key}`,
        value,
      ]),
    ),
  };
}

function installProbeAndSeed(page, entries) {
  return page.addInitScript((seeded) => {
    const probe = { fetch: 0, xhr: 0, ws: 0 };
    window.__plan2416Probe = probe;
    window.__plan2416Marker = 'alive';
    if (sessionStorage.getItem('__plan2416Seeded') !== '1') {
      for (const [key, value] of Object.entries(seeded)) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem('__plan2416Seeded', '1');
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
      expectedBest,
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
          style.visibility !== 'hidden' &&
          style.opacity !== '0'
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
        sceneKind === 'records' ? '.records-page' : '.achievements-page',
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
      let records = null;
      let achievements = null;

      if (sceneKind === 'records') {
        const list = document.querySelector('.records-page__best-list');
        const listStyle =
          list instanceof HTMLElement ? getComputedStyle(list) : null;
        const open = document.querySelector('.records-page__open');
        const number = document.querySelector('.records-page__number');
        const homeInline = document.querySelector(
          '.records-page__home-inline',
        );
        signature.records = {
          openWhiteSpace:
            open instanceof HTMLElement ? getComputedStyle(open).whiteSpace : null,
          openFlexBasis:
            open instanceof HTMLElement ? getComputedStyle(open).flexBasis : null,
          numberFlexBasis:
            number instanceof HTMLElement
              ? getComputedStyle(number).flexBasis
              : null,
          bestListColumns: listStyle?.gridTemplateColumns ?? null,
          bestListTracks:
            listStyle === null
              ? null
              : trackCount(listStyle.gridTemplateColumns),
          homeInlineMinHeight:
            homeInline instanceof HTMLElement
              ? getComputedStyle(homeInline).minHeight
              : null,
          homeInlineMinWidth:
            homeInline instanceof HTMLElement
              ? getComputedStyle(homeInline).minWidth
              : null,
        };
        const bestValues = {};
        for (const element of document.querySelectorAll(
          '[data-testid^="records-best-"]',
        )) {
          const testId = element.getAttribute('data-testid') ?? '';
          if (!/^records-best-(snake|tetris|2048|breakout)-(easy|normal|hard)$/.test(testId)) {
            continue;
          }
          bestValues[testId] = (element.textContent ?? '').trim();
        }
        records = {
          heading: document.querySelector('h1')?.textContent?.trim() ?? null,
          entryCount: document.querySelectorAll('.records-page__entry').length,
          linkCount: document.querySelectorAll('a.records-page__entry').length,
          unavailableCount: document.querySelectorAll(
            '.records-page__entry--unavailable',
          ).length,
          bestValues,
        };
        selectedElements = [
          ...document.querySelectorAll(
            '.records-page h1, .records-page__intro, .records-page__title, ' +
              '.records-page__time, .records-page__result, .records-page__open, ' +
              '.records-page__number, .records-page__unavailable, ' +
              '.records-page__home-inline, .records-page__best-title, ' +
              '.records-page__best-game-title, .records-page__best-value, ' +
              '.records-page__export-reason, .records-page__import-reason, ' +
              '.records-page__actions .button',
          ),
        ].map((element) =>
          describeElement(
            element,
            '.records-page__entry, .records-page__best, .records-page__actions, ' +
              '.records-page__header, .records-page__body',
          ),
        );
      } else {
        const badge = document.querySelector('.achievements-page__badge');
        const title = badge?.querySelector('.achievements-page__badge-title');
        const state = badge?.querySelector('.achievements-page__badge-state');
        const badges = document.querySelector('.achievements-page__badges');
        const badgesStyle =
          badges instanceof HTMLElement ? getComputedStyle(badges) : null;
        const badgeStyle =
          badge instanceof HTMLElement ? getComputedStyle(badge) : null;
        const titleRect = rectOf(title);
        const stateRect = rectOf(state);
        signature.achievements = {
          badgeColumns: badgeStyle?.gridTemplateColumns ?? null,
          badgeTracks:
            badgeStyle === null
              ? null
              : trackCount(badgeStyle.gridTemplateColumns),
          badgeStateWhiteSpace:
            state instanceof HTMLElement ? getComputedStyle(state).whiteSpace : null,
          stateBelowTitle:
            titleRect !== null && stateRect !== null
              ? stateRect.top >= titleRect.bottom - 1
              : null,
          badgesColumns: badgesStyle?.gridTemplateColumns ?? null,
          badgesTracks:
            badgesStyle === null
              ? null
              : trackCount(badgesStyle.gridTemplateColumns),
        };
        const badgeElements = [
          ...document.querySelectorAll('.achievements-page__badge'),
        ];
        achievements = {
          heading: document.querySelector('h1')?.textContent?.trim() ?? null,
          summary:
            document
              .querySelector('[data-testid="achievements-summary"]')
              ?.textContent?.trim() ?? null,
          groupCount: document.querySelectorAll('.achievements-page__group')
            .length,
          badgeCount: badgeElements.length,
          unlockedCount: badgeElements.filter(
            (element) => element.getAttribute('data-state') === 'unlocked',
          ).length,
          nextText:
            document
              .querySelector('[data-testid="achievement-next"]')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim()
              .slice(0, 120) ?? null,
        };
        selectedElements = [
          ...document.querySelectorAll(
            '.achievements-page h1, .achievements-page__summary, ' +
              '.achievements-page__intro, .achievements-page__next-kicker, ' +
              '.achievements-page__next-title, .achievements-page__next-complete, ' +
              '.achievements-page__next-condition, ' +
              '.achievements-page__next-remaining, ' +
              '.achievements-page__group-title, ' +
              '.achievements-page__badge-title, ' +
              '.achievements-page__badge-state, ' +
              '.achievements-page__badge-condition, ' +
              '.achievements-page__badge-progress, ' +
              '.achievements-page__home',
          ),
        ].map((element) =>
          describeElement(
            element,
            '.achievements-page__badge, .achievements-page__next, ' +
              '.achievements-page__header, .achievements-page__group, ' +
              '.achievements-page__footer, .achievements-page',
          ),
        );
      }

      const probe = window.__plan2416Probe ?? { fetch: 0, xhr: 0, ws: 0 };
      const reportHistoryRaw = localStorage.getItem(
        'playground:v1:report.history',
      );
      let reportHistoryEntries = null;
      try {
        reportHistoryEntries = JSON.parse(reportHistoryRaw)?.entries?.length ?? null;
      } catch {
        reportHistoryEntries = null;
      }
      const achievementProgressRaw = localStorage.getItem(
        'playground:v1:achievement.progress',
      );
      let achievementProgress = null;
      try {
        achievementProgress = JSON.parse(achievementProgressRaw);
      } catch {
        achievementProgress = null;
      }

      const pageRootElement = pageRoot instanceof Element ? pageRoot : null;
      const shellOverflow = pageRootElement === null
        ? []
        : [...document.querySelectorAll('body *')]
            .filter((element) => {
              if (!(element instanceof HTMLElement)) return false;
              if (element === pageRootElement || pageRootElement.contains(element)) {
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
        marker: window.__plan2416Marker ?? null,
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
        expectedBest,
        records,
        achievements,
        selectedElements,
        interactiveTargets,
        signature,
        storage: {
          textScale: localStorage.getItem('playground:v1:settings.textScale'),
          motion: localStorage.getItem('playground:v1:settings.motion'),
          sound: localStorage.getItem('playground:v1:settings.sound'),
          reportHistoryEntries,
          achievementProgress,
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
      expectedBest: scene.expectedBest,
      viewportWidth: viewport.width,
    },
  );
}

function contentCheck(scene, state) {
  const tokensOk = Object.values(state.tokens).every(Boolean);
  if (scene.kind === 'records') {
    const records = state.records;
    const bestOk = Object.entries(scene.expectedBest).every(
      ([testId, value]) => records?.bestValues?.[testId] === value,
    );
    return {
      name: 'records page renders the seeded long history and best scores',
      pass:
        tokensOk &&
        records !== null &&
        records.heading === '战绩册' &&
        records.entryCount === 4 &&
        records.linkCount === 3 &&
        records.unavailableCount === 1 &&
        bestOk,
      detail: JSON.stringify({ tokens: state.tokens, records, bestOk }),
    };
  }
  const achievements = state.achievements;
  return {
    name: 'achievements wall renders the seeded progress and next badge',
    pass:
      tokensOk &&
      achievements !== null &&
      achievements.heading === '成就墙' &&
      achievements.summary === '已解锁 8 / 18' &&
      achievements.groupCount === 7 &&
      achievements.badgeCount === 18 &&
      achievements.unlockedCount === 8 &&
      typeof achievements.nextText === 'string' &&
      achievements.nextText.length > 0,
    detail: JSON.stringify({ tokens: state.tokens, achievements }),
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
    (element) => !element.withinViewportHorizontally || !element.withinContainer,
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
  if (scene.kind === 'records') {
    const signature = state.signature.records;
    const expectedTracks = viewport.width <= 560 ? 2 : 1;
    checks.push({
      name: 'records numbers take a full row and the entry action can wrap',
      pass:
        signature.numberFlexBasis === '100%' &&
        signature.openWhiteSpace === 'normal',
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'records best-scores board reflows to the expected column count',
      pass: signature.bestListTracks === expectedTracks,
      detail: `expected ${String(expectedTracks)} tracks, observed ${JSON.stringify(signature.bestListTracks)} (${String(signature.bestListColumns)})`,
    });
    checks.push({
      name: 'records inline home link keeps a 44px minimum target',
      pass:
        signature.homeInlineMinHeight === '44px' &&
        signature.homeInlineMinWidth === '44px',
      detail: JSON.stringify(signature),
    });
  } else {
    const signature = state.signature.achievements;
    const expectedBadgesTracks = viewport.width <= 560 ? 1 : 2;
    checks.push({
      name: 'achievement badge stacks its state instead of sharing the title row',
      pass: signature.badgeTracks === 1 && signature.stateBelowTitle === true,
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'achievement badge state may wrap',
      pass: signature.badgeStateWhiteSpace === 'normal',
      detail: JSON.stringify(signature),
    });
    checks.push({
      name: 'achievement wall groups reflow to the expected column count',
      pass: signature.badgesTracks === expectedBadgesTracks,
      detail: `expected ${String(expectedBadgesTracks)} tracks, observed ${JSON.stringify(signature.badgesTracks)} (${String(signature.badgesColumns)})`,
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
              scroll.targetTop < viewport.height * 0.5,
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
        name: 'seeded report history and achievement progress are intact',
        pass:
          state.storage.reportHistoryEntries === 4 &&
          state.storage.motion === 'reduce' &&
          state.storage.sound === 'off' &&
          state.storage.achievementProgress?.version === 1 &&
          state.storage.achievementProgress?.dailyDays === 3,
        detail: JSON.stringify({
          reportHistoryEntries: state.storage.reportHistoryEntries,
          motion: state.storage.motion,
          sound: state.storage.sound,
          achievementProgress: state.storage.achievementProgress,
        }),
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
      records: state.records,
      achievements: state.achievements,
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
      name: 'every Before / After pair differs in bytes and computed layout signature',
      pass: comparisons.every(
        (item) =>
          !item.bytesIdentical &&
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
      name: 'every scrolled records-list and achievements-badges pair shows a visible pixel difference',
      pass: comparisons
        .filter(
          (item) =>
            item.scenario === 'records-list' ||
            item.scenario === 'achievements-badges',
        )
        .every((item) => item.visibleVisualDifference),
      detail: comparisons
        .filter(
          (item) =>
            item.scenario === 'records-list' ||
            item.scenario === 'achievements-badges',
        )
        .map(
          (item) =>
            `${item.scenario}/${item.textScale}@${item.viewportId}: changed=${String(item.pixelDifference.changedPixels)}, overThreshold=${String(item.pixelDifference.pixelsOverThreshold)}, maxDelta=${String(item.pixelDifference.maxChannelDelta)}`,
        )
        .join('; '),
    },
    {
      name: 'every achievements pair shows a visible pixel difference',
      pass: comparisons
        .filter((item) => item.sceneKind === 'achievements')
        .every((item) => item.visibleVisualDifference),
      detail: comparisons
        .filter((item) => item.sceneKind === 'achievements')
        .map(
          (item) =>
            `${item.scenario}/${item.textScale}@${item.viewportId}: changed=${String(item.pixelDifference.changedPixels)}, overThreshold=${String(item.pixelDifference.pixelsOverThreshold)}, maxDelta=${String(item.pixelDifference.maxChannelDelta)}`,
        )
        .join('; '),
    },
    {
      name: 'the Before tree lacks and the After tree contains the #2398 adaptation marker',
      pass:
        !beforeMarkers.records &&
        !beforeMarkers.achievements &&
        afterMarkers.records &&
        afterMarkers.achievements,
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
    issue: 'yeahdongcn-mk2/playground#2416',
    subtask: 't1',
    title:
      '战绩册与成就墙 large / xlarge 正文大小 Before / After 证据（#2416/t1，PR #2415）',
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
        before: beforeMarkers,
        after: afterMarkers,
      },
    },
    fixedNow: {
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
    },
    scenario:
      'Before and After are two fixed product trees built and served inside the fixed container, with the same seeded local history, best scores, achievement progress and text scale per capture. Before is main baseline 944fe30e (settings.textScale mirrors to the root but has no records/achievements adaptation). After is PR #2415 branch commit 15640a04, whose product tree contains the scoped #2398 rules introduced by its parent 471e6496; 15640a04 itself only syncs the budget docs and baseline bytes. Each page has a top view and a scrolled content view (records-list / achievements-badges). No DOM, CSS, storage value or image is mocked.',
    seed: {
      settings: {
        textScale: TEXT_SCALES.map((textScale) => textScale.id),
        motion: 'reduce',
        sound: 'off',
      },
      reportHistory: REPORT_HISTORY,
      achievementProgress: ACHIEVEMENT_PROGRESS,
      bestScores: BEST_SCORES,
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
