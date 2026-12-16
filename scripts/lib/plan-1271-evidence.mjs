/**
 * Shared evidence contract for Issue #1271 t2: Before / After difficulty
 * visual evidence for Snake, Tetris, 2048 and Breakout.
 *
 * The closure captures one READY screenshot per game and viewport in both
 * phases:
 *
 * - games: snake, tetris, 2048, breakout;
 * - viewports: desktop 1440x1000 and phone 320x640 (both recorded through the
 *   fixed container's desktop target at DPR 1, so the PNG pixel size equals the
 *   CSS viewport, matching the per-game difficulty evidence);
 * - phases: before (the pinned baseline `3b556a49`) and after (the journey's
 *   final product tree `08b1fe70`).
 *
 * That is 4 * 2 * 2 = 16 captures. This module owns the fixed matrix, the
 * report shape, the product-tree provenance pins, the difficulty selector
 * contract and the sha256 list. Everything here is pure: it parses and
 * validates values supplied by tests or a capture script, and never reads the
 * filesystem, starts a browser or launches the capture container.
 *
 * Reused contracts:
 * - `capture-env.mjs` / `capture-targets.mjs` for the fixed container image,
 *   platform, target and DPR;
 * - `product-tree-provenance.mjs` for commit / digest formats;
 * - `screenshot-sha256.mjs` for the capture sha256 format.
 */

import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  dprForCaptureTarget,
} from './capture-env.mjs';
import { CAPTURE_TARGET_IDS } from './capture-targets.mjs';
import {
  PRODUCT_TREE_COMMIT_PATTERN,
  PRODUCT_TREE_SHA256_PATTERN,
} from './product-tree-provenance.mjs';
import { SHA256_PATTERN } from './screenshot-sha256.mjs';

/** Raised when a #1271 evidence value violates the shared contract. */
export class Plan1271EvidenceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'Plan1271EvidenceError';
  }
}

/** Issue whose difficulty evidence this contract describes. */
export const PLAN_1271_ISSUE = 1271;
/** Subtask that owns the evidence directory. */
export const PLAN_1271_SUBTASK = 't2';
/** Repository-relative directory that holds the difficulty evidence. */
export const PLAN_1271_EVIDENCE_DIR = 'evidence/plan-1271';
/** Repository-relative capture script that produces the evidence. */
export const PLAN_1271_CAPTURE_SCRIPT = 'evidence/plan-1271/capture.mjs';
/** Repository-relative committed capture report for the evidence. */
export const PLAN_1271_CAPTURE_REPORT =
  'evidence/plan-1271/capture-report.json';

/** Pinned Before baseline commit (`main` before the difficulty journey). */
export const BEFORE_BASELINE_COMMIT =
  '3b556a49ab49dde302585df575a463c64077b802';
/** Short form of the pinned Before baseline commit used in prose. */
export const BEFORE_BASELINE_SHORT = '3b556a49';

/** Final product-tree commit of the difficulty journey. */
export const AFTER_PRODUCT_COMMIT =
  '08b1fe70a8399ce59eafe019579361977ea0195a';
/** Short form of the final product-tree commit used in prose. */
export const AFTER_PRODUCT_SHORT = '08b1fe70';

/** Product-tree digest of the Before baseline (151 files). */
export const BEFORE_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
/** Product-tree digest of the After product tree (156 files). */
export const AFTER_TREE_SHA256 =
  '31ec9a6831cae0088e6f71b84ee1242b0acfc0ce6ec83f1736b748621d46ab95';
/** Number of product-tree files in the Before baseline. */
export const BEFORE_FILE_COUNT = 151;
/** Number of product-tree files in the After product tree. */
export const AFTER_FILE_COUNT = 156;

/** The four games the difficulty evidence covers, in contract order. */
export const GAMES = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
]);

/** Base route captured for each game; every route ends in the READY state. */
export const SCENARIO_ROUTES = Object.freeze({
  snake: '#/games/snake',
  tetris: '#/games/tetris',
  '2048': '#/games/2048',
  breakout: '#/games/breakout',
});

/** Deterministic debug hash captured for each game in both phases. */
export const SCENARIO_HASHES = Object.freeze({
  snake: '#/games/snake?debug=1&food=11,10',
  tetris:
    '#/games/tetris?debug=1&seed=135&piece=T&board=' +
    '..........%2F..........%2F..........%2F..........%2F..........%2F' +
    '..........%2F..........%2F..........%2F..........%2F..........%2F' +
    '..........%2F..........%2F..........%2F..........%2F..........%2F' +
    '..........%2F..........%2F.LL....JJ.%2F.LLSSZZJJ.%2FIIIISSZZOO',
  '2048': '#/games/2048?debug=1&seed=135',
  breakout: '#/games/breakout?debug=1&seed=135',
});

