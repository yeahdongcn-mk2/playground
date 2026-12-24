#!/usr/bin/env node
/**
 * Before / After visual evidence for the six hub game card gamepad hints
 * (Issue #1879 / subtask t1).
 *
 * Before: baseline main, whose six complete game cards have no gamepad copy.
 * After:  the same main-reachable baseline plus the in-repo patch
 *         evidence/plan-1879/after-product.patch, which reconstructs the
 *         historical PR branch product commit b21ce778's product tree; the
 *         cards append one `手柄：...` hint line equal to the shared
 *         `GAMEPAD_HINTS` entry for that game. The historical commit only
 *         explains provenance and is never a reproduction pin.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of every game index, the hub and the shared gamepad contract before
 * any Vite build runs. The After tree must also carry the pinned after-product
 * patch. The same hub scene is rendered by real Chromium in the fixed
 * Playwright container at desktop 1440x1000 (DPR 1), dark theme, reduced
 * motion, zh-CN, after scrolling each game card to the same top offset.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1879-before .plan/plan-1879-after
 *   git archive <baseline> | tar -x -C .plan/plan-1879-before
 *   git archive <baseline> | tar -x -C .plan/plan-1879-after
 *   git apply --unidiff-zero --directory=.plan/plan-1879-after evidence/plan-1879/after-product.patch
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1879/capture.mjs
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1879/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1879';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4715;
const TEMP_DIR = '.plan/plan-1879-captures';
const BEFORE_ROOT = '.plan/plan-1879-before';
const AFTER_ROOT = '.plan/plan-1879-after';
const BEFORE_COMMIT = 'dac430ba0d6582d9d1f5a31579eb0f542fdca607';
/** Main-reachable baseline the After tree starts from; the patch transforms it into the historical After product tree. */
const AFTER_COMMIT = 'dac430ba0d6582d9d1f5a31579eb0f542fdca607';
const AFTER_PATCH = 'evidence/plan-1879/after-product.patch';
const AFTER_PATCH_SHA256 =
  '7e2913e086e83d972ee2582f9545aad08b6dcb39a91e7481e7acad89ca934827';
const BEFORE_PRODUCT_TREE_SHA256 =
  '65bfcf2edf3b815fbb149076a3d3000194b7d9ddb4ddd2bc1883a5efc7423047';
/** Same digest as the historical PR branch product commit b21ce778. */
const AFTER_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const PRODUCT_FILE_COUNT = 178;
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const HUB_HASH = '#/';
const CARD_TOP_OFFSET = 96;
const HUB_SHA256 =
  'e06db95bf058052ff7bf414d73c94ce13c4ab63136e7f3c4ecaf7361cdf3c78a';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const BEFORE_INDEX_SHA256 = Object.freeze({
  snake: '054bc3662dc0e9e69e5e114aa9ea5622046da0a870df3a988ea78fc71da50805',
  tetris: '75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559',
  '2048':
    '6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f',
  breakout:
    'ea131ae7eb0e6748fe2b34c9cee00546b3bb8005a5245ebe1ede45f91b3c8ae0',
  minesweeper:
    '74d6cb564bc411c5fbe112f3a5ae320413d15293ad4faf27846df3bae195598e',
  'zhen-sha':
    'de5a897207996da2a316e8a1d1e09e27d8fc03d8a4b7cde2da8f4512cdcff057',
});
const AFTER_INDEX_SHA256 = Object.freeze({
  snake: '358ea5e2d0a35aebf6d718a5c652b7973ca907a159008670506d00d22556ad2d',
  tetris: 'c9e3ccf86fc274cc686bb923d4fa579fe1886b32eb052c2cb13986898b08f149',
  '2048':
    '20df570b766677ce552407a88148c0b6499815203848efc5d8101fb24d0b89ee',
  breakout:
    '9b0c29c7eb3536ad6c6d73d78b60f4b6705fff3cbc39a81e74378e269531862c',
  minesweeper:
    'a88f144e3483e7e5802839775443a5cccb86674735c727e8af862779068d5146',
  'zhen-sha':
    '23203042277f7573c0fa60d48115ddeb5101844bbd2472d1e4b24c389abc2fa8',
});

