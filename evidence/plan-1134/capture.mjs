#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1134 t1 (大厅幽灵墙入口).
 *
 * Both lanes are expanded from `git archive` product trees and built
 * independently; the capture script never builds an unlabelled checkout:
 *
 * - `before`: the current `origin/main` baseline (977777c2). The arcade
 *   opening puts the copy first and the lobby's secondary row under the
 *   featured card holds only「今日一局」and「战绩册」.
 * - `after`: the main-reachable baseline 977777c2 plus the in-repo patch
 *   `evidence/plan-1134/after-product.patch`, which reconstructs the
 *   historical PR branch product commit 5a916e03. The same row paints the
 *   third native link「幽灵墙 →` pointing at `#/ghosts`, including on an
 *   empty ledger.
 *
 * The lobby is captured with a fresh (empty) ghost ledger, so the entry is the
 * only difference in the scene. Every capture uses the same dark colour scheme,
 * `reducedMotion: reduce`, `locale: zh-CN`, `timezoneId: UTC` and fixed clock,
 * at 1440×1000 (DPR 1), 320×640 (DPR 2, mobile / touch) and 390×844 (DPR 2,
 * mobile / touch, the 381–420px band where the compact row rule applies).
 *
 * Before writing a PNG the script asserts the product state it claims: Before
 * has no `enter-ghosts` and no「幽灵墙」text; After has exactly one native
 * `enter-ghosts` anchor with `href="#/ghosts"` in the shared secondary row,
 * sharing the row with「今日一局」and「战绩册」. It also proves the phone
 * contract at both 320×640 and 390×844 (one 44–48px row, no horizontal scroll)
 * and that the featured card keeps the same width as Before. The arcade copy
 * owns the phone first screen after #1140/#1151, so the phone captures scroll
 * the secondary row into view first; the desktop capture stays at scrollY=0.
 * PNGs are staged as `.tmp` and published only after both phases pass, so a
 * failed run cannot replace committed evidence.
 *
 * Usage (prepare the pinned trees on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-1134-before .plan/plan-1134-after
 *   git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C .plan/plan-1134-before
 *   git archive 977777c26c31bcb76b10c51e399ff5fab42a66f4 | tar -x -C .plan/plan-1134-after
 *   git apply --unidiff-zero --directory=.plan/plan-1134-after evidence/plan-1134/after-product.patch
 *   npm run screenshots:container -- evidence/plan-1134/capture.mjs \
 *     --after-commit 977777c26c31bcb76b10c51e399ff5fab42a66f4
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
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
  createMobileContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1134/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1134';
const DEFAULT_PREVIEW_PORT = 4226;

/** Pin the Before product commit the baseline screenshots serve. */
const BEFORE_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';

/**
 * The After product tree is the same main-reachable baseline plus this
 * in-repo patch, reconstructing the historical PR branch commit 5a916e03.
 */
const AFTER_COMMIT = BEFORE_COMMIT;
const AFTER_PATCH = 'evidence/plan-1134/after-product.patch';
const AFTER_PATCH_SHA256 =
  '3e62483941d5fa2902b56008d9ad010efbf6ab1c4bf72f1e7df4e6d5811d422e';
const BEFORE_TREE_SHA256 =
  'bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d';
const AFTER_TREE_SHA256 =
  'b2fd9b21d46fab013feea95ce3753e850a789d2ce5c91066fffd2a78bbca5cce';

/** The lobby route and the documented document title. */
const HUB_HASH = '#/';
const HUB_TITLE = 'Playground Arcade · 六款游戏，打开就玩';

/** Both phases and every PNG share this timezone, locale and theme. */
const TIMEZONE = 'UTC';
const LOCALE = 'zh-CN';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';

/** Canonical ghost-wall href the After entry must use. */
const GHOSTS_HREF = '#/ghosts';

/** Empty-ledger storage key every lane must avoid writing. */
const LEDGER_KEY = 'playground:v1:ghost.history';

/**
 * The three capture targets and their committed PNG dimensions.
 *
 * 390×844 is the 381–420px band where the compact `max-width: 420px` row rule
 * applies but the 320×640 worst case does not; it proves the wider breakpoint
 * keeps the three entries on one line on a common phone width.
 */
const VIEWPORTS = [
  {
    kind: 'desktop',
    label: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
  },
  {
    kind: 'mobile',
    label: '320x640',
    width: 320,
    height: 640,
    deviceScaleFactor: 2,
  },
  {
    kind: 'mobile',
    label: '390x844',
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
  },
];

/**
 * The captured scenes.
 *
 * `breakout` is the main empty-lobby pair on all three viewports: the fixed
 * clock rotates the daily entry to 打砖块. `tetris` adds the 320x640 worst case
 * where the daily title is the widest in the six-game rotation (俄罗斯方块), the
 * state that puts the most intrinsic width on the three-entry row.
 */
const SCENES = [
  {
    id: 'breakout',
    clock: '2026-12-12T12:00:00Z',
    dailyTitle: '打砖块',
    viewports: [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[2]],
  },
  {
    id: 'tetris',
    clock: '2026-12-10T12:00:00Z',
    dailyTitle: '俄罗斯方块',
    viewports: [VIEWPORTS[1]],
  },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
];

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

/** Value after `--flag`, or `fallback` when the flag is absent. */
function argumentValue(flag, fallback) {
  const index = ARGS.indexOf(flag);
  if (index < 0) {
    return fallback;
  }
  const value = ARGS[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value.`);
  }
  return value;
}

const AFTER_COMMIT_ARG = argumentValue('--after-commit', null);
if (AFTER_COMMIT_ARG === null || !/^[0-9a-f]{40}$/.test(AFTER_COMMIT_ARG)) {
  throw new Error(
    '--after-commit <40-hex sha> is mandatory; it labels the main-reachable ' +
      'After baseline tree (plus the in-repo patch) that is built and captured.',
  );
}
if (AFTER_COMMIT_ARG !== AFTER_COMMIT) {
  throw new Error(
    `--after-commit must equal the main-reachable After baseline ${AFTER_COMMIT}; ` +
      `${AFTER_COMMIT_ARG} is not a reachable product pin. Apply ` +
      `${AFTER_PATCH} to that baseline archive instead of naming the historical ` +
      'PR branch commit.',
  );
}

const BEFORE_ROOT = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--before-root', '.plan/plan-1134-before'),
);
const AFTER_ROOT = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--after-root', '.plan/plan-1134-after'),
);
const OUT_DIR = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP_URL = `${ORIGIN}/${HUB_HASH}`;
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const ENGINE = parseCaptureEngine(ARGS);

/**
 * Refuse to label a wrong tree as either lane.
 *
 * `git archive` leaves no `.git`, so the host writes the extracted commit into
 * `.origin-commit`. The marker proves the label; the product-source checks
 * prove the tree still has the behaviour that label claims, so a stale or
 * already-changed archive cannot be captured under a pinned commit it does not
 * contain.
 */
function assertProductTrees() {
  const lanes = [
    {
      name: 'Before',
      root: BEFORE_ROOT,
      commit: BEFORE_COMMIT,
      expectedTree: BEFORE_TREE_SHA256,
      hubHasEntry: false,
      routerHasHref: false,
      cssHasRowHook: false,
    },
    {
      name: 'After',
      root: AFTER_ROOT,
      commit: AFTER_COMMIT,
      expectedTree: AFTER_TREE_SHA256,
      hubHasEntry: true,
      routerHasHref: true,
      cssHasRowHook: true,
    },
  ];
  for (const lane of lanes) {
    if (!existsSync(join(lane.root, 'package.json'))) {
      throw new Error(
        `${lane.name} tree ${lane.root} is missing. Prepare it from ` +
          `\`git archive ${lane.commit.slice(0, 8)}\`` +
          (lane.name === 'After' ? ` plus \`git apply ${AFTER_PATCH}\`` : '') +
          ' as README.md describes.',
      );
    }
    const markerPath = join(lane.root, '.origin-commit');
    if (!existsSync(markerPath)) {
      throw new Error(
        `${lane.name} tree ${lane.root} has no .origin-commit marker; it ` +
          `cannot be proven to be ${lane.commit}.`,
      );
    }
    const marker = readFileSync(markerPath, 'utf8').trim();
    if (marker !== lane.commit) {
      throw new Error(
        `${lane.name} tree ${lane.root} is not pinned to ${lane.commit} ` +
          `(marker ${JSON.stringify(marker)}).`,
      );
    }
    const tree = computeProductTreeDigest(lane.root);
    if (tree.sha256 !== lane.expectedTree) {
      throw new Error(
        `${lane.name} tree ${lane.root} product tree digest ${tree.sha256} ` +
          `!= expected ${lane.expectedTree}; ` +
          (lane.name === 'After'
            ? `apply ${AFTER_PATCH} to the ${AFTER_COMMIT.slice(0, 8)} archive.`
            : 're-extract the pinned archive.'),
      );
    }

    const hub = readFileSync(join(lane.root, 'src', 'app', 'hub.ts'), 'utf8');
    const router = readFileSync(join(lane.root, 'src', 'app', 'router.ts'), 'utf8');
    const css = readFileSync(join(lane.root, 'src', 'styles', 'app.css'), 'utf8');
    const hasEntry = hub.includes('data-testid="enter-ghosts"');
    const hasHref = router.includes('export function ghostsHref');
    const hasRowHook = css.includes('.hero-secondary-entries');
    if (hasEntry !== lane.hubHasEntry) {
      throw new Error(
        `${lane.name} hub.ts ${hasEntry ? 'already has' : 'is missing'} the ` +
          'enter-ghosts link; re-extract the pinned commit.',
      );
    }
    if (hasHref !== lane.routerHasHref) {
      throw new Error(
        `${lane.name} router.ts ${hasHref ? 'already has' : 'is missing'} ` +
          'ghostsHref(); re-extract the pinned commit.',
      );
    }
    if (hasRowHook !== lane.cssHasRowHook) {
      throw new Error(
        `${lane.name} app.css ${hasRowHook ? 'already has' : 'is missing'} ` +
          'the .hero-secondary-entries hook; re-extract the pinned commit.',
      );
    }
  }
  if (AFTER_ROOT === BEFORE_ROOT) {
    throw new Error('The Before and After roots must be different trees.');
  }
}