/** READY overlay title expected for each game. */
export const READY_TITLES = Object.freeze({
  snake: '吃掉果实，别撞墙',
  tetris: '堆出你的最高分',
  '2048': '合并出 2048',
  breakout: '击碎整面砖墙',
});

/** Eyebrow text expected for each game in both phases. */
export const EYEBROWS = Object.freeze({
  snake: '2D · 街机 · Canvas 2D',
  tetris: '2D · 街机 · Canvas 2D',
  '2048': '2D · 益智 · Canvas 2D',
  breakout: '2D · 街机 · Canvas 2D',
});

/** Opening status text expected for each game (Snake has no status row). */
export const STATUS_TEXTS = Object.freeze({
  snake: null,
  tetris: '待开始',
  '2048': '准备开始',
  breakout: '待开始',
});

/** Opening lives shown by Breakout; the other games have no lives row. */
export const LIVES_TEXTS = Object.freeze({
  snake: null,
  tetris: null,
  '2048': null,
  breakout: '3',
});

/** Before and After phases, in contract order. */
export const PHASES = Object.freeze(['before', 'after']);

const DESKTOP_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DESKTOP_DPR = dprForCaptureTarget(DESKTOP_TARGET);

/** Minimum touch target height required for the After difficulty buttons. */
export const MIN_TOUCH_TARGET = 44;

/**
 * The three-tier difficulty selector expected in every After capture.
 *
 * Before captures must render no selector at all; After captures must render
 * exactly these three buttons in this order with the normal tier pressed.
 */
export const DIFFICULTY_SELECTOR_CONTRACT = Object.freeze([
  Object.freeze({
    difficulty: 'easy',
    text: '简单',
    pressed: 'false',
  }),
  Object.freeze({
    difficulty: 'normal',
    text: '普通',
    pressed: 'true',
  }),
  Object.freeze({
    difficulty: 'hard',
    text: '困难',
    pressed: 'false',
  }),
]);

/**
 * The two viewport rows the evidence matrix pins.
 *
 * Both rows use the desktop target at DPR 1 so the PNG dimensions are exactly
 * the CSS viewport (1440x1000 and 320x640). The `label` distinguishes the
 * desktop-size row from the phone-size row while `name` is the report label.
 */
export const VIEWPORTS = Object.freeze([
  Object.freeze({
    label: 'desktop',
    name: '1440x1000',
    width: 1440,
    height: 1000,
    target: DESKTOP_TARGET,
    deviceScaleFactor: DESKTOP_DPR,
  }),
  Object.freeze({
    label: 'mobile',
    name: '320x640',
    width: 320,
    height: 640,
    target: DESKTOP_TARGET,
    deviceScaleFactor: DESKTOP_DPR,
  }),
]);

/** The `{ name, width, height }` rows copied into `capture-report.scenario`. */
export const SCENARIO_VIEWPORTS = Object.freeze(
  VIEWPORTS.map(({ name, width, height }) =>
    Object.freeze({ name, width, height }),
  ),
);

/**
 * Fixed capture scenario values shared by every game in both phases.
 *
 * The scenes are captured in the dark theme with reduced motion, Chinese
 * locale, UTC timezone and the READY state, matching the per-game difficulty
 * evidence contract. A report may record additional scenario fields; these
 * fields are required to match exactly.
 */
export const SCENARIO_CONTRACT = Object.freeze({
  state: 'READY',
  theme: 'dark',
  reducedMotion: 'reduce',
  locale: 'zh-CN',
  timezone: 'UTC',
  deviceScaleFactor: DESKTOP_DPR,
  minTouchTarget: MIN_TOUCH_TARGET,
  engine: 'chromium',
  screenshot: 'viewport, stable frames',
  mobileScroll:
    '320x640 captures scroll the game side panel so the selector is visible; Tetris desktop scrolls just enough to show its panel difficulty card',
});

/**
 * Fixed capture environment recorded by the report.
 *
 * Reuses `capture-env.mjs` for the pinned Playwright image, linux/amd64
 * platform and desktop DPR, rather than restating those values here.
 */
export const FIXED_ENVIRONMENT = Object.freeze({
  source: 'container',
  target: DESKTOP_TARGET,
  dpr: String(DESKTOP_DPR),
  platform: CAPTURE_PLATFORM,
  imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
  imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
});

const EXPECTED_BEFORE_PIN = Object.freeze({
  commit: BEFORE_BASELINE_COMMIT,
  sha256: BEFORE_TREE_SHA256,
  fileCount: BEFORE_FILE_COUNT,
});
const EXPECTED_AFTER_PIN = Object.freeze({
  commit: AFTER_PRODUCT_COMMIT,
  sha256: AFTER_TREE_SHA256,
  fileCount: AFTER_FILE_COUNT,
});

