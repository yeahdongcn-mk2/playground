#!/usr/bin/env node
/**
 * Before / After evidence for the daily page (`#/daily`) under the large and
 * xlarge body text scales from PR #2434 (Issue #2398).
 *
 * Before: main baseline a3427a22, which already mirrors `settings.textScale`
 *         onto `<html data-text-scale>` and raises the root to 20 / 24px, but
 *         has no daily-page adaptation rules.
 * After:  PR #2434 product commit c6a40699, whose product tree adds the scoped large /
 *         xlarge rules in `src/app/daily-page.css` (the budget-doc sync commit
 *         c6a40699 does not change any product-tree file).
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * validated by product-tree digest / file count, built and served inside the
 * fixed Playwright container. The same seeded local settings (text scale,
 * reduced motion, sound off, volume 65) and daily history are installed before
 * the page boots in both phases; only the product build differs. Real Chromium
 * captures the unplayed, played and invalid-date states at 1440x1000 and
 * 320x640, DPR 1, dark theme, reduced motion, zh-CN and UTC. Each state has a
 * top scene and a scrolled scene covering the actions / empty-state block.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2398-daily-before .plan/plan-2398-daily-after
 *   git archive a3427a22aa9d8a5897c562d44fed627b18b69656 | tar -x -C .plan/plan-2398-daily-before
 *   git archive c6a40699074fb428e08c1e445eecd5fe70ee1969 | tar -x -C .plan/plan-2398-daily-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2398-daily/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2398-daily/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2398-daily';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2398-daily-before';
const AFTER_ROOT = '.plan/plan-2398-daily-after';
const DEFAULT_PREVIEW_PORT = 4800;

const BEFORE_COMMIT = 'a3427a22aa9d8a5897c562d44fed627b18b69656';
const BEFORE_SHORT = 'a3427a22';
const AFTER_PRODUCT_COMMIT = 'c6a40699074fb428e08c1e445eecd5fe70ee1969';
const AFTER_PRODUCT_SHORT = 'c6a40699';
const BEFORE_PRODUCT_TREE_SHA256 =
  '06ebc438b3fda795f4b2116e265264585567bfd25dd37361daa078f4224ed579';
const AFTER_PRODUCT_TREE_SHA256 =
  '8bb02023553b80bed553407674d1a2742e473a5023354ef48bf74d410c98ebe1';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';
const DAILY_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .daily-page__actions .daily-page__cta';

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const DAILY_DATE = '2026-12-08';
const FIXED_NOW_MS = Date.parse(`${DAILY_DATE}T12:00:00.000Z`);
const FIXED_NOW_ISO = `${DAILY_DATE}T12:00:00.000Z`;
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_GAME_TITLE = '镇煞';
const DAILY_RECORD_KEY = 'playground:v1:daily.history';
const SEEDED_VOLUME = '65';

const TODAY_CARD = Object.freeze({
  gameId: DAILY_GAME_ID,
  gameTitle: '镇煞·长夜无尽试炼加时挑战赛',
  result: 'won',
  primaryNumber: 123456789,
  secondaryNumbers: [987654, 12345, 6789],
  timeLabel: '2026-12-08 23:59:59（第 128 届无尽杯决赛加时）',
  accent: '#f0abfc',
});
const PREVIOUS_CARD = Object.freeze({
  gameId: 'snake',
  gameTitle: '贪吃蛇·极速无尽模式周末挑战赛',
  result: 'lost',
  primaryNumber: 98765,
  secondaryNumbers: [4321, 987],
  timeLabel: '2026-12-07 08:05:09（连续第 30 日打卡）',
  accent: '#4ade80',
});
const OLDER_CARD = Object.freeze({
  gameId: 'tetris',
  gameTitle: '俄罗斯方块·大师难度马拉松',
  result: 'ended',
  primaryNumber: 1234567,
  secondaryNumbers: [42, 18],
  timeLabel: '2026-12-06 00:00:00（跨年倒计时特别场）',
  accent: '#60a5fa',
});
const TODAY_ENTRY = Object.freeze({
  date: DAILY_DATE,
  game: DAILY_GAME_ID,
  card: TODAY_CARD,
});
const PREVIOUS_ENTRY = Object.freeze({
  date: '2026-12-07',
  game: 'snake',
  card: PREVIOUS_CARD,
});
const OLDER_ENTRY = Object.freeze({
  date: '2026-12-06',
  game: 'tetris',
  card: OLDER_CARD,
});

const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const TEXT_SCALES = Object.freeze([
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
]);
const UNPLAYED_TOKENS = Object.freeze([
  '每日一局',
  '每天一款游戏，打一局就算打卡。今天的轮换由日期决定，成绩只保存在本机。',
  '2026-12-08',
  '今天轮到',
  DAILY_GAME_TITLE,
  '今天还没打',
  '连续 2 天',
  '打一局今天的 镇煞 就算打卡。',
  '开打今天这一局',
  '返回大厅',
]);
const PLAYED_TOKENS = Object.freeze([
  '每日一局',
  '2026-12-08',
  '今天轮到',
  DAILY_GAME_TITLE,
  '今天已打',
  '连续 3 天',
  '结果：',
  '胜利',
  '主数字',
  '123456789',
  '附加数字',
  '987654、12345、6789',
  '时间',
  TODAY_CARD.timeLabel,
  '再去挑战朋友',
  '返回大厅',
]);
const INVALID_TOKENS = Object.freeze([
  '每日一局',
  '今天的日期不可用',
  '日期必须是本机 YYYY-MM-DD 的合法自然日',
  '返回大厅',
]);
const SCENES = Object.freeze([
  {
    id: 'unplayed-top',
    state: 'unplayed',
    route: '#/daily',
    wait: '[data-testid="daily-unplayed"]',
    scrollTo: null,
    seed: 'previous-days',
    clock: 'fixed',
    tokens: UNPLAYED_TOKENS,
  },
  {
    id: 'unplayed-actions',
    state: 'unplayed',
    route: '#/daily',
    wait: '[data-testid="daily-unplayed"]',
    scrollTo: '.daily-page__actions',
    seed: 'previous-days',
    clock: 'fixed',
    tokens: UNPLAYED_TOKENS,
  },
  {
    id: 'played-top',
    state: 'played',
    route: '#/daily',
    wait: '[data-testid="daily-played"]',
    scrollTo: null,
    seed: 'played',
    clock: 'fixed',
    tokens: PLAYED_TOKENS,
  },
  {
    id: 'played-actions',
    state: 'played',
    route: '#/daily',
    wait: '[data-testid="daily-played"]',
    scrollTo: '.daily-page__actions',
    seed: 'played',
    clock: 'fixed',
    tokens: PLAYED_TOKENS,
  },
  {
    id: 'invalid-top',
    state: 'invalid',
    route: '#/daily',
    wait: '[data-testid="daily-invalid"]',
    scrollTo: null,
    seed: 'none',
    clock: 'invalid',
    tokens: INVALID_TOKENS,
  },
  {
    id: 'invalid-empty',
    state: 'invalid',
    route: '#/daily',
    wait: '[data-testid="daily-invalid"]',
    scrollTo: '.daily-page__empty',
    seed: 'none',
    clock: 'invalid',
    tokens: INVALID_TOKENS,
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
      'use 4800 or below 65534.',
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
  const dailyCss = readFileSync(
    join(root, 'src', 'app', 'daily-page.css'),
    'utf8',
  );
  const present = {
    adaptation: dailyCss.includes(ADAPTATION_MARKER),
    cta:
      dailyCss.includes(DAILY_ADAPTATION_MARKER) &&
      dailyCss.includes(
        'html[data-text-scale="xlarge"] .daily-page__actions .daily-page__cta',
      ),
  };
  if (phase === 'before') {
    check(
      !present.adaptation && !present.cta,
      `Before tree ${tree.short} unexpectedly contains the #2398 daily adaptation marker.`,
    );
  } else {
    check(
      present.adaptation && present.cta,
      `After tree ${tree.short} is missing the #2398 daily adaptation marker.`,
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
        check(
          false,
          `unsupported PNG filter type ${String(filter)} on row ${String(y)}`,
        );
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

function seededEntries(scene, textScale) {
  const entries = {
    'playground:v1:settings.textScale': textScale.id,
    'playground:v1:settings.motion': 'reduce',
    'playground:v1:settings.sound': 'off',
    'playground:v1:settings.volume': SEEDED_VOLUME,
  };
  if (scene.seed === 'previous-days') {
    entries[DAILY_RECORD_KEY] = JSON.stringify({
      version: 1,
      entries: [PREVIOUS_ENTRY, OLDER_ENTRY],
    });
  } else if (scene.seed === 'played') {
    entries[DAILY_RECORD_KEY] = JSON.stringify({
      version: 1,
      entries: [TODAY_ENTRY, PREVIOUS_ENTRY, OLDER_ENTRY],
    });
  }
  return entries;
}

function installProbeAndSeed(page, entries) {
  return page.addInitScript((seeded) => {
    const probe = { fetch: 0, xhr: 0, ws: 0 };
    window.__plan2398DailyProbe = probe;
    window.__plan2398DailyMarker = 'alive';
    if (sessionStorage.getItem('__plan2398DailySeeded') !== '1') {
      for (const [key, value] of Object.entries(seeded)) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem('__plan2398DailySeeded', '1');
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

/**
 * Install an unusable clock for the invalid-date scene. The shell injects the
 * local date key from `new Date()`; overriding the zero-argument constructor
 * makes the real page render its own `invalid-date` state without touching the
 * DOM or the URL. Arguments are forwarded unchanged, so static assets and
 * internal date formatting keep using the native Date.
 */
