/**
 * Shared evidence contract for the Issue #1208 closure (Before / After visual
 * evidence for 2048, Snake, Breakout, Tetris and the blank example).
 *
 * The closure captures one READY screenshot per scenario and viewport in both
 * phases:
 *
 * - scenarios: 2048, snake, breakout, tetris, blank;
 * - viewports: desktop 1440x1000 and mobile 320x640 (both recorded through the
 *   fixed container's desktop target at DPR 1, so the PNG pixel size equals the
 *   CSS viewport, matching the per-game #1204 / #1205 evidence);
 * - phases: before (the pinned baseline `5161223d`) and after (the closing
 *   branch's final product tree).
 *
 * That is 5 * 2 * 2 = 20 captures. This module owns the fixed matrix, the
 * report shape, the product-tree provenance pins, the capture commits and the
 * sha256 list. Everything here is pure: it parses and validates values supplied
 * by tests or a capture script, and never reads the filesystem, starts a
 * browser or launches the capture container.
 *
 * Reused contracts:
 * - `capture-env.mjs` / `capture-targets.mjs` for the fixed container image,
 *   platform, target and DPR;
 * - `product-tree-provenance.mjs` for commit / digest formats and the aggregate
 *   per-file digest;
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
  digestProductTreeFiles,
} from './product-tree-provenance.mjs';
import { SHA256_PATTERN } from './screenshot-sha256.mjs';

/** Raised when a #1208 evidence value violates the shared contract. */
export class Plan1208EvidenceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'Plan1208EvidenceError';
  }
}

/** Issue whose closure evidence this contract describes. */
export const PLAN_1208_ISSUE = 1208;
/** Repository-relative directory that will hold the closure evidence. */
export const PLAN_1208_EVIDENCE_DIR = 'evidence/plan-1208';
/** Repository-relative capture script that will produce the closure evidence. */
export const PLAN_1208_CAPTURE_SCRIPT = 'evidence/plan-1208/capture.mjs';
/** Repository-relative committed capture report for the closure evidence. */
export const PLAN_1208_CAPTURE_REPORT =
  'evidence/plan-1208/capture-report.json';

/** Pinned Before baseline commit (`main` after the previous closure). */
export const BEFORE_BASELINE_COMMIT =
  '5161223d12b1bd6397935e350d7e0e2e2285ef32';
/** Short form of the pinned Before baseline commit used in prose. */
export const BEFORE_BASELINE_SHORT = '5161223d';

/** The five game scenarios the closure evidence covers, in contract order. */
export const SCENARIOS = Object.freeze([
  '2048',
  'snake',
  'breakout',
  'tetris',
  'blank',
]);

/** Route captured for each scenario; every route ends in the READY state. */
export const SCENARIO_ROUTES = Object.freeze({
  '2048': '#/games/2048',
  snake: '#/games/snake',
  breakout: '#/games/breakout',
  tetris: '#/games/tetris',
  blank: '#/games/blank',
});

/** Before and After phases, in contract order. */
export const PHASES = Object.freeze(['before', 'after']);

const DESKTOP_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DESKTOP_DPR = dprForCaptureTarget(DESKTOP_TARGET);

/**
 * The two viewport rows the closure matrix pins.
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
 * Fixed capture scenario values shared by every scene in both phases.
 *
 * The scenes are captured in the dark theme with reduced motion, Chinese
 * locale, UTC timezone and the READY state, matching the per-game evidence
 * contract. A report may record additional scenario fields; these fields are
 * required to match exactly.
 */
export const SCENARIO_CONTRACT = Object.freeze({
  theme: 'dark',
  reducedMotion: 'reduce',
  locale: 'zh-CN',
  timezone: 'UTC',
  state: 'READY',
  deviceScaleFactor: DESKTOP_DPR,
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

function matrixKey(phase, scene, viewport) {
  return `${phase}:${scene}:${viewport}`;
}

function buildEvidenceMatrix() {
  const matrix = [];
  for (const phase of PHASES) {
    for (const scene of SCENARIOS) {
      for (const viewport of VIEWPORTS) {
        matrix.push(
          Object.freeze({
            key: matrixKey(phase, scene, viewport.name),
            phase,
            scene,
            viewport: viewport.name,
            route: SCENARIO_ROUTES[scene],
            target: viewport.target,
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: viewport.deviceScaleFactor,
            file: `${PLAN_1208_EVIDENCE_DIR}/${phase}-${scene}-ready-${viewport.name}.png`,
          }),
        );
      }
    }
  }
  return Object.freeze(matrix);
}

/** The full 5 scenarios x 2 viewports x 2 phases = 20 capture matrix. */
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
    throw new Plan1208EvidenceError(
      `${label} must be an object, got ${describeValue(value)}.`,
    );
  }
  return value;
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Plan1208EvidenceError(
      `${label} must be a non-empty string, got ${describeValue(value)}.`,
    );
  }
  return value;
}