function matrixKey(phase, game, viewport) {
  return `${phase}:${game}:${viewport}`;
}

function buildEvidenceMatrix() {
  const matrix = [];
  for (const phase of PHASES) {
    for (const game of GAMES) {
      for (const viewport of VIEWPORTS) {
        matrix.push(
          Object.freeze({
            key: matrixKey(phase, game, viewport.name),
            phase,
            game,
            viewport: viewport.name,
            route: SCENARIO_ROUTES[game],
            hash: SCENARIO_HASHES[game],
            target: viewport.target,
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: viewport.deviceScaleFactor,
            file: `${PLAN_1271_EVIDENCE_DIR}/${phase}-${game}-difficulty-${viewport.name}.png`,
          }),
        );
      }
    }
  }
  return Object.freeze(matrix);
}

/** The full 4 games x 2 viewports x 2 phases = 16 capture matrix. */
export const EVIDENCE_MATRIX = buildEvidenceMatrix();

const MATRIX_BY_KEY = new Map(
  EVIDENCE_MATRIX.map((entry) => [entry.key, entry]),
);

function describeValue(value) {
  const json = JSON.stringify(value);
  return json === undefined ? String(value) : json;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requirePlainObject(value, label) {
  if (!isPlainObject(value)) {
    throw new Plan1271EvidenceError(
      `${label} must be an object, got ${describeValue(value)}.`,
    );
  }
  return value;
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Plan1271EvidenceError(
      `${label} must be a non-empty string, got ${describeValue(value)}.`,
    );
  }
  return value;
}

/**
 * Return the one matrix entry for a phase / game / viewport triple.
 *
 * @param {'before' | 'after'} phase
 * @param {'snake' | 'tetris' | '2048' | 'breakout'} game
 * @param {'1440x1000' | '320x640'} viewport
 */
export function evidenceMatrixEntry(phase, game, viewport) {
  if (!PHASES.includes(phase)) {
    throw new Plan1271EvidenceError(
      `Unknown phase ${describeValue(phase)}: expected one of ` +
        `${PHASES.map(describeValue).join(', ')}.`,
    );
  }
  if (!GAMES.includes(game)) {
    throw new Plan1271EvidenceError(
      `Unknown game ${describeValue(game)}: expected one of ` +
        `${GAMES.map(describeValue).join(', ')}.`,
    );
  }
  if (!VIEWPORTS.some((entry) => entry.name === viewport)) {
    throw new Plan1271EvidenceError(
      `Unknown viewport ${describeValue(viewport)}: expected one of ` +
        `${VIEWPORTS.map((entry) => describeValue(entry.name)).join(', ')}.`,
    );
  }
  const entry = MATRIX_BY_KEY.get(matrixKey(phase, game, viewport));
  if (entry === undefined) {
    throw new Plan1271EvidenceError(
      `No evidence matrix entry for ${phase}/${game}/${viewport}.`,
    );
  }
  return entry;
}

/**
 * Validate one `{ commit, sha256, fileCount }` product-tree pin.
 *
 * @param {unknown} value
 * @param {{
 *   label?: string,
 *   expectedCommit?: string | null,
 *   expectedSha256?: string | null,
 *   expectedFileCount?: number | null,
 * }} [options]
 * @returns {{ commit: string, sha256: string, fileCount: number }}
 */
export function parseProductTreePin(value, options = {}) {
  const label = options.label ?? 'product tree pin';
  const pin = requirePlainObject(value, label);

  const commit = pin.commit;
  if (typeof commit !== 'string' || !PRODUCT_TREE_COMMIT_PATTERN.test(commit)) {
    throw new Plan1271EvidenceError(
      `${label}.commit is ${describeValue(commit)}, expected a full ` +
        '40-character lower-case git sha.',
    );
  }
  if (
    options.expectedCommit !== undefined &&
    options.expectedCommit !== null &&
    commit !== options.expectedCommit
  ) {
    throw new Plan1271EvidenceError(
      `${label}.commit is ${describeValue(commit)}, expected ` +
        `${describeValue(options.expectedCommit)}.`,
    );
  }

  const sha256 = pin.sha256;
  if (typeof sha256 !== 'string' || !PRODUCT_TREE_SHA256_PATTERN.test(sha256)) {
    throw new Plan1271EvidenceError(
      `${label}.sha256 is ${describeValue(sha256)}, expected 64 lower-case ` +
        'hex characters.',
    );
  }
  if (
    options.expectedSha256 !== undefined &&
    options.expectedSha256 !== null &&
    sha256 !== options.expectedSha256
  ) {
    throw new Plan1271EvidenceError(
      `${label}.sha256 is ${describeValue(sha256)}, expected ` +
        `${describeValue(options.expectedSha256)}.`,
    );
  }

  const fileCount = pin.fileCount;
  if (!Number.isInteger(fileCount) || fileCount <= 0) {
    throw new Plan1271EvidenceError(
      `${label}.fileCount is ${describeValue(fileCount)}, expected a positive ` +
        'integer.',
    );
  }
  if (
    options.expectedFileCount !== undefined &&
    options.expectedFileCount !== null &&
    fileCount !== options.expectedFileCount
  ) {
    throw new Plan1271EvidenceError(
      `${label}.fileCount is ${describeValue(fileCount)}, expected ` +
        `${describeValue(options.expectedFileCount)}.`,
    );
  }

  return Object.freeze({ commit, sha256, fileCount });
}