function installInvalidClock(page) {
  return page.addInitScript(() => {
    const NativeDate = Date;
    function InvalidClockDate(...args) {
      if (args.length === 0) {
        return new NativeDate(Number.NaN);
      }
      return new NativeDate(...args);
    }
    InvalidClockDate.now = () => Number.NaN;
    InvalidClockDate.parse = NativeDate.parse;
    InvalidClockDate.UTC = NativeDate.UTC;
    InvalidClockDate.prototype = NativeDate.prototype;
    Object.setPrototypeOf(InvalidClockDate, NativeDate);
    window.Date = InvalidClockDate;
  });
}

async function openPage(browser, viewport, entries, scene) {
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
  if (scene.clock === 'invalid') {
    await installInvalidClock(page);
  } else {
    await page.clock.setFixedTime(FIXED_NOW_MS);
  }
  return { context, page, pageErrors, consoleErrors, networkRequests };
}

async function readPageState(page, scene, textScale) {
  return page.evaluate(
    ({
      stateKind,
      expectedRootPx,
      expectedTextScale,
      tokens,
      seededKeys,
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
        value === null || value === undefined
          ? null
          : value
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
          text: (element.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 100),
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
      const computed = (selector, property) => {
        const element = document.querySelector(selector);
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        return getComputedStyle(element)[property] ?? null;
      };

      const root = document.documentElement;
      const rootStyle = getComputedStyle(root);
      const pageRoot = document.querySelector('.daily-page');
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
                  .slice(0, 80),
                rect,
                meets44:
                  rect !== null && rect.width >= 44 && rect.height >= 44,
              };
            })
        : [];

      const signature = {
        rootTextScale: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
        pageFontSize: computed('.daily-page', 'fontSize'),
        pageOverflowWrap: computed('.daily-page', 'overflowWrap'),
        pageWidth: rectOf(pageRoot)?.width ?? null,
        todayMinWidth: computed('.daily-page__today', 'minWidth'),
        todayMaxWidth: computed('.daily-page__today', 'maxWidth'),
        todayOverflowWrap: computed('.daily-page__today', 'overflowWrap'),
        statusMinWidth: computed('.daily-page__status', 'minWidth'),
        statusMaxWidth: computed('.daily-page__status', 'maxWidth'),
        statusOverflowWrap: computed('.daily-page__status', 'overflowWrap'),
        cardMinWidth: computed('.daily-page__card', 'minWidth'),
        cardOverflowWrap: computed('.daily-page__card', 'overflowWrap'),
        gameLabelOverflowWrap: computed(
          '.daily-page__game-label',
          'overflowWrap',
        ),
        gameOverflowWrap: computed('.daily-page__game', 'overflowWrap'),
        statusTitleOverflowWrap: computed(
          '.daily-page__status-title',
          'overflowWrap',
        ),
        hintOverflowWrap: computed('.daily-page__hint', 'overflowWrap'),
        resultOverflowWrap: computed('.daily-page__result', 'overflowWrap'),
        numberTermOverflowWrap: computed(
          '.daily-page__number dt',
          'overflowWrap',
        ),
        numberValueOverflowWrap: computed(
          '.daily-page__number dd',
          'overflowWrap',
        ),
        fallbackOverflowWrap: computed(
          '.daily-page__fallback',
          'overflowWrap',
        ),
        numbersColumns: computed('.daily-page__numbers', 'gridTemplateColumns'),
        numbersMinWidth: computed('.daily-page__numbers', 'minWidth'),
        numbersMaxWidth: computed('.daily-page__numbers', 'maxWidth'),
        numberMinWidth: computed('.daily-page__number', 'minWidth'),
        numberMaxWidth: computed('.daily-page__number', 'maxWidth'),
        canvasMaxWidth: computed('.daily-page__canvas', 'maxWidth'),
        canvasWidth:
          rectOf(document.querySelector('.daily-page__canvas'))?.width ?? null,
        actionsFlexDirection: computed(
          '.daily-page__actions',
          'flexDirection',
        ),
        actionsFlexWrap: computed('.daily-page__actions', 'flexWrap'),
        actionsAlignItems: computed('.daily-page__actions', 'alignItems'),
        actionsMinWidth: computed('.daily-page__actions', 'minWidth'),
        actionsMaxWidth: computed('.daily-page__actions', 'maxWidth'),
        actionButtonMinWidth: computed(
          '.daily-page__actions .button',
          'minWidth',
        ),
        actionButtonMinHeight: computed(
          '.daily-page__actions .button',
          'minHeight',
        ),
        actionButtonWhiteSpace: computed(
          '.daily-page__actions .button',
          'whiteSpace',
        ),
        actionButtonOverflowWrap: computed(
          '.daily-page__actions .button',
          'overflowWrap',
        ),
        ctaMinHeight: computed('.daily-page__cta', 'minHeight'),
        emptyMinWidth: computed('.daily-page__empty', 'minWidth'),
        emptyMaxWidth: computed('.daily-page__empty', 'maxWidth'),
        emptyOverflowWrap: computed('.daily-page__empty', 'overflowWrap'),
        emptyTitleOverflowWrap: computed(
          '.daily-page__empty-title',
          'overflowWrap',
        ),
        emptyTextOverflowWrap: computed(
          '.daily-page__empty-text',
          'overflowWrap',
        ),
        emptyButtonMinWidth: computed(
          '.daily-page__empty .button',
          'minWidth',
        ),
        emptyButtonMinHeight: computed(
          '.daily-page__empty .button',
          'minHeight',
        ),
        emptyButtonWhiteSpace: computed(
          '.daily-page__empty .button',
          'whiteSpace',
        ),
        emptyButtonOverflowWrap: computed(
          '.daily-page__empty .button',
          'overflowWrap',
        ),
      };
      signature.numbersTracks = trackCount(signature.numbersColumns);

      const canvas = document.querySelector('.daily-page__canvas');
      const buttons = [
        ...document.querySelectorAll(
          '.daily-page__actions .button, .daily-page__empty .button',
        ),
      ].map((element) => ({
        tagName: element.tagName,
        testId: element.getAttribute('data-testid'),
        className:
          typeof element.className === 'string' ? element.className : '',
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        href: element.getAttribute('href'),
        rect: rectOf(element),
      }));
      const selectedElements = [
        ...document.querySelectorAll(
          '.daily-page h1, .daily-page__intro, .daily-page__date, ' +
            '.daily-page__game-label, .daily-page__game, .daily-page__status-title, ' +
            '.daily-page__streak, .daily-page__hint, .daily-page__result, ' +
            '.daily-page__number, .daily-page__number dt, .daily-page__number dd, ' +
            '.daily-page__fallback, .daily-page__empty-title, ' +
            '.daily-page__empty-text, .daily-page__canvas, ' +
            '.daily-page__actions .button, .daily-page__empty .button',
        ),
      ]
        .filter(isVisible)
        .map((element) =>
          describeElement(
            element,
            '.daily-page__today, .daily-page__status, .daily-page__numbers, ' +
              '.daily-page__card, .daily-page__empty, .daily-page__actions, ' +
              '.daily-page',
          ),
        );

      const probe = window.__plan2398DailyProbe ?? { fetch: 0, xhr: 0, ws: 0 };
      const shellOverflow =
        pageRoot === null
          ? []
          : [...document.querySelectorAll('body *')]
              .filter((element) => {
                if (!(element instanceof HTMLElement)) return false;
                if (element === pageRoot || pageRoot.contains(element)) {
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
        marker: window.__plan2398DailyMarker ?? null,
        rootTextScale: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
        expectedRootPx,
        expectedTextScale,
        overflow: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        pageOverflow:
          pageRoot === null
            ? null
            : {
                scrollWidth: pageRoot.scrollWidth,
                clientWidth: pageRoot.clientWidth,
              },
        shellOverflow,
        tokens: Object.fromEntries(
          tokens.map((token) => [token, document.body.innerText.includes(token)]),
        ),
        state: {
          kind: stateKind,
          heading:
            document.querySelector('#view h1')?.textContent?.trim() ?? null,
          h1Count: document.querySelectorAll('#view h1').length,
          todayCount: document.querySelectorAll('[data-testid="daily-today"]')
            .length,
          todayDate:
            document
              .querySelector('[data-testid="daily-today"]')
              ?.getAttribute('data-date') ?? null,
          todayGameId:
            document
              .querySelector('[data-testid="daily-today"]')
              ?.getAttribute('data-game-id') ?? null,
          dateText:
            document
              .querySelector('[data-testid="daily-date"]')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim() ?? null,
          gameTitle:
            document
              .querySelector('[data-testid="daily-game"]')
              ?.textContent?.trim() ?? null,
          unplayedVisible: isVisible(
            document.querySelector('[data-testid="daily-unplayed"]'),
          ),
          playedVisible: isVisible(
            document.querySelector('[data-testid="daily-played"]'),
          ),
          invalidVisible: isVisible(
            document.querySelector('[data-testid="daily-invalid"]'),
          ),
          streak:
            document
              .querySelector('[data-testid="daily-streak"]')
              ?.textContent?.trim() ?? null,
          result:
            document
              .querySelector('[data-testid="daily-result"]')
              ?.textContent?.trim() ?? null,
          numbers: [...document.querySelectorAll('.daily-page__number')].map(
            (element) => ({
              term:
                (element.querySelector('dt')?.textContent ?? '').trim() || null,
              value:
                (element.querySelector('dd')?.textContent ?? '').trim() || null,
            }),
          ),
          canvas:
            canvas instanceof HTMLCanvasElement
              ? {
                  width: canvas.width,
                  height: canvas.height,
                  ariaLabel: canvas.getAttribute('aria-label'),
                }
              : null,
          buttons,
          invalidText:
            document
              .querySelector('[data-testid="daily-invalid"]')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim() ?? null,
        },
        selectedElements,
        interactiveTargets,
        signature,
        storage: Object.fromEntries(
          seededKeys.map((key) => [key, localStorage.getItem(key)]),
        ),
        probe,
        hasGameDebugSeam: '__playground' in window,
      };
    },
    {
      stateKind: scene.state,
      expectedRootPx: textScale.rootPx,
      expectedTextScale: textScale.id,
      tokens: scene.tokens,
      seededKeys: Object.keys(seededEntries(scene, textScale)),
    },
  );
}

