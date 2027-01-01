#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2397 task t0: the settings-page
 * "正文大小" three-tier text-scale card.
 *
 * Before: main baseline d11de418, whose settings page has the existing sound,
 *         volume and motion cards plus 本机数据, but no 正文大小 card.
 * After:  product commit 448c2574c320cbfda67098056f9e624856a32b43, which adds the 正文大小 card with
 *         three native radios, SettingsService wiring and 44px hit targets.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures `#/settings` at 1440x1000 and 320x640, DPR 1, dark theme, reduced
 * motion disabled, zh-CN and UTC. After also records the 特大 tier selected
 * with real ArrowRight key presses on the native radio group.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2397-before .plan/plan-2397-after
 *   git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2397-before
 *   git archive 448c2574c320cbfda67098056f9e624856a32b43 | tar -x -C .plan/plan-2397-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2397/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2397/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2397';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2397-before';
const AFTER_ROOT = '.plan/plan-2397-after';
const DEFAULT_PREVIEW_PORT = 4796;

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '448c2574c320cbfda67098056f9e624856a32b43';
const AFTER_PRODUCT_SHORT = '448c2574';
const BEFORE_PRODUCT_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_PRODUCT_TREE_SHA256 = '43c261f3db477e1ded02b0cebb5f1794601014210adeb097bde86bd5d0ffbb2a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 205;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'no-preference';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SETTINGS_ROUTE = '#/settings';
const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SHOTS = Object.freeze([
  {
    phase: 'before',
    scene: 'settings',
    stateId: 'default',
    prefix: 'before-settings',
  },
  {
    phase: 'after',
    scene: 'settings',
    stateId: 'default',
    prefix: 'after-settings-default',
  },
  {
    phase: 'after',
    scene: 'settings',
    stateId: 'xlarge',
    prefix: 'after-settings-xlarge',
  },
]);
const EXISTING_CONTROL_IDS = Object.freeze([
  'settings-sound',
  'settings-volume',
  'settings-motion-system',
  'settings-motion-reduce',
  'settings-home',
]);
const TEXT_CONTROL_IDS = Object.freeze({
  normal: 'settings-text-normal',
  large: 'settings-text-large',
  xlarge: 'settings-text-xlarge',
});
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
    window.__plan2397Probe = probe;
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