function parseScenario(value, source) {
  const label = `${source}.scenario`;
  const scenario = requirePlainObject(value, label);
  for (const [field, expected] of Object.entries(SCENARIO_CONTRACT)) {
    if (scenario[field] !== expected) {
      throw new Plan1271EvidenceError(
        `${label}.${field} is ${describeValue(scenario[field])}, expected ` +
          `${describeValue(expected)}.`,
      );
    }
  }

  if (
    !Array.isArray(scenario.viewports) ||
    scenario.viewports.length !== SCENARIO_VIEWPORTS.length
  ) {
    throw new Plan1271EvidenceError(
      `${label}.viewports must list exactly the ` +
        `${SCENARIO_VIEWPORTS.map((entry) => entry.name).join(' and ')} ` +
        `viewports, got ${describeValue(scenario.viewports)}.`,
    );
  }
  const viewports = SCENARIO_VIEWPORTS.map((expected, index) => {
    const entryLabel = `${label}.viewports[${index}]`;
    const viewport = requirePlainObject(scenario.viewports[index], entryLabel);
    for (const field of ['name', 'width', 'height']) {
      if (viewport[field] !== expected[field]) {
        throw new Plan1271EvidenceError(
          `${entryLabel}.${field} is ${describeValue(viewport[field])}, ` +
            `expected ${describeValue(expected[field])}.`,
        );
      }
    }
    return { ...viewport, ...expected };
  });

  for (const [field, expected] of [
    ['routes', SCENARIO_ROUTES],
    ['hashes', SCENARIO_HASHES],
  ]) {
    const actual = requirePlainObject(scenario[field], `${label}.${field}`);
    for (const game of GAMES) {
      if (actual[game] !== expected[game]) {
        throw new Plan1271EvidenceError(
          `${label}.${field}.${game} is ${describeValue(actual[game])}, ` +
            `expected ${describeValue(expected[game])}.`,
        );
      }
    }
    for (const key of Object.keys(actual)) {
      if (!GAMES.includes(key)) {
        throw new Plan1271EvidenceError(
          `${label}.${field} has unexpected game ${describeValue(key)}.`,
        );
      }
    }
  }

  return {
    ...scenario,
    ...SCENARIO_CONTRACT,
    viewports,
    routes: SCENARIO_ROUTES,
    hashes: SCENARIO_HASHES,
  };
}

function parseEnvironment(value, source) {
  const label = `${source}.environment`;
  const environment = requirePlainObject(value, label);
  for (const field of [
    'source',
    'target',
    'platform',
    'imageTag',
    'imageDigest',
  ]) {
    if (environment[field] !== FIXED_ENVIRONMENT[field]) {
      throw new Plan1271EvidenceError(
        `${label}.${field} is ${describeValue(environment[field])}, expected ` +
          `${describeValue(FIXED_ENVIRONMENT[field])}.`,
      );
    }
  }
  const dpr = environment.dpr;
  if (dpr !== FIXED_ENVIRONMENT.dpr && dpr !== DESKTOP_DPR) {
    throw new Plan1271EvidenceError(
      `${label}.dpr is ${describeValue(dpr)}, expected ` +
        `${describeValue(FIXED_ENVIRONMENT.dpr)} (desktop DPR ${DESKTOP_DPR}).`,
    );
  }
  return { ...environment, ...FIXED_ENVIRONMENT };
}

function parseSelectorRect(value, label) {
  const rect = requirePlainObject(value, label);
  for (const field of ['x', 'y', 'width', 'height', 'top', 'bottom']) {
    if (typeof rect[field] !== 'number' || !Number.isFinite(rect[field])) {
      throw new Plan1271EvidenceError(
        `${label}.${field} is ${describeValue(rect[field])}, expected a finite ` +
          'number.',
      );
    }
  }
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Plan1271EvidenceError(
      `${label} must have positive width and height, got ${describeValue(rect)}.`,
    );
  }
  return { ...rect };
}