/**
 * Return the one matrix entry for a phase / scenario / viewport triple.
 *
 * @param {'before' | 'after'} phase
 * @param {'2048' | 'snake' | 'breakout' | 'tetris' | 'blank'} scene
 * @param {'1440x1000' | '320x640'} viewport
 * @returns {{
 *   key: string,
 *   phase: 'before' | 'after',
 *   scene: '2048' | 'snake' | 'breakout' | 'tetris' | 'blank',
 *   viewport: '1440x1000' | '320x640',
 *   route: string,
 *   target: 'desktop',
 *   width: number,
 *   height: number,
 *   deviceScaleFactor: number,
 *   file: string,
 * }}
 */
export function evidenceMatrixEntry(phase, scene, viewport) {
  if (!PHASES.includes(phase)) {
    throw new Plan1208EvidenceError(
      `Unknown phase ${describeValue(phase)}: expected one of ` +
        `${PHASES.map(describeValue).join(', ')}.`,
    );
  }
  if (!SCENARIOS.includes(scene)) {
    throw new Plan1208EvidenceError(
      `Unknown scenario ${describeValue(scene)}: expected one of ` +
        `${SCENARIOS.map(describeValue).join(', ')}.`,
    );
  }
  if (!VIEWPORTS.some((entry) => entry.name === viewport)) {
    throw new Plan1208EvidenceError(
      `Unknown viewport ${describeValue(viewport)}: expected one of ` +
        `${VIEWPORTS.map((entry) => describeValue(entry.name)).join(', ')}.`,
    );
  }
  const entry = MATRIX_BY_KEY.get(matrixKey(phase, scene, viewport));
  if (entry === undefined) {
    throw new Plan1208EvidenceError(
      `No evidence matrix entry for ${phase}/${scene}/${viewport}.`,
    );
  }
  return entry;
}

/**
 * Validate one `{ commit, sha256, fileCount }` product-tree pin.
 *
 * Reuses the shared 40-character commit and 64-character digest patterns.
 * Optional `expectedCommit` / `expectedSha256` pins reject a different tree.
 *
 * @param {unknown} value
 * @param {{ label?: string, expectedCommit?: string | null, expectedSha256?: string | null }} [options]
 * @returns {{ commit: string, sha256: string, fileCount: number }}
 */
export function parseProductTreePin(value, options = {}) {
  const label = options.label ?? 'product tree pin';
  const pin = requirePlainObject(value, label);

  const commit = pin.commit;
  if (typeof commit !== 'string' || !PRODUCT_TREE_COMMIT_PATTERN.test(commit)) {
    throw new Plan1208EvidenceError(
      `${label}.commit is ${describeValue(commit)}, expected a full ` +
        '40-character lower-case git sha.',
    );
  }
  if (
    options.expectedCommit !== undefined &&
    options.expectedCommit !== null &&
    commit !== options.expectedCommit
  ) {
    throw new Plan1208EvidenceError(
      `${label}.commit is ${describeValue(commit)}, expected ` +
        `${describeValue(options.expectedCommit)}.`,
    );
  }

  const sha256 = pin.sha256;
  if (typeof sha256 !== 'string' || !PRODUCT_TREE_SHA256_PATTERN.test(sha256)) {
    throw new Plan1208EvidenceError(
      `${label}.sha256 is ${describeValue(sha256)}, expected 64 lower-case ` +
        'hex characters.',
    );
  }
  if (
    options.expectedSha256 !== undefined &&
    options.expectedSha256 !== null &&
    sha256 !== options.expectedSha256
  ) {
    throw new Plan1208EvidenceError(
      `${label}.sha256 is ${describeValue(sha256)}, expected ` +
        `${describeValue(options.expectedSha256)}.`,
    );
  }

  const fileCount = pin.fileCount;
  if (!Number.isInteger(fileCount) || fileCount <= 0) {
    throw new Plan1208EvidenceError(
      `${label}.fileCount is ${describeValue(fileCount)}, expected a positive ` +
        'integer.',
    );
  }

  return Object.freeze({ commit, sha256, fileCount });
}