/** Build one product tree so both lanes capture a production bundle. */
function buildTree(label, root) {
  console.log(`[${label}] building ${root}`);
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error !== undefined) {
    throw new Error(`[${label}] npm run build failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`[${label}] npm run build exited with ${String(result.status)}.`);
  }
}

/** Serve one built tree's `dist/` with the real Vite preview server. */
function startPreviewServer(root) {
  const entry = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  return spawn(
    process.execPath,
    [
      entry,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

/** Stop the preview server and wait for exit, escalating if it ignores TERM. */
async function stopPreviewServer(server) {
  if (server === null || server.exitCode !== null || server.signalCode !== null) {
    return;
  }
  const exited = new Promise((resolveExit) => server.once('exit', resolveExit));
  server.kill('SIGTERM');
  await Promise.race([
    exited,
    new Promise((resolveTimer) => setTimeout(resolveTimer, 5_000)),
  ]);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGKILL');
    await exited;
  }
}

/** The same context options for both lanes and every viewport. */
function contextOptions(viewport) {
  const common = {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
  if (viewport.kind === 'desktop') {
    return common;
  }
  return {
    ...common,
    screen: { width: viewport.width, height: viewport.height },
    isMobile: true,
    hasTouch: true,
  };
}

/** Create the context through the shared capture runtime (records the target). */
function createViewportContext(browser, viewport) {
  const options = contextOptions(viewport);
  return viewport.kind === 'desktop'
    ? createDesktopContext(browser, options)
    : createMobileContext(browser, options);
}

/** Wait for the first shared paint: fonts, the page h1, then a settle. */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 20_000 });
  await settleCapturePaint(page);
}

/** Read the player-visible lobby state the evidence asserts on. */
function readHubState(page) {
  return page.evaluate(({ ghostsHref, ledgerKey }) => {
    const textOf = (element) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const rectOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        right: box.right,
        bottom: box.bottom,
      };
    };
    const control = (id) => {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const style = window.getComputedStyle(element);
      return {
        id,
        tag: element.tagName,
        text: textOf(element),
        href: element.getAttribute('href'),
        tabindex: element.getAttribute('tabindex'),
        ariaDisabled: element.getAttribute('aria-disabled'),
        display: style.display,
        box: rectOf(element),
      };
    };
    const visual = document.querySelector('.hero-visual');
    const wrapper = document.querySelector('.hero-secondary-entries');
    const row = wrapper ?? visual?.querySelector(':scope > div') ?? null;
    let storedLedger = null;
    try {
      storedLedger = window.localStorage.getItem(ledgerKey);
    } catch {
      storedLedger = null;
    }
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      title: document.title,
      scrollY: window.scrollY,
      h1: textOf(document.querySelector('h1')),
      h1Count: document.querySelectorAll('h1').length,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      ghostEntryCount: document.querySelectorAll('[data-testid="enter-ghosts"]')
        .length,
      ghostBlockCount: document.querySelectorAll('[data-testid="hub-ghost"]')
        .length,
      wrapperCount: document.querySelectorAll('.hero-secondary-entries').length,
      wrapperIsVisualChild: wrapper !== null && wrapper.parentElement === visual,
      wrapperChildCount: row === null ? null : row.children.length,
      rowIds:
        row === null
          ? null
          : [...row.querySelectorAll('[data-testid]')].map(
              (element) => element.getAttribute('data-testid'),
            ),
      controls: {
        daily: control('enter-daily'),
        records: control('enter-records'),
        ghosts: control('enter-ghosts'),
      },
      expectedGhostsHref: ghostsHref,
      featureBox: rectOf(
        document.querySelector('[data-testid="game-card-zhen-sha"]'),
      ),
      visualBox: rectOf(visual),
      rowBox: rectOf(row),
      storedLedger,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  }, { ghostsHref: GHOSTS_HREF, ledgerKey: LEDGER_KEY });
}

function pngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`${path} is not a PNG file`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Fail unless `box` is fully painted inside the viewport. */
function assertBoxInViewport(box, viewport, name, label) {
  if (box === null) {
    throw new Error(`${name}: ${label} has no box`);
  }
  if (box.width === 0 || box.height === 0) {
    throw new Error(`${name}: ${label} is not painted`);
  }
  if (
    box.x < -0.5 ||
    box.y < -0.5 ||
    box.right > viewport.width + 0.5 ||
    box.bottom > viewport.height + 0.5
  ) {
    throw new Error(
      `${name}: ${label} is outside the ${viewport.width}x${viewport.height} ` +
        `viewport: ${JSON.stringify(box)}`,
    );
  }
}

/** Assert one lane/viewport before the staged PNG may be published. */
function assertPhase(phase, viewport, scene, state) {
  const label = `${phase} ${scene.id} ${viewport.label}`;
  if (state.route !== 'home') {
    throw new Error(`${label}: expected the home route, got ${String(state.route)}`);
  }
  if (state.title !== HUB_TITLE) {
    throw new Error(`${label}: unexpected document.title ${state.title}`);
  }
  if (state.h1 === null || !state.h1.includes('街机厅开场')) {
    throw new Error(`${label}: unexpected lobby h1 ${String(state.h1)}`);
  }
  if (state.h1Count !== 1) {
    throw new Error(`${label}: expected exactly one h1, got ${state.h1Count}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${label}: the reduced-motion context was not applied`);
  }
  if (state.scrollWidth > state.clientWidth + 1) {
    throw new Error(
      `${label}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} > clientWidth ${state.clientWidth}`,
    );
  }
  if (state.storedLedger !== null) {
    throw new Error(
      `${label}: the empty-lobby lane wrote a ghost ledger ` +
        `(${state.storedLedger.slice(0, 120)})`,
    );
  }
  if (state.ghostBlockCount !== 0) {
    throw new Error(
      `${label}: the empty ledger must not paint the「本机幽灵」block ` +
        `(${state.ghostBlockCount} found)`,
    );
  }

  const daily = state.controls.daily;
  const records = state.controls.records;
  if (daily === null || records === null) {
    throw new Error(`${label}: the daily or records entry is missing`);
  }
  if (daily.text === null || !daily.text.includes(scene.dailyTitle)) {
    throw new Error(
      `${label}: the daily entry text ${JSON.stringify(daily.text)} is not the ` +
        `pinned rotation ${scene.dailyTitle}`,
    );
  }

  if (phase === 'before') {
    if (state.ghostEntryCount !== 0) {
      throw new Error(
        `${label}: Before must not paint enter-ghosts ` +
          `(${state.ghostEntryCount} found)`,
      );
    }
    if (state.bodyText.includes('幽灵墙')) {
      throw new Error(`${label}: Before must not mention 幽灵墙`);
    }
    if (state.wrapperCount !== 0) {
      throw new Error(
        `${label}: Before must not have the .hero-secondary-entries hook ` +
          `(${state.wrapperCount} found)`,
      );
    }
    if (state.rowIds?.join(',') !== 'enter-daily,enter-records') {
      throw new Error(
        `${label}: Before's secondary row must hold only the daily and ` +
          `records entries, got ${JSON.stringify(state.rowIds)}`,
      );
    }
    return;
  }

  if (state.ghostEntryCount !== 1) {
    throw new Error(
      `${label}: After must paint exactly one enter-ghosts entry, ` +
        `got ${state.ghostEntryCount}`,
    );
  }
  if (state.wrapperCount !== 1 || !state.wrapperIsVisualChild) {
    throw new Error(
      `${label}: the ghosts entry must live in the single secondary row ` +
        `inside .hero-visual (wrappers ${state.wrapperCount})`,
    );
  }
  if (
    state.rowIds?.join(',') !== 'enter-daily,enter-records,enter-ghosts'
  ) {
    throw new Error(
      `${label}: the secondary row order must stay daily, records, ghosts; ` +
        `got ${JSON.stringify(state.rowIds)}`,
    );
  }
  if (state.wrapperChildCount !== 3) {
    throw new Error(
      `${label}: the secondary row must hold three controls, ` +
        `got ${state.wrapperChildCount}`,
    );
  }

  const ghosts = state.controls.ghosts;
  if (ghosts === null) {
    throw new Error(`${label}: the ghosts entry has no node`);
  }
  if (ghosts.tag !== 'A') {
    throw new Error(`${label}: the ghosts entry is a ${ghosts.tag}, not an anchor`);
  }
  if (ghosts.href !== state.expectedGhostsHref) {
    throw new Error(
      `${label}: the ghosts entry href is ${String(ghosts.href)}, ` +
        `expected ${state.expectedGhostsHref}`,
    );
  }
  if (ghosts.tabindex !== null || ghosts.ariaDisabled !== null) {
    throw new Error(
      `${label}: the ghosts entry uses tabindex/aria-disabled instead of a ` +
        'native anchor',
    );
  }
  if (ghosts.text === null || !ghosts.text.includes('幽灵墙')) {
    throw new Error(`${label}: the ghosts entry is missing the 幽灵墙 label`);
  }
  if (ghosts.display === 'none') {
    throw new Error(`${label}: the ghosts entry is hidden`);
  }

  // All three entries must share one row: their tops agree and each is fully
  // inside the captured viewport (the phone lanes scroll the row into view
  // first).
  const tops = [daily, records, ghosts].map((control) => {
    if (control.box === null) {
      throw new Error(`${label}: ${control.id} has no box`);
    }
    return control.box.y;
  });
  const firstTop = tops[0];
  if (tops.some((top) => firstTop === undefined || Math.abs(top - firstTop) > 0.5)) {
    throw new Error(
      `${label}: the three secondary entries do not share one row ` +
        `(tops ${JSON.stringify(tops)})`,
    );
  }
  for (const control of [daily, records, ghosts]) {
    assertBoxInViewport(control.box, viewport, label, control.id);
  }
  // A too-wide row would make the flex items shrink and the pill text wrap:
  // tops still agree, but every pill grows from the 45.5px band to ~69px and
  // the row overflows the 320px-wide viewport. Heights must stay one line.
  const heights = [daily, records, ghosts].map(
    (control) => control.box?.height ?? 0,
  );
  if (heights.some((height) => height < 44)) {
    throw new Error(
      `${label}: a secondary entry is shorter than the 44px touch target ` +
        `(heights ${JSON.stringify(heights)})`,
    );
  }
  if (heights.some((height) => height > 48)) {
    throw new Error(
      `${label}: a secondary entry wrapped onto a second text line ` +
        `(heights ${JSON.stringify(heights)})`,
    );
  }
  const firstHeight = heights[0];
  if (
    heights.some(
      (height) => firstHeight === undefined || Math.abs(height - firstHeight) > 0.5,
    )
  ) {
    throw new Error(
      `${label}: the three secondary entries are not one line ` +
        `(heights ${JSON.stringify(heights)})`,
    );
  }
  if (state.featureBox === null || state.rowBox === null) {
    throw new Error(`${label}: the featured card or secondary row is missing`);
  }
  if (state.rowBox.y < state.featureBox.bottom - 0.5) {
    throw new Error(
      `${label}: the secondary row overlaps the featured card ` +
        `(row ${JSON.stringify(state.rowBox)}, card ` +
        `${JSON.stringify(state.featureBox)})`,
    );
  }
}