function parseLabels(value, label) {
  if (!Array.isArray(value)) {
    throw new Plan1271EvidenceError(
      `${label} must be an array, got ${describeValue(value)}.`,
    );
  }
  const labels = value.map((item, index) => {
    const entryLabel = `${label}[${index}]`;
    const labelValue = requirePlainObject(item, entryLabel);
    const expected = DIFFICULTY_SELECTOR_CONTRACT[index];
    if (expected === undefined) {
      throw new Plan1271EvidenceError(
        `${entryLabel} is an unexpected extra difficulty button.`,
      );
    }
    for (const field of ['difficulty', 'text', 'pressed']) {
      if (labelValue[field] !== expected[field]) {
        throw new Plan1271EvidenceError(
          `${entryLabel}.${field} is ${describeValue(labelValue[field])}, ` +
            `expected ${describeValue(expected[field])}.`,
        );
      }
    }
    if (
      typeof labelValue.height !== 'number' ||
      !Number.isFinite(labelValue.height) ||
      labelValue.height < MIN_TOUCH_TARGET
    ) {
      throw new Plan1271EvidenceError(
        `${entryLabel}.height is ${describeValue(labelValue.height)}, expected ` +
          `>= ${MIN_TOUCH_TARGET}.`,
      );
    }
    if (labelValue.disabled !== false) {
      throw new Plan1271EvidenceError(
        `${entryLabel}.disabled is ${describeValue(labelValue.disabled)}, ` +
          'expected false.',
      );
    }
    return {
      difficulty: expected.difficulty,
      text: expected.text,
      pressed: expected.pressed,
      height: labelValue.height,
      disabled: false,
    };
  });
  if (labels.length !== DIFFICULTY_SELECTOR_CONTRACT.length) {
    throw new Plan1271EvidenceError(
      `${label} must list exactly ${DIFFICULTY_SELECTOR_CONTRACT.length} ` +
        `difficulty buttons, got ${labels.length}.`,
    );
  }
  return labels;
}