/**
 * Cross-check a report product-tree pin against a committed manifest.
 *
 * The manifest is the shared `ProductTreeManifest` shape validated by
 * `product-tree-provenance.mjs`; this pure check verifies that its commit,
 * aggregate digest, file count and per-file map all describe the same tree as
 * the pin, using the shared `digestProductTreeFiles` helper.
 *
 * @param {unknown} pin
 * @param {unknown} manifest
 * @param {{ pinLabel?: string, manifestLabel?: string }} [options]
 * @returns {{ commit: string, sha256: string, fileCount: number }}
 */
export function assertProductTreePinMatchesManifest(
  pin,
  manifest,
  options = {},
) {
  const pinLabel = options.pinLabel ?? 'product tree pin';
  const manifestLabel = options.manifestLabel ?? 'product tree manifest';
  const normalizedPin = parseProductTreePin(pin, { label: pinLabel });
  const tree = requirePlainObject(manifest, manifestLabel);

  if (tree.commit !== normalizedPin.commit) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.commit is ${describeValue(tree.commit)}, expected ` +
        `${describeValue(normalizedPin.commit)} from ${pinLabel}.`,
    );
  }
  if (tree.productTreeSha256 !== normalizedPin.sha256) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.productTreeSha256 is ` +
        `${describeValue(tree.productTreeSha256)}, expected ` +
        `${describeValue(normalizedPin.sha256)} from ${pinLabel}.`,
    );
  }
  if (tree.fileCount !== normalizedPin.fileCount) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.fileCount is ${describeValue(tree.fileCount)}, ` +
        `expected ${normalizedPin.fileCount} from ${pinLabel}.`,
    );
  }
  if (!isPlainObject(tree.files)) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.files must map product paths to sha256 values.`,
    );
  }
  if (Object.keys(tree.files).length !== normalizedPin.fileCount) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.files lists ${Object.keys(tree.files).length} files, ` +
        `expected ${normalizedPin.fileCount} from ${pinLabel}.`,
    );
  }

  let digest;
  try {
    digest = digestProductTreeFiles(tree.files);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Plan1208EvidenceError(
      `${manifestLabel}.files cannot be hashed: ${detail}`,
    );
  }
  if (digest !== normalizedPin.sha256) {
    throw new Plan1208EvidenceError(
      `${manifestLabel}.files hash to ${digest}, expected ` +
        `${normalizedPin.sha256} from ${pinLabel}.`,
    );
  }
  return normalizedPin;
}

function parseScenario(value, source) {
  const label = `${source}.scenario`;
  const scenario = requirePlainObject(value, label);
  for (const [field, expected] of Object.entries(SCENARIO_CONTRACT)) {
    if (scenario[field] !== expected) {
      throw new Plan1208EvidenceError(
        `${label}.${field} is ${describeValue(scenario[field])}, expected ` +
          `${describeValue(expected)}.`,
      );
    }
  }
  if (
    !Array.isArray(scenario.viewports) ||
    scenario.viewports.length !== SCENARIO_VIEWPORTS.length
  ) {
    throw new Plan1208EvidenceError(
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
        throw new Plan1208EvidenceError(
          `${entryLabel}.${field} is ${describeValue(viewport[field])}, ` +
            `expected ${describeValue(expected[field])}.`,
        );
      }
    }
    return {
      ...viewport,
      name: expected.name,
      width: expected.width,
      height: expected.height,
    };
  });
  return { ...scenario, ...SCENARIO_CONTRACT, viewports };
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
      throw new Plan1208EvidenceError(
        `${label}.${field} is ${describeValue(environment[field])}, expected ` +
          `${describeValue(FIXED_ENVIRONMENT[field])}.`,
      );
    }
  }
  const dpr = environment.dpr;
  if (dpr !== FIXED_ENVIRONMENT.dpr && dpr !== DESKTOP_DPR) {
    throw new Plan1208EvidenceError(
      `${label}.dpr is ${describeValue(dpr)}, expected ` +
        `${describeValue(FIXED_ENVIRONMENT.dpr)} (desktop DPR ${DESKTOP_DPR}).`,
    );
  }
  return { ...environment, ...FIXED_ENVIRONMENT };
}

function parseCapture(value, label) {
  const capture = requirePlainObject(value, label);
  const phase = capture.phase;
  if (typeof phase !== 'string' || !PHASES.includes(phase)) {
    throw new Plan1208EvidenceError(
      `${label}.phase is ${describeValue(phase)}, expected "before" or "after".`,
    );
  }
  const scene = capture.scene;
  if (typeof scene !== 'string' || !SCENARIOS.includes(scene)) {
    throw new Plan1208EvidenceError(
      `${label}.scene is ${describeValue(scene)}, expected one of ` +
        `${SCENARIOS.map(describeValue).join(', ')}.`,
    );
  }
  const viewport = capture.viewport;
  if (
    typeof viewport !== 'string' ||
    !VIEWPORTS.some((entry) => entry.name === viewport)
  ) {
    throw new Plan1208EvidenceError(
      `${label}.viewport is ${describeValue(viewport)}, expected one of ` +
        `${VIEWPORTS.map((entry) => describeValue(entry.name)).join(', ')}.`,
    );
  }

  const entry = MATRIX_BY_KEY.get(matrixKey(phase, scene, viewport));
  if (entry === undefined) {
    throw new Plan1208EvidenceError(
      `${label} does not match an entry in the #1208 evidence matrix.`,
    );
  }
  if (capture.target !== entry.target) {
    throw new Plan1208EvidenceError(
      `${label}.target is ${describeValue(capture.target)}, expected ` +
        `${describeValue(entry.target)} for the fixed container run.`,
    );
  }
  if (capture.file !== entry.file) {
    throw new Plan1208EvidenceError(
      `${label}.file is ${describeValue(capture.file)}, expected ` +
        `${describeValue(entry.file)}.`,
    );
  }
  if (capture.width !== entry.width) {
    throw new Plan1208EvidenceError(
      `${label}.width is ${describeValue(capture.width)}, expected ` +
        `${entry.width} for viewport ${entry.viewport}.`,
    );
  }
  if (capture.height !== entry.height) {
    throw new Plan1208EvidenceError(
      `${label}.height is ${describeValue(capture.height)}, expected ` +
        `${entry.height} for viewport ${entry.viewport}.`,
    );
  }
  if (
    typeof capture.sha256 !== 'string' ||
    !SHA256_PATTERN.test(capture.sha256)
  ) {
    throw new Plan1208EvidenceError(
      `${label}.sha256 is ${describeValue(capture.sha256)}, expected 64 ` +
        'lower-case hex characters.',
    );
  }

  return {
    key: entry.key,
    capture: {
      ...capture,
      phase,
      scene,
      viewport,
      target: entry.target,
      file: entry.file,
      width: entry.width,
      height: entry.height,
      sha256: capture.sha256,
    },
  };
}