/** The six complete game cards, in registry order. */
const GAMES = Object.freeze([
  Object.freeze({
    id: 'snake',
    title: '贪食蛇',
    genre: '街机',
    beforeControls:
      '方向键 / WASD 转向 · 空格 / Enter 开始 / 暂停 · P / Esc 暂停 / 继续 · R 重新开始 · 触屏滑动或 D-pad 转向 · 双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD',
    hint: '方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
  }),
  Object.freeze({
    id: 'tetris',
    title: '俄罗斯方块',
    genre: '街机 · 益智',
    beforeControls:
      '方向键 / WASD 移动旋转 · 空格硬降 · P 暂停 · R 重开 · 触屏方向与硬降按钮 · 双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开',
    hint: '方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
  }),
  Object.freeze({
    id: '2048',
    title: '2048',
    genre: '益智 · 数字',
    beforeControls:
      '方向键 / WASD 滑动 · 触屏在棋盘上滑动 · Space / Enter 开始 / 继续 · P / Esc 暂停 / 继续 · R 开始 / 重新开始',
    hint: '方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始',
  }),
  Object.freeze({
    id: 'breakout',
    title: '打砖块',
    genre: '街机 · 经典',
    beforeControls: '← / → 或 A / D 移动挡板 · 空格发球 / 继续 · 触屏在球场上拖动挡板',
    hint: '方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始',
  }),
  Object.freeze({
    id: 'minesweeper',
    title: '扫雷',
    genre: '益智 · 经典',
    beforeControls:
      '选择预设难度或自定义棋盘 · 左键翻开格子 · 右键插旗 / 取消 · 触屏轻点翻开 / 长按插旗 · 按钮重开或返回大厅',
    hint: '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始',
  }),
  Object.freeze({
    id: 'zhen-sha',
    title: '镇煞',
    genre: '动作 · 弹反',
    beforeControls: '轻点：格挡 · 长按：蓄势 · 松手：棍击',
    hint: 'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始',
  }),
]);
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const AFTER_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const BEFORE_PORT = AFTER_PORT + 1;
if (BEFORE_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${AFTER_PORT} leaves no free port for the Before preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(CAPTURE_REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(CAPTURE_REPO_ROOT, root);
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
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

function prepareTree(root, phase, expectedCommit) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    const patchCommand =
      phase === 'after'
        ? `\n  git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}`
        : '';
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}${patchCommand}`,
    );
  }
  const expectedIndices =
    phase === 'before' ? BEFORE_INDEX_SHA256 : AFTER_INDEX_SHA256;
  const expectedSource =
    phase === 'before' ? expectedCommit : `${expectedCommit} + ${AFTER_PATCH}`;
  const indices = {};
  for (const game of GAMES) {
    const indexPath = join(absolute, 'src', 'games', game.id, 'index.ts');
    check(existsSync(indexPath), `${phase} tree is missing ${indexPath}`);
    const actual = sha256File(indexPath);
    const expected = expectedIndices[game.id];
    check(
      actual === expected,
      `${phase} tree ${root} has ${game.id}/index.ts sha256 ${actual}; ` +
        `expected ${expected} for ${expectedSource}. Refusing to capture a drifted tree.`,
    );
    indices[game.id] = actual;
  }
  const hubPath = join(absolute, 'src', 'app', 'hub.ts');
  check(sha256File(hubPath) === HUB_SHA256, `${phase} tree ${root} hub.ts drifted`);
  const gamepadPath = join(absolute, 'src', 'share', 'gamepad-controls.ts');
  check(
    sha256File(gamepadPath) === GAMEPAD_CONTROLS_SHA256,
    `${phase} tree ${root} gamepad-controls.ts drifted`,
  );
  if (phase === 'after') {
    const patchPath = join(CAPTURE_REPO_ROOT, AFTER_PATCH);
    check(
      existsSync(patchPath),
      `missing after-product patch ${AFTER_PATCH}; the After tree cannot be reproduced`,
    );
    const patchSha256 = sha256File(patchPath);
    check(
      patchSha256 === AFTER_PATCH_SHA256,
      `${AFTER_PATCH} sha256 ${patchSha256} does not match ${AFTER_PATCH_SHA256}`,
    );
  }
  const expectedProductTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const digest = computeProductTreeDigest(absolute);
  const fileCount = Object.keys(digest.files).length;
  check(
    digest.sha256 === expectedProductTree,
    `${phase} tree ${root} product tree sha256 ${digest.sha256}; ` +
      `expected ${expectedProductTree}. Refusing to capture a drifted tree.`,
  );
  check(
    fileCount === PRODUCT_FILE_COUNT,
    `${phase} tree ${root} has ${fileCount} product files; expected ${PRODUCT_FILE_COUNT}`,
  );
  linkSharedDependencies(absolute);
  return {
    root,
    absolute,
    commit: expectedCommit,
    indices,
    hubSha256: HUB_SHA256,
    gamepadControlsSha256: GAMEPAD_CONTROLS_SHA256,
    productTreeSha256: digest.sha256,
    fileCount,
  };
}

function buildTree(tree, phase) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.commit.slice(0, 8)}): ${tree.root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: tree.absolute,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    [join(tree.absolute, 'scripts', 'generate-pwa.mjs')],
    {
      cwd: tree.absolute,
      stdio: 'inherit',
    },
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
    { cwd: tree.absolute, stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

async function stopServer(child) {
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

function pngHeader(buffer) {
  const signature = buffer.subarray(0, 8).toString('hex');
  check(signature === '89504e470d0a1a0a', 'capture did not produce a PNG');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function expectedGenre(phase, game) {
  const controls =
    phase === 'before'
      ? game.beforeControls
      : [game.beforeControls, `手柄：${game.hint}`].join(' · ');
  return `${game.genre} · ${controls}`;
}

function hubState(gameId) {
  const card = document.querySelector(`[data-testid="game-card-${gameId}"]`);
  const genre = card?.querySelector('.game-card-genre');
  const rect = card?.getBoundingClientRect();
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
    cardHref: card?.getAttribute('href') ?? null,
    cardGenre: (genre?.textContent ?? '').trim(),
    cardText: (card?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    cardRect: rect
      ? {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        }
      : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    overflow,
  };
}

function checkHubState(phase, game, state, errors) {
  check(
    state.cardHref === `#/games/${game.id}`,
    `${phase}/${game.id}: unexpected card href ${JSON.stringify(state.cardHref)}`,
  );
  check(
    state.cardRect !== null,
    `${phase}/${game.id}: hub card is missing`,
  );
  check(
    state.cardRect.width > 0 && state.cardRect.height > 0,
    `${phase}/${game.id}: hub card is not visible`,
  );
  check(
    state.cardRect.top >= 0 &&
      state.cardRect.bottom <= state.viewport.height + 1,
    `${phase}/${game.id}: hub card is clipped by the viewport ` +
      `(top ${state.cardRect.top}, bottom ${state.cardRect.bottom}, viewport ${state.viewport.height})`,
  );
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}/${game.id}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}/${game.id}: page reported errors: ${errors.join('; ')}`,
  );
  const expected = expectedGenre(phase, game);
  check(
    state.cardGenre === expected,
    `${phase}/${game.id}: unexpected card controls copy ${JSON.stringify(state.cardGenre)}; expected ${JSON.stringify(expected)}`,
  );
  if (phase === 'before') {
    check(
      !state.cardText.includes('手柄：') &&
        !state.cardText.includes(game.hint),
      `${phase}/${game.id}: baseline card should not mention the gamepad hint yet`,
    );
    return;
  }
  check(
    state.cardText.includes(game.beforeControls),
    `${phase}/${game.id}: after card is missing the existing controls copy`,
  );
  check(
    state.cardText.includes(`手柄：${game.hint}`),
    `${phase}/${game.id}: after card is missing the gamepad hint`,
  );
}

async function capturePhase(browser, origin, phase, viewport, records) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  try {
    for (const game of GAMES) {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          errors.push(message.text());
        }
      });
      try {
        await page.goto(`${origin}/${HUB_HASH}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('h1');
        await page.waitForSelector(`[data-testid="game-card-${game.id}"]`);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.evaluate(
          ({ gameId, topOffset }) => {
            const card = document.querySelector(
              `[data-testid="game-card-${gameId}"]`,
            );
            if (card === null) {
              return;
            }
            const rect = card.getBoundingClientRect();
            window.scrollTo(0, Math.max(0, rect.top + window.scrollY - topOffset));
          },
          { gameId: game.id, topOffset: CARD_TOP_OFFSET },
        );
        await settleCapturePaint(page);
        const state = await page.evaluate(hubState, game.id);
        checkHubState(phase, game, state, errors);
        const name = `${phase}-hub-${game.id}-card-${viewport.name}.png`;
        const rect = state.cardRect;
        check(rect !== null, `${phase}/${game.id}: card rect is missing`);
        const clipLeft = Math.max(0, Math.floor(rect.left - 16));
        const clipTop = Math.max(0, Math.floor(rect.top - 16));
        const clipRight = Math.min(viewport.width, Math.ceil(rect.right + 16));
        const clipBottom = Math.min(viewport.height, Math.ceil(rect.bottom + 16));
        const clip = {
          x: clipLeft,
          y: clipTop,
          width: clipRight - clipLeft,
          height: clipBottom - clipTop,
        };
        const buffer = await page.screenshot({
          clip,
          type: 'png',
          fullPage: false,
          animations: 'disabled',
        });
        writeFileSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, name), buffer);
        const png = pngHeader(buffer);
        check(
          png.width === clip.width && png.height === clip.height,
          `${phase}/${game.id}: unexpected PNG size ${png.width}x${png.height}, ` +
            `expected clip ${clip.width}x${clip.height}`,
        );
        const hintLine = `手柄：${game.hint}`;
        const cardGenreHasHint = state.cardGenre.includes('手柄：');
        const cardTextHasHint = state.cardText.includes('手柄：');
        records.push({
          name,
          phase,
          game: game.id,
          title: game.title,
          viewport: viewport.name,
          viewportPixels: { width: viewport.width, height: viewport.height },
          clip,
          dpr: 1,
          png,
          sha256: createHash('sha256').update(buffer).digest('hex'),
          state,
          expectedGenre: expectedGenre(phase, game),
          assertions: {
            cardVisible:
              state.cardRect !== null &&
              state.cardRect.width > 0 &&
              state.cardRect.height > 0,
            cardFullyInViewport:
              state.cardRect !== null &&
              state.cardRect.top >= 0 &&
              state.cardRect.bottom <= state.viewport.height + 1,
            controlsBefore:
              state.cardGenre === expectedGenre('before', game),
            controlsAfter: state.cardGenre === expectedGenre('after', game),
            gamepadHintBefore: !cardGenreHasHint && !cardTextHasHint,
            gamepadHintAfter:
              state.cardGenre.includes(hintLine) &&
              state.cardText.includes(hintLine),
            noHorizontalOverflow:
              state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
            pageErrors: errors.length,
          },
        });
      } finally {
        await page.close();
      }
    }
  } finally {
    await context.close();
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
  }),
]);
const beforeTree = prepareTree(BEFORE_ROOT, 'before', BEFORE_COMMIT);
const afterTree = prepareTree(AFTER_ROOT, 'after', AFTER_COMMIT);
buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

mkdirSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
let beforeServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(beforeTree, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  for (const viewport of VIEWPORTS) {
    await capturePhase(browser, BEFORE_ORIGIN, 'before', viewport, records);
  }
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterTree, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  for (const viewport of VIEWPORTS) {
    await capturePhase(browser, AFTER_ORIGIN, 'after', viewport, records);
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    title:
      'Six hub game card gamepad controls Before / After evidence (Issue #1879 / t1)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterPatch: AFTER_PATCH,
    afterPatchSha256: AFTER_PATCH_SHA256,
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        productTreeSha256: beforeTree.productTreeSha256,
        fileCount: beforeTree.fileCount,
        indices: beforeTree.indices,
        hubSha256: beforeTree.hubSha256,
        gamepadControlsSha256: beforeTree.gamepadControlsSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        productTreeSha256: afterTree.productTreeSha256,
        fileCount: afterTree.fileCount,
        indices: afterTree.indices,
        hubSha256: afterTree.hubSha256,
        gamepadControlsSha256: afterTree.gamepadControlsSha256,
      },
    },
    captureCommand:
      'npm run screenshots:container -- evidence/plan-1879/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    page: HUB_HASH,
    cardTopOffset: CARD_TOP_OFFSET,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS,
    games: GAMES.map((game) => ({
      id: game.id,
      title: game.title,
      hint: game.hint,
      expectedCardGenre: {
        before: expectedGenre('before', game),
        after: expectedGenre('after', game),
      },
    })),
    records,
  };

  const evidenceDir = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  const reportPath = join(evidenceDir, REPORT_NAME);
  const reportTempPath = `${reportPath}.tmp`;
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const record of records) {
    renameSync(
      join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name),
      join(evidenceDir, record.name),
    );
  }
  renameSync(reportTempPath, reportPath);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      try {
        unlinkSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name));
      } catch {
        // The temporary screenshot may already be gone.
      }
    }
    try {
      unlinkSync(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, `${REPORT_NAME}.tmp`));
    } catch {
      // The report temp was never written or was already published.
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