function parseCapture(value, label, { phase, game, viewport }) {
  const capture = requirePlainObject(value, label);
  if (capture.state !== SCENARIO_CONTRACT.state) {
    throw new Plan1271EvidenceError(
      `${label}.state is ${describeValue(capture.state)}, expected ` +
        `${describeValue(SCENARIO_CONTRACT.state)}.`,
    );
  }
  if (capture.route !== SCENARIO_ROUTES[game]) {
    throw new Plan1271EvidenceError(
      `${label}.route is ${describeValue(capture.route)}, expected ` +
        `${describeValue(SCENARIO_ROUTES[game])}.`,
    );
  }
  if (capture.hash !== SCENARIO_HASHES[game]) {
    throw new Plan1271EvidenceError(
      `${label}.hash is ${describeValue(capture.hash)}, expected ` +
        `${describeValue(SCENARIO_HASHES[game])}.`,
    );
  }
  if (capture.title !== READY_TITLES[game]) {
    throw new Plan1271EvidenceError(
      `${label}.title is ${describeValue(capture.title)}, expected ` +
        `${describeValue(READY_TITLES[game])}.`,
    );
  }
  if (capture.overlayTitle !== READY_TITLES[game]) {
    throw new Plan1271EvidenceError(
      `${label}.overlayTitle is ${describeValue(capture.overlayTitle)}, ` +
        `expected ${describeValue(READY_TITLES[game])}.`,
    );
  }
  if (capture.overlayKicker !== SCENARIO_CONTRACT.state) {
    throw new Plan1271EvidenceError(
      `${label}.overlayKicker is ${describeValue(capture.overlayKicker)}, ` +
        `expected ${describeValue(SCENARIO_CONTRACT.state)}.`,
    );
  }
  if (capture.eyebrow !== EYEBROWS[game]) {
    throw new Plan1271EvidenceError(
      `${label}.eyebrow is ${describeValue(capture.eyebrow)}, expected ` +
        `${describeValue(EYEBROWS[game])}.`,
    );
  }
  if (capture.statusText !== STATUS_TEXTS[game]) {
    throw new Plan1271EvidenceError(
      `${label}.statusText is ${describeValue(capture.statusText)}, expected ` +
        `${describeValue(STATUS_TEXTS[game])}.`,
    );
  }
  if (capture.lives !== LIVES_TEXTS[game]) {
    throw new Plan1271EvidenceError(
      `${label}.lives is ${describeValue(capture.lives)}, expected ` +
        `${describeValue(LIVES_TEXTS[game])}.`,
    );
  }
  if (
    typeof capture.overflow !== 'number' ||
    !Number.isFinite(capture.overflow) ||
    capture.overflow > 1
  ) {
    throw new Plan1271EvidenceError(
      `${label}.overflow is ${describeValue(capture.overflow)}, expected <= 1.`,
    );
  }
  if (
    !Number.isInteger(capture.scrollY) ||
    capture.scrollY < 0 ||
    (viewport.width === 1440 && game !== 'tetris' && capture.scrollY !== 0)
  ) {
    throw new Plan1271EvidenceError(
      `${label}.scrollY is ${describeValue(capture.scrollY)}, expected ` +
        (viewport.width === 1440 && game !== 'tetris'
          ? '0 on desktop'
          : 'a non-negative integer') +
        '.',
    );
  }

  if (phase === 'before') {
    if (capture.selectorCount !== 0) {
      throw new Plan1271EvidenceError(
        `${label}.selectorCount is ${describeValue(capture.selectorCount)}, ` +
          'expected 0 in the Before baseline.',
      );
    }
    if (capture.selectorRect !== null) {
      throw new Plan1271EvidenceError(
        `${label}.selectorRect must be null in the Before baseline.`,
      );
    }
    if (capture.selectorRole !== null) {
      throw new Plan1271EvidenceError(
        `${label}.selectorRole is ${describeValue(capture.selectorRole)}, ` +
          'expected null in the Before baseline.',
      );
    }
    if (capture.selectorVisible !== false) {
      throw new Plan1271EvidenceError(
        `${label}.selectorVisible is ${describeValue(capture.selectorVisible)}, ` +
          'expected false in the Before baseline.',
      );
    }
    if (!Array.isArray(capture.labels) || capture.labels.length !== 0) {
      throw new Plan1271EvidenceError(
        `${label}.labels must be empty in the Before baseline.`,
      );
    }
    if (capture.pressedCount !== 0 || capture.pressedDifficulty !== null) {
      throw new Plan1271EvidenceError(
        `${label} must not have a pressed difficulty in the Before baseline.`,
      );
    }
  } else {
    if (capture.selectorCount !== 1) {
      throw new Plan1271EvidenceError(
        `${label}.selectorCount is ${describeValue(capture.selectorCount)}, ` +
          'expected 1 in the After build.',
      );
    }
    if (capture.selectorRole !== 'group') {
      throw new Plan1271EvidenceError(
        `${label}.selectorRole is ${describeValue(capture.selectorRole)}, ` +
          'expected "group" in the After build.',
      );
    }
    const selectorRect = parseSelectorRect(
      capture.selectorRect,
      `${label}.selectorRect`,
    );
    if (
      selectorRect.top < 0 ||
      selectorRect.bottom > viewport.height + 0.5 ||
      selectorRect.x < 0 ||
      selectorRect.x + selectorRect.width > viewport.width + 0.5
    ) {
      throw new Plan1271EvidenceError(
        `${label}.selectorRect is outside the viewport: ` +
          `${describeValue(selectorRect)}.`,
      );
    }
    if (capture.selectorVisible !== true) {
      throw new Plan1271EvidenceError(
        `${label}.selectorVisible is ${describeValue(capture.selectorVisible)}, ` +
          'expected true in the After build.',
      );
    }
    capture.labels = parseLabels(capture.labels, `${label}.labels`);
    if (capture.pressedCount !== 1 || capture.pressedDifficulty !== 'normal') {
      throw new Plan1271EvidenceError(
        `${label} must press exactly the normal difficulty in the After build, ` +
          `got count ${describeValue(capture.pressedCount)} / ` +
          `${describeValue(capture.pressedDifficulty)}.`,
      );
    }
  }

  return capture;
}

function parseReportInput(input, source) {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Plan1271EvidenceError(
        `${source}: not valid JSON (${detail}).`,
      );
    }
  }
  return requirePlainObject(value, source);
}

/**
 * Parse and validate one #1271 capture report.
 *
 * Accepts a JSON string or an already-parsed object. The report must pin
 * `beforeCommit` to the fixed `3b556a49` baseline, pin `afterCommit` to the
 * final `08b1fe70` product tree, record the fixed scenario and container
 * environment, and contain exactly the 16 matrix captures once each with the
 * expected file path, target, viewport dimensions, READY state, difficulty
 * selector contract and 64-character sha256.
 *
 * @param {unknown} input
 * @param {{ source?: string, expectedAfterCommit?: string | null }} [options]
 */