function parseReportInput(input, source) {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Plan1208EvidenceError(
        `${source}: not valid JSON (${detail}).`,
      );
    }
  }
  return requirePlainObject(value, source);
}

/**
 * Parse and validate one #1208 capture report.
 *
 * Accepts a JSON string or an already-parsed object. The report must pin
 * `beforeCommit` to the fixed `5161223d` baseline, pin `afterCommit` to a
 * different final product tree (optionally to `expectedAfterCommit`), record
 * the fixed scenario and container environment, and contain exactly the 20
 * matrix captures once each with the expected file path, target, viewport
 * dimensions and 64-character sha256.
 *
 * The returned report preserves extra fields on the report, scenario,
 * environment and capture entries, normalizes the fixed values, and orders
 * `captures` by the matrix. It also adds no synthetic manifest field; use
 * {@link captureSha256Manifest} for the ordered sha256 list.
 *
 * @param {unknown} input
 * @param {{ source?: string, expectedAfterCommit?: string | null }} [options]
 * @returns {{
 *   issue: 1208,
 *   script: string,
 *   title: string,
 *   subtask?: string,
 *   beforeCommit: { commit: string, sha256: string, fileCount: number },
 *   afterCommit: { commit: string, sha256: string, fileCount: number },
 *   scenario: Record<string, unknown>,
 *   environment: Record<string, unknown>,
 *   captures: Array<Record<string, unknown>>,
 *   [key: string]: unknown,
 * }}
 */