/** Assert the lane-to-lane comparison the Before / After pair claims. */
function assertLaneComparison(before, after) {
  for (const scene of SCENES) {
    for (const viewport of scene.viewports) {
      const key = `${scene.id}:${viewport.label}`;
      const beforeState = before.get(key)?.state;
      const afterState = after.get(key)?.state;
      if (beforeState === undefined || afterState === undefined) {
        throw new Error(`${key}: one lane has no captured state`);
      }
      if (beforeState.featureBox === null || afterState.featureBox === null) {
        throw new Error(`${key}: the featured card is missing`);
      }
      if (
        Math.abs(beforeState.featureBox.width - afterState.featureBox.width) >
        0.5
      ) {
        throw new Error(
          `${key}: the third entry changed the featured card width ` +
            `(${beforeState.featureBox.width} -> ${afterState.featureBox.width})`,
        );
      }
    }
  }
}

/** One staged PNG plus the product state it proves. */
async function capture(browser, origin, phase, scene, viewport) {
  const file = shotName(phase, scene, viewport);
  const final = join(OUT_DIR, file);
  const temp = `${final}.tmp`;
  const context = await createViewportContext(browser, viewport);
  try {
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    // Pin the scene's clock before the app boots so both lanes rotate the
    // daily entry to the same game.
    await page.clock.setFixedTime(new Date(scene.clock));
    await page.goto(APP_URL, { waitUntil: 'networkidle' });
    await waitForPageReady(page);

    // After #1140/#1151 the phone flow puts the arcade copy and its CTA on the
    // first screen; the secondary row follows the featured card below it. Put
    // that row in view for the phone captures so Before/After shows the entry
    // that changed. Desktop keeps scrollY=0, where the row already sits inside
    // the 1440x1000 first screen.
    if (viewport.kind === 'mobile') {
      await page.evaluate(() => {
        const row =
          document.querySelector('.hero-secondary-entries') ??
          document.querySelector('.hero-visual > div');
        row?.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
      await settleCapturePaint(page);
    }

    const state = await readHubState(page);
    if (pageErrors.length > 0) {
      throw new Error(
        `${phase} ${scene.id} ${viewport.label}: page errors: ${pageErrors.join(' | ')}`,
      );
    }
    assertPhase(phase, viewport, scene, state);

    await page.screenshot({
      path: temp,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    const png = pngSize(temp);
    const expectedWidth = viewport.width * viewport.deviceScaleFactor;
    const expectedHeight = viewport.height * viewport.deviceScaleFactor;
    if (png.width !== expectedWidth || png.height !== expectedHeight) {
      throw new Error(
        `${phase} ${scene.id} ${viewport.label}: PNG ${png.width}x${png.height} ` +
          `does not match DPR ${viewport.deviceScaleFactor} ` +
          `(${expectedWidth}x${expectedHeight})`,
      );
    }
    const record = {
      file,
      phase,
      scene,
      viewport,
      state,
      pageErrors,
      png,
      sha256: sha256(temp),
    };
    console.log(
      JSON.stringify({
        file,
        phase,
        scene: scene.id,
        viewport: viewport.label,
        dpr: viewport.deviceScaleFactor,
        png,
        sha256: record.sha256,
        dailyText: state.controls.daily?.text ?? null,
        entryHeights: [state.controls.daily, state.controls.records, state.controls.ghosts]
          .filter(Boolean)
          .map((control) => control.box?.height ?? null),
        ghostEntry: state.ghostEntryCount,
        rowIds: state.rowIds,
      }),
    );
    return record;
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The screenshot may not have been written yet.
    }
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}

/** The committed image name for one lane / scene / viewport pair. */
function shotName(phase, scene, viewport) {
  return `${phase}-hub-ghosts-entry-${scene.id}-${viewport.label}.png`;
}

/** Capture every viewport of every scene for one lane, reusing one server. */
async function captureLane(browser, origin, phase, records) {
  for (const scene of SCENES) {
    for (const viewport of scene.viewports) {
      records.push(await capture(browser, origin, phase, scene, viewport));
    }
  }
}

async function captureBeforeAndAfter() {
  assertProductTrees();

  buildTree(`before (${BEFORE_SHORT})`, BEFORE_ROOT);
  buildTree(`after (${AFTER_SHORT})`, AFTER_ROOT);

  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  const records = [];
  let published = false;
  try {
    await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
    beforeServer = startPreviewServer(BEFORE_ROOT);
    await waitForPreviewServer(beforeServer, {
      origin: ORIGIN,
      port: PORT,
      timeoutMs: 60_000,
    });
    browser = await launchCaptureBrowser(ENGINE);
    await captureLane(browser, ORIGIN, 'before', records);
    await stopPreviewServer(beforeServer);
    beforeServer = null;

    afterServer = startPreviewServer(AFTER_ROOT);
    await waitForPreviewServer(afterServer, {
      origin: ORIGIN,
      port: PORT,
      timeoutMs: 60_000,
    });
    await captureLane(browser, ORIGIN, 'after', records);

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });
    const byLane = (phase) =>
      new Map(
        records
          .filter((record) => record.phase === phase)
          .map((record) => [
            `${record.scene.id}:${record.viewport.label}`,
            record,
          ]),
      );
    assertLaneComparison(byLane('before'), byLane('after'));

    // Publish only after every assertion passed, so a failed run cannot
    // replace the committed evidence.
    for (const record of records) {
      renameSync(join(OUT_DIR, `${record.file}.tmp`), join(OUT_DIR, record.file));
    }

    const report = {
      baselineCommit: BEFORE_COMMIT,
      baselineShort: BEFORE_SHORT,
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_SHORT,
      afterPatch: AFTER_PATCH,
      afterPatchSha256: AFTER_PATCH_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      captureCommand:
        `npm run screenshots:container -- ${SCRIPT_NAME} ` +
        `--after-commit ${AFTER_COMMIT}`,
      engine: engineLabel(ENGINE),
      browserVersion: browser.version(),
      capturedAt: new Date().toISOString(),
      port: PORT,
      url: APP_URL,
      phaseOrder: ['before', 'after'],
      context: {
        colorScheme: COLOR_SCHEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezoneId: TIMEZONE,
        ghostLedger: 'empty',
      },
      scenes: SCENES.map(({ id, clock, dailyTitle, viewports }) => ({
        id,
        clock,
        dailyTitle,
        viewports: viewports.map((viewport) => viewport.label),
      })),
      viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
      rows: records.map((record) => ({
        file: record.file,
        phase: record.phase,
        scene: record.scene.id,
        dailyTitle: record.scene.dailyTitle,
        viewport: record.viewport.label,
        deviceScaleFactor: record.viewport.deviceScaleFactor,
        png: record.png,
        sha256: record.sha256,
        state: record.state,
        pageErrors: record.pageErrors,
      })),
    };
    writeFileSync(
      join(OUT_DIR, 'capture-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    published = true;
    console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
  } finally {
    if (!published) {
      for (const record of records) {
        try {
          unlinkSync(join(OUT_DIR, `${record.file}.tmp`));
        } catch {
          // Already renamed or never written.
        }
      }
    }
    await closeCaptureBrowser(browser);
    await stopPreviewServer(beforeServer);
    await stopPreviewServer(afterServer);
  }
}

mkdirSync(OUT_DIR, { recursive: true });
await captureBeforeAndAfter();