export function parseCaptureReport(input, options = {}) {
  const source =
    typeof options.source === 'string' && options.source.trim() !== ''
      ? options.source
      : 'capture-report';
  const raw = parseReportInput(input, source);

  if (raw.issue !== PLAN_1271_ISSUE) {
    throw new Plan1271EvidenceError(
      `${source}.issue is ${describeValue(raw.issue)}, expected ` +
        `${PLAN_1271_ISSUE}.`,
    );
  }
  if (raw.script !== PLAN_1271_CAPTURE_SCRIPT) {
    throw new Plan1271EvidenceError(
      `${source}.script is ${describeValue(raw.script)}, expected ` +
        `${describeValue(PLAN_1271_CAPTURE_SCRIPT)}.`,
    );
  }
  const title = requireNonEmptyString(raw.title, `${source}.title`);
  if (raw.subtask !== PLAN_1271_SUBTASK) {
    throw new Plan1271EvidenceError(
      `${source}.subtask is ${describeValue(raw.subtask)}, expected ` +
        `${describeValue(PLAN_1271_SUBTASK)}.`,
    );
  }

  const beforeCommit = parseProductTreePin(raw.beforeCommit, {
    label: `${source}.beforeCommit`,
    expectedCommit: EXPECTED_BEFORE_PIN.commit,
    expectedSha256: EXPECTED_BEFORE_PIN.sha256,
    expectedFileCount: EXPECTED_BEFORE_PIN.fileCount,
  });
  const expectedAfterCommit =
    options.expectedAfterCommit ?? EXPECTED_AFTER_PIN.commit;
  if (expectedAfterCommit !== EXPECTED_AFTER_PIN.commit) {
    throw new Plan1271EvidenceError(
      `${source}: expectedAfterCommit ${describeValue(expectedAfterCommit)} ` +
        `does not match the pinned After product tree ` +
        `${EXPECTED_AFTER_PIN.commit}.`,
    );
  }
  const afterCommit = parseProductTreePin(raw.afterCommit, {
    label: `${source}.afterCommit`,
    expectedCommit: EXPECTED_AFTER_PIN.commit,
    expectedSha256: EXPECTED_AFTER_PIN.sha256,
    expectedFileCount: EXPECTED_AFTER_PIN.fileCount,
  });
  if (afterCommit.commit === BEFORE_BASELINE_COMMIT) {
    throw new Plan1271EvidenceError(
      `${source}.afterCommit.commit is the Before baseline ` +
        `${BEFORE_BASELINE_COMMIT}; it must name the journey's final product tree.`,
    );
  }
  if (afterCommit.sha256 === beforeCommit.sha256) {
    throw new Plan1271EvidenceError(
      `${source}.afterCommit.sha256 equals beforeCommit.sha256 ` +
        `(${beforeCommit.sha256}); the After product tree must differ from ` +
        `the ${BEFORE_BASELINE_SHORT} baseline.`,
    );
  }

  const scenario = parseScenario(raw.scenario, source);
  const environment = parseEnvironment(raw.environment, source);

  if (!Array.isArray(raw.captures)) {
    throw new Plan1271EvidenceError(
      `${source}.captures must be an array of the 16 matrix entries.`,
    );
  }
  const capturesByKey = new Map();
  raw.captures.forEach((value, index) => {
    const label = `${source}.captures[${index}]`;
    const capture = requirePlainObject(value, label);
    const phase = capture.phase;
    const game = capture.game;
    const viewportName = capture.viewport;
    if (typeof phase !== 'string' || !PHASES.includes(phase)) {
      throw new Plan1271EvidenceError(
        `${label}.phase is ${describeValue(phase)}, expected "before" or "after".`,
      );
    }
    if (typeof game !== 'string' || !GAMES.includes(game)) {
      throw new Plan1271EvidenceError(
        `${label}.game is ${describeValue(game)}, expected one of ` +
          `${GAMES.map(describeValue).join(', ')}.`,
      );
    }
    if (
      typeof viewportName !== 'string' ||
      !VIEWPORTS.some((entry) => entry.name === viewportName)
    ) {
      throw new Plan1271EvidenceError(
        `${label}.viewport is ${describeValue(viewportName)}, expected one of ` +
          `${VIEWPORTS.map((entry) => describeValue(entry.name)).join(', ')}.`,
      );
    }
    const entry = MATRIX_BY_KEY.get(
      matrixKey(phase, game, viewportName),
    );
    if (entry === undefined) {
      throw new Plan1271EvidenceError(
        `${label} does not match an entry in the #1271 evidence matrix.`,
      );
    }
    if (capture.target !== entry.target) {
      throw new Plan1271EvidenceError(
        `${label}.target is ${describeValue(capture.target)}, expected ` +
          `${describeValue(entry.target)} for the fixed container run.`,
      );
    }
    if (capture.file !== entry.file) {
      throw new Plan1271EvidenceError(
        `${label}.file is ${describeValue(capture.file)}, expected ` +
          `${describeValue(entry.file)}.`,
      );
    }
    if (capture.width !== entry.width) {
      throw new Plan1271EvidenceError(
        `${label}.width is ${describeValue(capture.width)}, expected ` +
          `${entry.width} for viewport ${entry.viewport}.`,
      );
    }
    if (capture.height !== entry.height) {
      throw new Plan1271EvidenceError(
        `${label}.height is ${describeValue(capture.height)}, expected ` +
          `${entry.height} for viewport ${entry.viewport}.`,
      );
    }
    if (
      typeof capture.sha256 !== 'string' ||
      !SHA256_PATTERN.test(capture.sha256)
    ) {
      throw new Plan1271EvidenceError(
        `${label}.sha256 is ${describeValue(capture.sha256)}, expected 64 ` +
          'lower-case hex characters.',
      );
    }
    const key = entry.key;
    if (capturesByKey.has(key)) {
      throw new Plan1271EvidenceError(
        `${label} duplicates the ${key} capture (${entry.file}).`,
      );
    }
    const viewport = VIEWPORTS.find((item) => item.name === viewportName);
    const normalized = parseCapture(
      { ...capture, phase, game, viewport: viewportName },
      label,
      { phase, game, viewport },
    );
    capturesByKey.set(key, {
      ...normalized,
      phase,
      game,
      viewport: viewportName,
      target: entry.target,
      file: entry.file,
      width: entry.width,
      height: entry.height,
      sha256: capture.sha256,
    });
  });
  const missing = EVIDENCE_MATRIX.filter(
    (entry) => !capturesByKey.has(entry.key),
  );
  if (missing.length > 0) {
    throw new Plan1271EvidenceError(
      `${source}.captures is missing ${missing.length} required capture(s): ` +
        missing.map((entry) => `${entry.key} (${entry.file})`).join(', ') +
        '.',
    );
  }
  const captures = EVIDENCE_MATRIX.map((entry) =>
    capturesByKey.get(entry.key),
  );

  return {
    ...raw,
    issue: PLAN_1271_ISSUE,
    script: PLAN_1271_CAPTURE_SCRIPT,
    subtask: PLAN_1271_SUBTASK,
    title,
    beforeCommit,
    afterCommit,
    scenario,
    environment,
    captures,
  };
}