export function parseCaptureReport(input, options = {}) {
  const source =
    typeof options.source === 'string' && options.source.trim() !== ''
      ? options.source
      : 'capture-report';
  const raw = parseReportInput(input, source);

  if (raw.issue !== PLAN_1208_ISSUE) {
    throw new Plan1208EvidenceError(
      `${source}.issue is ${describeValue(raw.issue)}, expected ` +
        `${PLAN_1208_ISSUE}.`,
    );
  }
  if (raw.script !== PLAN_1208_CAPTURE_SCRIPT) {
    throw new Plan1208EvidenceError(
      `${source}.script is ${describeValue(raw.script)}, expected ` +
        `${describeValue(PLAN_1208_CAPTURE_SCRIPT)}.`,
    );
  }
  const title = requireNonEmptyString(raw.title, `${source}.title`);
  let subtask;
  if (raw.subtask !== undefined) {
    subtask = requireNonEmptyString(raw.subtask, `${source}.subtask`);
  }

  const beforeCommit = parseProductTreePin(raw.beforeCommit, {
    label: `${source}.beforeCommit`,
    expectedCommit: BEFORE_BASELINE_COMMIT,
  });
  const expectedAfterCommit = options.expectedAfterCommit ?? null;
  const afterCommit = parseProductTreePin(raw.afterCommit, {
    label: `${source}.afterCommit`,
    ...(expectedAfterCommit === null
      ? {}
      : { expectedCommit: expectedAfterCommit }),
  });
  if (afterCommit.commit === BEFORE_BASELINE_COMMIT) {
    throw new Plan1208EvidenceError(
      `${source}.afterCommit.commit is the Before baseline ` +
        `${BEFORE_BASELINE_COMMIT}; it must name the closing branch's final ` +
        'product tree.',
    );
  }
  if (afterCommit.sha256 === beforeCommit.sha256) {
    throw new Plan1208EvidenceError(
      `${source}.afterCommit.sha256 equals beforeCommit.sha256 ` +
        `(${beforeCommit.sha256}); the After product tree must differ from ` +
        `the ${BEFORE_BASELINE_SHORT} baseline.`,
    );
  }

  const scenario = parseScenario(raw.scenario, source);
  const environment = parseEnvironment(raw.environment, source);

  if (!Array.isArray(raw.captures)) {
    throw new Plan1208EvidenceError(
      `${source}.captures must be an array of the 20 matrix entries.`,
    );
  }
  const capturesByKey = new Map();
  raw.captures.forEach((value, index) => {
    const label = `${source}.captures[${index}]`;
    const { key, capture } = parseCapture(value, label);
    if (capturesByKey.has(key)) {
      throw new Plan1208EvidenceError(
        `${label} duplicates the ${key} capture (${capture.file}).`,
      );
    }
    capturesByKey.set(key, capture);
  });
  const missing = EVIDENCE_MATRIX.filter(
    (entry) => !capturesByKey.has(entry.key),
  );
  if (missing.length > 0) {
    throw new Plan1208EvidenceError(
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
    issue: PLAN_1208_ISSUE,
    script: PLAN_1208_CAPTURE_SCRIPT,
    title,
    ...(subtask === undefined ? {} : { subtask }),
    beforeCommit,
    afterCommit,
    scenario,
    environment,
    captures,
  };
}

/**
 * Extract the ordered sha256 manifest from a #1208 capture report.
 *
 * The result has one entry per matrix cell in contract order, each naming the
 * phase, scenario, viewport, repository-relative file and its sha256.
 *
 * @param {unknown} input
 * @param {{ source?: string, expectedAfterCommit?: string | null }} [options]
 * @returns {Array<{
 *   phase: 'before' | 'after',
 *   scene: '2048' | 'snake' | 'breakout' | 'tetris' | 'blank',
 *   viewport: '1440x1000' | '320x640',
 *   file: string,
 *   sha256: string,
 * }>}
 */
export function captureSha256Manifest(input, options = {}) {
  const report = parseCaptureReport(input, options);
  return report.captures.map((capture) => ({
    phase: capture.phase,
    scene: capture.scene,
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
 * @returns {Array<{
 *   phase: 'before' | 'after',
 *   scene: '2048' | 'snake' | 'breakout' | 'tetris' | 'blank',
 *   viewport: '1440x1000' | '320x640',
 *   file: string,
 *   sha256: string,
 * }>}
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
    throw new Plan1208EvidenceError(
      `${label} does not match the capture report: ${problems.join('; ')}.`,
    );
  }
  return manifest;
}