function contentCheck(scene, state) {
  const tokensOk = Object.values(state.tokens).every(Boolean);
  const details = state.state;
  const button = (testId) =>
    details.buttons.find((candidate) => candidate.testId === testId) ?? null;
  const hasButton = (testId) => button(testId) !== null;
  const base =
    tokensOk &&
    details.heading === '每日一局' &&
    details.h1Count === 1 &&
    details.todayDate !== undefined;
  if (details.kind === 'unplayed') {
    return {
      name: 'unplayed daily page renders the rotation, streak and start action for 2026-12-08',
      pass:
        base &&
        details.unplayedVisible &&
        !details.playedVisible &&
        !details.invalidVisible &&
        details.todayCount === 1 &&
        details.todayDate === DAILY_DATE &&
        details.todayGameId === DAILY_GAME_ID &&
        details.gameTitle === DAILY_GAME_TITLE &&
        details.streak === '连续 2 天' &&
        details.result === null &&
        details.numbers.length === 0 &&
        details.canvas === null &&
        details.dateText?.includes(DAILY_DATE) &&
        button('daily-start')?.href ===
          `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}` &&
        button('daily-home')?.href === '#/' &&
        !hasButton('daily-challenge'),
      detail: JSON.stringify({ tokens: state.tokens, state: details }),
    };
  }
  if (details.kind === 'played') {
    const expectedNumbers = [
      { term: '主数字', value: '123456789' },
      { term: '附加数字', value: '987654、12345、6789' },
      { term: '时间', value: TODAY_CARD.timeLabel },
    ];
    return {
      name: 'played daily page renders the saved card, played streak and challenge action',
      pass:
        base &&
        details.playedVisible &&
        !details.unplayedVisible &&
        !details.invalidVisible &&
        details.todayCount === 1 &&
        details.todayDate === DAILY_DATE &&
        details.todayGameId === DAILY_GAME_ID &&
        details.gameTitle === DAILY_GAME_TITLE &&
        details.streak === '连续 3 天' &&
        details.result === '胜利' &&
        JSON.stringify(details.numbers) === JSON.stringify(expectedNumbers) &&
        details.canvas !== null &&
        details.canvas.width === 1080 &&
        details.canvas.height === 1440 &&
        (details.canvas.ariaLabel ?? '').includes('战报') &&
        (button('daily-challenge')?.href ?? '').startsWith(
          `#/games/${DAILY_GAME_ID}?challenge=`,
        ) &&
        button('daily-home')?.href === '#/' &&
        !hasButton('daily-start'),
      detail: JSON.stringify({ tokens: state.tokens, state: details }),
    };
  }
  return {
    name: 'invalid daily date renders the invalid-date empty state and only the home action',
    pass:
      base &&
      details.invalidVisible &&
      !details.unplayedVisible &&
      !details.playedVisible &&
      details.todayCount === 0 &&
      details.gameTitle === null &&
      details.result === null &&
      details.numbers.length === 0 &&
      details.canvas === null &&
      (details.invalidText ?? '').includes('今天的日期不可用') &&
      (details.invalidText ?? '').includes(
        '日期必须是本机 YYYY-MM-DD 的合法自然日',
      ) &&
      button('daily-home')?.href === '#/' &&
      !hasButton('daily-start') &&
      !hasButton('daily-challenge'),
    detail: JSON.stringify({ tokens: state.tokens, state: details }),
  };
}