async function readPageState(page) {
  return page.evaluate(
    ({ existingIds, textIds, storageKey }) => {
      const probe = window.__plan2397Probe ?? { fetch: 0, xhr: 0, ws: 0 };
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
      const compact = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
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
      const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
      const readStorage = (key) => {
        try {
          return localStorage.getItem(key);
        } catch {
          return null;
        }
      };
      const describe = (id) => {
        const element = byTestId(id);
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        return {
          testId: id,
          tagName: element.tagName,
          type: element.getAttribute('type'),
          text: compact(element.textContent),
          label:
            element instanceof HTMLInputElement
              ? compact(element.labels?.[0]?.textContent)
              : null,
          value:
            element instanceof HTMLInputElement ? element.value : null,
          checked:
            element instanceof HTMLInputElement ? element.checked : null,
          ariaChecked: element.getAttribute('aria-checked'),
          href:
            element instanceof HTMLAnchorElement
              ? element.getAttribute('href')
              : null,
          visible: isVisible(element),
          rect: rectOf(element),
        };
      };
      const describeTextControl = (id) => {
        const input = byTestId(id);
        if (!(input instanceof HTMLInputElement)) {
          return null;
        }
        return {
          testId: id,
          tagName: input.tagName,
          type: input.type,
          name: input.name,
          value: input.value,
          checked: input.checked,
          ariaChecked: input.getAttribute('aria-checked'),
          label: compact(input.labels?.[0]?.textContent),
          labelFor: input.labels?.[0]?.getAttribute('for') ?? null,
          visible: isVisible(input),
          rect: rectOf(input),
        };
      };
      const textCard = document.querySelector(
        'section.settings-card[aria-labelledby="settings-text-scale-title"]',
      );
      const textHeading = textCard?.querySelector('#settings-text-scale-title');
      const textFieldset = textCard?.querySelector('fieldset');
      const root = document.documentElement;
      const active = document.activeElement;
      const lede = document.querySelector('.settings-page__lede');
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
        bodyText: compact(document.body.textContent),
        textCard:
          textCard instanceof HTMLElement
            ? {
                tagName: textCard.tagName,
                className: textCard.className,
                ariaLabelledby: textCard.getAttribute('aria-labelledby'),
                headingId: textHeading?.id ?? null,
                heading: compact(textHeading?.textContent),
                hint: compact(
                  textCard.querySelector('.settings-card__hint')?.textContent,
                ),
                fieldsetTag: textFieldset?.tagName ?? null,
                legend: compact(
                  textFieldset?.querySelector('legend')?.textContent,
                ),
                rect: rectOf(textCard),
                visible: isVisible(textCard),
              }
            : null,
        textScale: {
          normal: describeTextControl(textIds.normal),
          large: describeTextControl(textIds.large),
          xlarge: describeTextControl(textIds.xlarge),
        },
        existing: existingIds.map(describe),
        cards: [...document.querySelectorAll('#view .settings-card')].map(
          (card) => ({
            heading: compact(card.querySelector('h2')?.textContent),
            rect: rectOf(card),
          }),
        ),
        home: describe('settings-home'),
        root: {
          dataTextScale: root.getAttribute('data-text-scale'),
          fontSize: getComputedStyle(root).fontSize,
        },
        representative:
          lede instanceof HTMLElement
            ? {
                selector: '.settings-page__lede',
                fontSize: getComputedStyle(lede).fontSize,
              }
            : null,
        hintFontSize:
          textCard?.querySelector('.settings-card__hint') instanceof
          HTMLElement
            ? getComputedStyle(
                textCard.querySelector('.settings-card__hint'),
              ).fontSize
            : null,
        overflow: {
          scrollWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          overflowing: [...document.querySelectorAll('body *')]
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return {
                tag: element.tagName,
                className:
                  typeof element.className === 'string'
                    ? element.className
                    : '',
                testId: element.getAttribute('data-testid'),
                left: Number(rect.left.toFixed(2)),
                right: Number(rect.right.toFixed(2)),
                width: Number(rect.width.toFixed(2)),
              };
            })
            .filter(
              (item) =>
                item.width > 0 &&
                (item.right > window.innerWidth + 0.5 || item.left < -0.5),
            )
            .slice(0, 20),
        },
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        storage: {
          keys,
          length: keys.length,
          textScale: readStorage(storageKey),
        },
        probe: {
          fetch: probe.fetch,
          xhr: probe.xhr,
          ws: probe.ws,
        },
        activeElement: {
          tagName: active instanceof HTMLElement ? active.tagName : null,
          testId:
            active instanceof HTMLElement
              ? active.getAttribute('data-testid')
              : null,
        },
        url: window.location.href,
        scroll: {
          y: Math.round(window.scrollY),
          height: root.scrollHeight,
        },
      };
    },
    {
      existingIds: EXISTING_CONTROL_IDS,
      textIds: TEXT_CONTROL_IDS,
      storageKey: TEXT_SCALE_KEY,
    },
  );
}

function overlaps(a, b) {
  if (a === null || b === null) {
    return false;
  }
  return (
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top
  );
}

function rectPassesTarget(rect, label, assertions) {
  const pass = rect !== null && rect.width >= 44 && rect.height >= 44;
  assertions.push({
    name: `${label} hit area is at least 44x44 CSS px`,
    pass,
    detail: rect === null ? 'missing' : `${rect.width}x${rect.height}`,
  });
}

function rectInsideViewport(rect, viewport) {
  return (
    rect !== null &&
    rect.left >= -0.5 &&
    rect.right <= viewport.width + 0.5 &&
    rect.top >= -0.5 &&
    rect.bottom <= viewport.height + 0.5
  );
}