/**
 * Extract the ordered sha256 manifest from a #1271 capture report.
 *
 * @param {unknown} input
 * @param {{ source?: string, expectedAfterCommit?: string | null }} [options]
 */
export function captureSha256Manifest(input, options = {}) {
  const report = parseCaptureReport(input, options);
  return report.captures.map((capture) => ({
    phase: capture.phase,
    game: capture.game,
    viewport: capture.viewport,
    file: capture.file,
    sha256: capture.sha256,
  }));
}

/**
 * Compare a report's sha256 manifest with caller-supplied actual hashes.
 *
 * `actualSha256ByFile` maps the repository-relative evidence path to the hash
 * the caller computed (for example from the committed PNG bytes). Every
 * manifest file must be present with the exact sha256 and no extra file may be
 * listed. Pure: the caller owns all file I/O.
 *
 * @param {unknown} input
 * @param {Readonly<Record<string, unknown>>} actualSha256ByFile
 * @param {{ source?: string, expectedAfterCommit?: string | null, label?: string }} [options]
 */
export function assertEvidenceSha256Manifest(
  input,
  actualSha256ByFile,
  options = {},
) {
  const label =
    typeof options.label === 'string' && options.label.trim() !== ''
      ? options.label
      : 'sha256 manifest';
  const manifest = captureSha256Manifest(input, options);
  const actual = requirePlainObject(actualSha256ByFile, label);
  const expectedFiles = new Set(manifest.map((entry) => entry.file));
  const problems = [];

  for (const entry of manifest) {
    if (!Object.hasOwn(actual, entry.file)) {
      problems.push(`missing ${entry.file}`);
      continue;
    }
    const value = actual[entry.file];
    if (typeof value !== 'string' || value !== entry.sha256) {
      problems.push(
        `${entry.file}: expected sha256 ${entry.sha256}, got ` +
          `${describeValue(value)}`,
      );
    }
  }
  for (const file of Object.keys(actual).sort()) {
    if (!expectedFiles.has(file)) {
      problems.push(`unexpected file ${file}`);
    }
  }
  if (problems.length > 0) {
    throw new Plan1271EvidenceError(
      `${label} does not match the capture report: ${problems.join('; ')}.`,
    );
  }
  return manifest;
}