function afterChecks(state, textScale, viewport) {
  const checks = [];
  checks.push({
    name: 'daily page area has no horizontal overflow',
    pass:
      state.pageOverflow !== null &&
      state.pageOverflow.scrollWidth <= state.pageOverflow.clientWidth + 1,
    detail: `page=${JSON.stringify(state.pageOverflow)}, document=${JSON.stringify(state.overflow)}`,
  });
  checks.push({
    name: 'document has no horizontal overflow at the captured viewport',
    pass: state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    detail: JSON.stringify(state.overflow),
  });
  const outside = state.selectedElements.filter(
    (element) =>
      !element.withinViewportHorizontally || !element.withinContainer,
  );
  const clipped = state.selectedElements.filter((element) => element.clipped);
  checks.push({
    name: 'selected text and controls stay inside their card and horizontal viewport bounds without clipping',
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

  const signature = state.signature;
  const requiredWrap = [['pageOverflowWrap', 'daily page']];
  const requiredZeroMinWidth = [];
  if (state.state.kind !== 'invalid') {
    requiredWrap.push(
      ['gameLabelOverflowWrap', 'game label'],
      ['gameOverflowWrap', 'game title'],
      ['todayOverflowWrap', 'today section'],
      ['statusOverflowWrap', 'status block'],
      ['statusTitleOverflowWrap', 'status title'],
    );
    requiredZeroMinWidth.push(
      ['todayMinWidth', 'today section'],
      ['statusMinWidth', 'status block'],
    );
    if (state.state.kind === 'unplayed') {
      requiredWrap.push(['hintOverflowWrap', 'unplayed hint']);
    }
    if (state.state.kind === 'played') {
      requiredWrap.push(
        ['cardOverflowWrap', 'report card'],
        ['resultOverflowWrap', 'result line'],
        ['numberTermOverflowWrap', 'number term'],
        ['numberValueOverflowWrap', 'number value'],
      );
      requiredZeroMinWidth.push(
        ['cardMinWidth', 'report card'],
        ['numberMinWidth', 'number card'],
      );
    }
  } else {
    requiredWrap.push(
      ['emptyOverflowWrap', 'empty state'],
      ['emptyTitleOverflowWrap', 'empty title'],
      ['emptyTextOverflowWrap', 'empty body'],
    );
    requiredZeroMinWidth.push(['emptyMinWidth', 'empty state']);
  }
  const wrapIssues = requiredWrap.filter(
    ([field]) => signature[field] !== 'anywhere',
  );
  checks.push({
    name: 'long text hooks inherit overflow-wrap: anywhere in every adapted block',
    pass: wrapIssues.length === 0,
    detail: JSON.stringify({
      required: requiredWrap,
      signature,
    }),
  });
  const minWidthIssues = requiredZeroMinWidth
    .filter(([field]) => signature[field] !== '0px')
    .map(([field, label]) => ({ field, label, value: signature[field] }));
  checks.push({
    name: 'adapted grid/flex children keep min-width: 0 so they can shrink',
    pass: minWidthIssues.length === 0,
    detail: JSON.stringify({ issues: minWidthIssues, signature }),
  });

  if (state.state.kind === 'played') {
    const expectedTracks = viewport.width <= 560 ? 1 : 2;
    checks.push({
      name: 'number cards reflow within the page and keep the narrow single-column layout',
      pass:
        signature.numbersTracks === expectedTracks &&
        signature.numbersMinWidth === '0px' &&
        signature.numbersMaxWidth === '100%' &&
        signature.numberMaxWidth === '100%',
      detail: JSON.stringify({
        expectedTracks,
        signature,
      }),
    });
    checks.push({
      name: 'report canvas scales with the root size and never exceeds the page width',
      pass:
        signature.canvasWidth !== null &&
        signature.pageWidth !== null &&
        signature.canvasWidth <= signature.pageWidth + 1 &&
        (viewport.width <= 560 ||
          signature.canvasWidth > 22.5 * textScale.rootPx - 2),
      detail: `rootPx=${String(textScale.rootPx)}, canvasWidth=${String(signature.canvasWidth)}, pageWidth=${String(signature.pageWidth)}, maxWidth=${String(signature.canvasMaxWidth)}`,
    });
  }

  if (state.state.kind !== 'invalid') {
    const expectedDirection = viewport.width <= 560 ? 'column' : 'row';
    const actionIssues = [];
    if (signature.actionsFlexWrap !== 'wrap') actionIssues.push('flex-wrap');
    if (signature.actionsAlignItems !== 'stretch') {
      actionIssues.push('align-items');
    }
    if (signature.actionsFlexDirection !== expectedDirection) {
      actionIssues.push('flex-direction');
    }
    if (signature.actionsMinWidth !== '0px') actionIssues.push('min-width');
    if (signature.actionsMaxWidth !== '100%') actionIssues.push('max-width');
    if (signature.actionButtonMinWidth !== '44px') {
      actionIssues.push('button-min-width');
    }
    if ((parseFloat(signature.actionButtonMinHeight) ?? 0) < 44) {
      actionIssues.push('button-min-height');
    }
    if (signature.actionButtonWhiteSpace !== 'normal') {
      actionIssues.push('button-white-space');
    }
    if (signature.actionButtonOverflowWrap !== 'anywhere') {
      actionIssues.push('button-overflow-wrap');
    }
    if (signature.ctaMinHeight !== '48px') actionIssues.push('cta-min-height');
    checks.push({
      name: 'actions wrap or stack by viewport and every action button keeps a finite target',
      pass: actionIssues.length === 0,
      detail: JSON.stringify({ expectedDirection, actionIssues, signature }),
    });
  } else {
    checks.push({
      name: 'invalid-state home action keeps the 44px target floor',
      pass:
        signature.emptyButtonMinWidth === '44px' &&
        signature.emptyButtonMinHeight === '44px' &&
        signature.emptyButtonWhiteSpace === 'normal' &&
        signature.emptyButtonOverflowWrap === 'anywhere',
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
      new Promise((resolvePromise) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolvePromise(null)),
        );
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
  const entries = seededEntries(scene, textScale);
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport, entries, scene);
  try {
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="daily-page"]', {
      state: 'visible',
    });
    await page.waitForSelector(scene.wait, { state: 'visible' });
    const scroll = await scrollScene(page, scene);
    const file = shotFileName(phase, scene, textScale, viewport);
    console.log(`capturing ${file}`);
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const size = pngSize(bytes);
    const state = await readPageState(page, scene, textScale);
    const checks =
      phase === 'after' ? afterChecks(state, textScale, viewport) : [];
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
            : 'scene is captured with the requested block inside the viewport',
        pass:
          scene.scrollTo === null
            ? scroll.y === 0
            : scroll.targetTop !== null &&
              scroll.targetTop >= -1 &&
              scroll.targetTop < viewport.height,
        detail: JSON.stringify({ ...scroll, viewportHeight: viewport.height }),
      },
      {
        name: 'root mirrors the selected text scale with the expected font size',
        pass:
          state.rootTextScale === textScale.id &&
          state.rootFontSize === `${String(textScale.rootPx)}px` &&
          state.storage['playground:v1:settings.textScale'] === textScale.id,
        detail: `data-text-scale=${String(state.rootTextScale)}, rootFontSize=${String(state.rootFontSize)}, storage=${String(state.storage['playground:v1:settings.textScale'])}`,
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
        name: 'seeded settings and daily history survive the capture',
        pass: Object.entries(entries).every(
          ([key, value]) => state.storage[key] === value,
        ),
        detail: JSON.stringify(state.storage),
      },
      {
        name: 'page did not install the game debug seam',
        pass: !state.hasGameDebugSeam,
        detail: 'window.__playground must stay absent',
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
      state: scene.state,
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
      stateDetails: state.state,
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
    for (const scene of SCENES) {
      for (const textScale of TEXT_SCALES) {
        for (const viewport of VIEWPORTS) {
          expectedFiles.push(shotFileName(phase, scene, textScale, viewport));
        }
      }
    }
  }
  const visibleStates = ['unplayed', 'played', 'invalid'].map((state) => ({
    state,
    pairs: comparisons.filter((item) => item.sceneState === state),
  }));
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
      name: 'every Before / After pair differs in computed layout signature and keeps full PNG dimensions',
      pass: comparisons.every(
        (item) =>
          item.signatureDiffers &&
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
      name: 'each daily state has at least one Before / After pair with a visible pixel difference',
      pass: visibleStates.every(({ pairs }) =>
        pairs.some((item) => item.visibleVisualDifference),
      ),
      detail: visibleStates
        .map(
          ({ state, pairs }) =>
            `${state}: ${String(pairs.filter((item) => item.visibleVisualDifference).length)}/${String(pairs.length)} visible`,
        )
        .join('; '),
    },
    {
      name: 'the Before tree lacks and the After tree contains the #2398 daily adaptation marker',
      pass:
        !beforeMarkers.adaptation &&
        !beforeMarkers.cta &&
        afterMarkers.adaptation &&
        afterMarkers.cta,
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
    subtask: 'daily',
    title:
      '每日一局页 large / xlarge 正文大小 Before / After 证据（#2398，PR #2434）',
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
        selector: DAILY_ADAPTATION_MARKER,
        before: beforeMarkers,
        after: afterMarkers,
      },
    },
    fixedNow: {
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
      dailyDate: DAILY_DATE,
    },
    scenario:
      'Before and After are two fixed product trees built and served inside the fixed container, with the same seeded local settings (text scale, reduced motion, sound off, volume 65) and daily history per scenario. Before is main baseline a3427a22 (settings.textScale mirrors to the root but there is no daily-page adaptation). After is PR #2434 product commit c6a40699, whose product tree adds only the scoped #2398 rules in src/app/daily-page.css. Six scenes cover the unplayed, played and invalid-date states at their top and scrolled actions / empty blocks: unplayed-top, unplayed-actions, played-top, played-actions, invalid-top and invalid-empty. The invalid state uses an unusable zero-argument Date (the shell renders its own invalid-date state). No DOM, CSS, storage value or image is mocked.',
    seed: {
      settings: {
        textScale: TEXT_SCALES.map((textScale) => textScale.id),
        motion: 'reduce',
        sound: 'off',
        volume: SEEDED_VOLUME,
      },
      daily: {
        date: DAILY_DATE,
        gameId: DAILY_GAME_ID,
        unplayedHistory: [PREVIOUS_ENTRY, OLDER_ENTRY],
        playedHistory: [TODAY_ENTRY, PREVIOUS_ENTRY, OLDER_ENTRY],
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
      seed: scene.seed,
      clock: scene.clock,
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