function pxValue(value) {
  return typeof value === 'string' ? Number.parseFloat(value) : Number.NaN;
}

function near(actual, expected, tolerance) {
  return (
    Number.isFinite(actual) &&
    Math.abs(actual - expected) <= tolerance
  );
}

function isKnownSiteHeaderOverflow(viewport, phase, stateId, state) {
  const scrolls = state.overflow.scrollWidth > state.overflow.clientWidth + 1;
  const onlySiteHeader =
    state.overflow.overflowing.length > 0 &&
    state.overflow.overflowing.every(
      (item) =>
        /(^|\s)site-nav(\s|$)/.test(item.className) ||
        item.testId === 'enter-settings',
    );
  return (
    phase === 'after' &&
    stateId === 'xlarge' &&
    viewport.width === 320 &&
    scrolls &&
    onlySiteHeader
  );
}

function commonAssertions(
  viewport,
  state,
  pageErrors,
  consoleErrors,
  networkRequests,
  phase,
  stateId,
) {
  const overflowDetail = `scrollWidth=${state.overflow.scrollWidth}, clientWidth=${state.overflow.clientWidth}, overflowing=${JSON.stringify(state.overflow.overflowing)}`;
  const knownShellOverflow = isKnownSiteHeaderOverflow(
    viewport,
    phase,
    stateId,
    state,
  );
  return [
    {
      name: 'viewport matches the captured size',
      pass:
        state.viewport.width === viewport.width &&
        state.viewport.height === viewport.height,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${state.viewport.width}x${state.viewport.height}`,
    },
    {
      name: knownShellOverflow
        ? 'document horizontal overflow at 320px xlarge is limited to the pre-existing site header nav (#2398)'
        : 'document has no horizontal scroll',
      pass:
        knownShellOverflow ||
        state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
      detail: overflowDetail,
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
      name: 'page made no fetch, XHR or WebSocket requests',
      pass:
        state.probe.fetch === 0 &&
        state.probe.xhr === 0 &&
        state.probe.ws === 0 &&
        networkRequests.length === 0,
      detail: `fetch=${state.probe.fetch}, xhr=${state.probe.xhr}, ws=${state.probe.ws}, requests=${networkRequests.length}`,
    },
  ];
}

function existingControlsAssertion(state) {
  const map = new Map(
    state.existing.filter((item) => item !== null).map((item) => [
      item.testId,
      item,
    ]),
  );
  const sound = map.get('settings-sound');
  const volume = map.get('settings-volume');
  const motionSystem = map.get('settings-motion-system');
  const motionReduce = map.get('settings-motion-reduce');
  const home = map.get('settings-home');
  const pass =
    sound !== undefined &&
    sound.tagName === 'INPUT' &&
    sound.type === 'checkbox' &&
    sound.checked === true &&
    sound.ariaChecked === 'true' &&
    sound.label === '音效' &&
    sound.visible === true &&
    volume !== undefined &&
    volume.tagName === 'INPUT' &&
    volume.type === 'range' &&
    volume.value === '100' &&
    volume.label === '音量' &&
    volume.visible === true &&
    motionSystem !== undefined &&
    motionSystem.tagName === 'INPUT' &&
    motionSystem.type === 'radio' &&
    motionSystem.checked === true &&
    motionSystem.ariaChecked === 'true' &&
    motionSystem.label === '跟随系统' &&
    motionSystem.visible === true &&
    motionReduce !== undefined &&
    motionReduce.tagName === 'INPUT' &&
    motionReduce.type === 'radio' &&
    motionReduce.checked === false &&
    motionReduce.ariaChecked === 'false' &&
    motionReduce.label === '始终减弱' &&
    motionReduce.visible === true &&
    home !== undefined &&
    home.tagName === 'A' &&
    home.href === '#/' &&
    home.text === '返回大厅' &&
    home.visible === true;
  return {
    name: 'existing sound/volume/motion controls and 返回大厅 keep their defaults, labels and testids',
    pass,
    detail: JSON.stringify({ sound, volume, motionSystem, motionReduce, home }),
  };
}

function textScaleGroupAssertion(state, stateId) {
  const selected = stateId === 'xlarge' ? 'xlarge' : 'normal';
  const expected = [
    [state.textScale.normal, 'normal', '标准'],
    [state.textScale.large, 'large', '大'],
    [state.textScale.xlarge, 'xlarge', '特大'],
  ];
  return expected.map(([control, value, label]) => {
    const checked = value === selected;
    return {
      control,
      pass:
        control !== null &&
        control.tagName === 'INPUT' &&
        control.type === 'radio' &&
        control.name === 'settings-text-scale' &&
        control.value === value &&
        control.label === label &&
        control.labelFor === `${control.testId}-input` &&
        control.checked === checked &&
        control.ariaChecked === String(checked) &&
        control.visible === true,
    };
  });
}

function cardOverlapAssertion(state, viewport) {
  const cardRect = state.textCard?.rect ?? null;
  const overlapping = state.cards
    .filter((card) => card.heading !== '正文大小')
    .filter((card) => overlaps(cardRect, card.rect))
    .map((card) => card.heading);
  if (overlaps(cardRect, state.home?.rect ?? null)) {
    overlapping.push('返回大厅');
  }
  const inside = rectInsideViewport(cardRect, viewport);
  return [
    {
      name: '正文大小 card does not overlap existing cards or the 返回大厅 link',
      pass: overlapping.length === 0,
      detail:
        overlapping.length === 0
          ? `checked ${String(state.cards.length)} cards and home`
          : overlapping.join(', '),
    },
    {
      name: '正文大小 card is fully visible inside the viewport after scrolling',
      pass: inside,
      detail: JSON.stringify(cardRect),
    },
  ];
}

function buildAssertions(
  phase,
  stateId,
  viewport,
  state,
  pageErrors,
  consoleErrors,
  networkRequests,
  transitions,
) {
  const assertions = commonAssertions(
    viewport,
    state,
    pageErrors,
    consoleErrors,
    networkRequests,
    phase,
    stateId,
  );
  assertions.push({
    name: 'settings page rendered at #/settings',
    pass: state.settingsPageExists === true,
    detail: `settingsPage=${String(state.settingsPageExists)}, viewport=${String(state.viewport.width)}x${String(state.viewport.height)}`,
  });
  assertions.push(existingControlsAssertion(state));

  if (phase === 'before') {
    assertions.push({
      name: 'baseline has no 正文大小 card or text-scale radios',
      pass:
        state.textCard === null &&
        state.textScale.normal === null &&
        state.textScale.large === null &&
        state.textScale.xlarge === null &&
        !state.bodyText.includes('正文大小') &&
        !state.bodyText.includes('六款游戏界面'),
      detail: `card=${String(state.textCard !== null)}, radios=${String(state.textScale.normal !== null)}, hasCopy=${String(state.bodyText.includes('正文大小'))}`,
    });
    assertions.push({
      name: 'baseline keeps the default root without data-text-scale and writes no storage key',
      pass:
        state.root.dataTextScale === null &&
        state.root.fontSize === '16px' &&
        state.storage.keys.length === 0 &&
        state.storage.textScale === null,
      detail: `dataTextScale=${JSON.stringify(state.root.dataTextScale)}, rootFontSize=${JSON.stringify(state.root.fontSize)}, keys=${JSON.stringify(state.storage.keys)}`,
    });
    assertions.push({
      name: 'baseline card order is 音效 / 音量 / 动画 / 本机数据 with no 正文大小 card',
      pass:
        JSON.stringify(state.cards.map((card) => card.heading)) ===
        JSON.stringify(['音效', '音量', '动画', '本机数据']),
      detail: JSON.stringify(state.cards.map((card) => card.heading)),
    });
    assertions.push({
      name: 'baseline 本机数据 card is visible in the captured viewport',
      pass:
        rectInsideViewport(
          state.cards.find((card) => card.heading === '本机数据')?.rect ?? null,
          viewport,
        ) && state.home !== null && state.home.visible === true,
      detail: JSON.stringify(
        state.cards.find((card) => card.heading === '本机数据')?.rect ?? null,
      ),
    });
    return assertions;
  }

  assertions.push({
    name: 'After renders the 正文大小 section.settings-card with fieldset / legend and hint copy',
    pass:
      state.textCard !== null &&
      state.textCard.tagName === 'SECTION' &&
      state.textCard.className === 'settings-card' &&
      state.textCard.ariaLabelledby === 'settings-text-scale-title' &&
      state.textCard.headingId === 'settings-text-scale-title' &&
      state.textCard.heading === '正文大小' &&
      state.textCard.fieldsetTag === 'FIELDSET' &&
      state.textCard.legend === '正文大小' &&
      state.textCard.hint.includes('立即改变整站文字大小') &&
      state.textCard.hint.includes('六款游戏界面') &&
      state.textCard.visible === true,
    detail: JSON.stringify(state.textCard),
  });
  assertions.push({
    name: 'After card order inserts 正文大小 between 动画 and 本机数据',
    pass:
      JSON.stringify(state.cards.map((card) => card.heading)) ===
      JSON.stringify(['音效', '音量', '动画', '正文大小', '本机数据']),
    detail: JSON.stringify(state.cards.map((card) => card.heading)),
  });
  for (const item of textScaleGroupAssertion(state, stateId)) {
    assertions.push({
      name: `After radio group keeps three native radios named settings-text-scale with ${stateId === 'xlarge' ? '特大' : '标准'} selected`,
      pass: item.pass,
      detail: JSON.stringify(item.control),
    });
  }
  for (const [key, label] of [
    ['normal', '标准 radio'],
    ['large', '大 radio'],
    ['xlarge', '特大 radio'],
  ]) {
    rectPassesTarget(
      state.textScale[key]?.rect ?? null,
      label,
      assertions,
    );
  }
  assertions.push(...cardOverlapAssertion(state, viewport));

  if (stateId === 'default') {
    assertions.push({
      name: 'After default selects 标准, keeps data-text-scale=normal, root 16px and writes no key',
      pass:
        state.root.dataTextScale === 'normal' &&
        state.root.fontSize === '16px' &&
        state.storage.keys.length === 0 &&
        state.storage.textScale === null,
      detail: `dataTextScale=${JSON.stringify(state.root.dataTextScale)}, rootFontSize=${JSON.stringify(state.root.fontSize)}, keys=${JSON.stringify(state.storage.keys)}, stored=${JSON.stringify(state.storage.textScale)}`,
    });
    assertions.push({
      name: 'After default representative settings text is 15.2px at the 16px root',
      pass: near(pxValue(state.representative?.fontSize), 15.2, 0.2),
      detail: `representative=${JSON.stringify(state.representative)}, hint=${JSON.stringify(state.hintFontSize)}`,
    });
    return assertions;
  }

  assertions.push({
    name: 'After 特大 selects only the xlarge radio, persists xlarge and keeps one storage key',
    pass:
      state.textScale.xlarge?.checked === true &&
      state.textScale.xlarge?.ariaChecked === 'true' &&
      state.textScale.normal?.checked === false &&
      state.textScale.large?.checked === false &&
      JSON.stringify(state.storage.keys) === JSON.stringify([TEXT_SCALE_KEY]) &&
      state.storage.textScale === 'xlarge',
    detail: `normal=${JSON.stringify(state.textScale.normal?.checked)}, large=${JSON.stringify(state.textScale.large?.checked)}, xlarge=${JSON.stringify(state.textScale.xlarge?.checked)}, keys=${JSON.stringify(state.storage.keys)}, stored=${JSON.stringify(state.storage.textScale)}`,
  });
  assertions.push({
    name: 'After 特大 mirrors data-text-scale=xlarge with a 24px root',
    pass:
      state.root.dataTextScale === 'xlarge' &&
      state.root.fontSize === '24px',
    detail: `dataTextScale=${JSON.stringify(state.root.dataTextScale)}, rootFontSize=${JSON.stringify(state.root.fontSize)}`,
  });
  assertions.push({
    name: 'After 特大 scales a representative settings text to 22.8px and keeps the hint above its default size',
    pass:
      near(pxValue(state.representative?.fontSize), 22.8, 0.2) &&
      pxValue(state.hintFontSize) > 16,
    detail: `representative=${JSON.stringify(state.representative)}, hint=${JSON.stringify(state.hintFontSize)}`,
  });
  assertions.push({
    name: 'After 特大 was reached with native radio ArrowRight presses on settings-text-normal',
    pass:
      Array.isArray(transitions) &&
      transitions.length === 4 &&
      transitions[0].step === 'default' &&
      transitions[0].state.storage === null &&
      transitions[0].state.dataTextScale === 'normal' &&
      transitions[0].state.rootFontSize === '16px' &&
      transitions[0].state.normal?.checked === true &&
      transitions[1].step === 'focused-normal' &&
      transitions[1].state.activeTestId === 'settings-text-normal' &&
      transitions[2].step === 'arrow-right-large' &&
      transitions[2].state.activeTestId === 'settings-text-large' &&
      transitions[2].state.large?.checked === true &&
      transitions[2].state.storage === 'large' &&
      transitions[2].state.dataTextScale === 'large' &&
      transitions[2].state.rootFontSize === '20px' &&
      transitions[3].step === 'arrow-right-xlarge' &&
      transitions[3].state.activeTestId === 'settings-text-xlarge' &&
      transitions[3].state.xlarge?.checked === true &&
      transitions[3].state.dataTextScale === 'xlarge' &&
      transitions[3].state.rootFontSize === '24px',
    detail: JSON.stringify(transitions),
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
  await installCaptureProbe(page);
  return { context, page, pageErrors, consoleErrors, networkRequests };
}

async function gotoSettings(page, origin) {
  await page.goto(`${origin}/${SETTINGS_ROUTE}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="settings-page"]');
  await page.waitForSelector('[data-testid="settings-home"]');
}

async function scrollTargetCardIntoView(page, phase) {
  await page.evaluate((isAfter) => {
    const selector = isAfter
      ? '#settings-text-scale-title'
      : '[data-testid="settings-reset"]';
    const anchor = document.querySelector(selector);
    const card =
      anchor instanceof Element
        ? anchor.closest('section.settings-card')
        : null;
    if (!(card instanceof Element)) {
      throw new Error(`missing target card for ${selector}`);
    }
    const top = card.getBoundingClientRect().top + window.scrollY - 16;
    window.scrollTo(0, Math.max(0, Math.round(top)));
  }, phase === 'after');
  await settleCapturePaint(page);
}

async function selectXlargeByKeyboard(page) {
  const read = () =>
    page.evaluate((storageKey) => {
      const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
      const readControl = (id) => {
        const input = byTestId(id);
        return input instanceof HTMLInputElement
          ? {
              checked: input.checked,
              ariaChecked: input.getAttribute('aria-checked'),
            }
          : null;
      };
      const root = document.documentElement;
      const active = document.activeElement;
      return {
        storage: localStorage.getItem(storageKey),
        dataTextScale: root.getAttribute('data-text-scale'),
        rootFontSize: getComputedStyle(root).fontSize,
        normal: readControl('settings-text-normal'),
        large: readControl('settings-text-large'),
        xlarge: readControl('settings-text-xlarge'),
        activeTestId:
          active instanceof HTMLElement
            ? active.getAttribute('data-testid')
            : null,
      };
    }, TEXT_SCALE_KEY);
  const initial = await read();
  await page.locator('[data-testid="settings-text-normal"]').focus();
  const focused = await read();
  await page.keyboard.press('ArrowRight');
  const large = await read();
  await page.keyboard.press('ArrowRight');
  const xlarge = await read();
  return [
    { step: 'default', state: initial },
    { step: 'focused-normal', state: focused },
    { step: 'arrow-right-large', state: large },
    { step: 'arrow-right-xlarge', state: xlarge },
  ];
}

async function captureShot(browser, origin, spec, viewport) {
  const { context, page, pageErrors, consoleErrors, networkRequests } =
    await openPage(browser, viewport);
  try {
    await gotoSettings(page, origin);
    let transitions = null;
    if (spec.phase === 'after' && spec.stateId === 'xlarge') {
      transitions = await selectXlargeByKeyboard(page);
    }
    await scrollTargetCardIntoView(page, spec.phase);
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
      transitions,
    );
    for (const assertion of assertions) {
      check(
        assertion.pass,
        `${spec.phase} ${spec.stateId} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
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
      transitions,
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

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', {
  serverName: 'preview',
});
await assertPortAvailable(AFTER_PORT, '127.0.0.1', {
  serverName: 'preview',
});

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
        for (const spec of SHOTS.filter((item) => item.phase === phase)) {
          console.log(
            `capturing ${phase} ${spec.stateId} ${viewport.width}x${viewport.height}`,
          );
          screenshots.push(await captureShot(browser, origin, spec, viewport));
        }
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  for (const viewport of VIEWPORTS) {
    const beforeShot = byFile.get(`before-settings-${viewport.id}.png`);
    const afterDefault = byFile.get(
      `after-settings-default-${viewport.id}.png`,
    );
    const afterXlarge = byFile.get(`after-settings-xlarge-${viewport.id}.png`);
    check(
      beforeShot !== undefined &&
        afterDefault !== undefined &&
        afterXlarge !== undefined,
      `missing Before / After text-scale screenshot set for ${viewport.id}.`,
    );
    comparisons.push({
      scenario: 'settings',
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      beforeFile: beforeShot.file,
      afterFile: afterDefault.file,
      beforeSha256: beforeShot.sha256,
      afterSha256: afterDefault.sha256,
      bytesIdentical: beforeShot.sha256 === afterDefault.sha256,
      visibleVisualDifference: beforeShot.sha256 !== afterDefault.sha256,
    });
    comparisons.push({
      scenario: 'after-text-scale',
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      beforeFile: afterDefault.file,
      afterFile: afterXlarge.file,
      beforeSha256: afterDefault.sha256,
      afterSha256: afterXlarge.sha256,
      bytesIdentical: afterDefault.sha256 === afterXlarge.sha256,
      visibleVisualDifference: afterDefault.sha256 !== afterXlarge.sha256,
    });
  }

  const reportAssertions = [
    {
      name: 'all six screenshots pass their DOM, layout, accessibility, keyboard and overlap assertions',
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across Before default and After default / 特大 at 2 viewports`,
    },
    {
      name: 'Before / After default and After default / 特大 pairs all show visible differences',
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
    {
      name: 'both After 特大 shots record the default -> large -> xlarge ArrowRight transitions',
      pass: VIEWPORTS.every((viewport) => {
        const shot = byFile.get(`after-settings-xlarge-${viewport.id}.png`);
        return (
          shot !== undefined &&
          Array.isArray(shot.transitions) &&
          shot.transitions.length === 4 &&
          shot.transitions[3].state?.xlarge?.checked === true &&
          shot.transitions[3].state?.storage === 'xlarge'
        );
      }),
      detail: VIEWPORTS.map((viewport) => viewport.id).join(', '),
    },
  ];
  for (const assertion of reportAssertions) {
    check(
      assertion.pass,
      `report assertion failed: ${assertion.name} (${assertion.detail})`,
    );
  }

  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2397',
    subtask: 't0',
    title:
      'Settings body text-scale card Before / After evidence for #2397/t0',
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
      'Both fixed product trees build and serve the real settings route at #/settings. Before shows the existing 音效 / 音量 / 动画 / 本机数据 cards without 正文大小; After adds the 正文大小 card, shows its 标准 default state and its 特大 state selected through native radios with real ArrowRight key presses. No DOM or CSS is mocked.',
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
    comparisons,
    assertions: reportAssertions,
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
