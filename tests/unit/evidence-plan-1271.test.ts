import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_TREE_SHA256,
  BEFORE_BASELINE_COMMIT,
  BEFORE_BASELINE_SHORT,
  BEFORE_FILE_COUNT,
  BEFORE_TREE_SHA256,
  DIFFICULTY_SELECTOR_CONTRACT,
  EVIDENCE_MATRIX,
  EYEBROWS,
  FIXED_ENVIRONMENT,
  GAMES,
  LIVES_TEXTS,
  MIN_TOUCH_TARGET,
  PHASES,
  PLAN_1271_CAPTURE_REPORT,
  PLAN_1271_CAPTURE_SCRIPT,
  PLAN_1271_EVIDENCE_DIR,
  PLAN_1271_ISSUE,
  PLAN_1271_SUBTASK,
  READY_TITLES,
  SCENARIO_CONTRACT,
  SCENARIO_HASHES,
  SCENARIO_ROUTES,
  SCENARIO_VIEWPORTS,
  STATUS_TEXTS,
  VIEWPORTS,
  assertEvidenceSha256Manifest,
  captureSha256Manifest,
  evidenceMatrixEntry,
  parseCaptureReport,
  // @ts-expect-error the shared JS contract module has no sibling `.d.mts`
  // because that declaration path is outside this subtask's declared scope;
  // the guard types the subset of values it inspects locally below.
} from '../../scripts/lib/plan-1271-evidence.mjs';

interface EvidenceMatrixEntry {
  readonly file: string;
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
  readonly route: string;
  readonly hash: string;
  readonly target: string;
  readonly deviceScaleFactor: number;
  readonly width: number;
  readonly height: number;
}

interface EvidenceViewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

interface EvidenceLabel {
  readonly difficulty: string;
  readonly text: string;
  readonly pressed: string;
  readonly height?: number;
  readonly disabled?: boolean;
}

interface EvidenceCapture {
  readonly file: string;
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
  readonly target: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly bytes: number;
  readonly state: string;
  readonly route: string;
  readonly hash: string;
  readonly scrollY: number;
  readonly overflow: number;
  readonly canvas: { readonly width: number; readonly height: number };
  readonly selectorCount: number;
  readonly selectorRole: string | null;
  readonly selectorRect: unknown;
  readonly selectorVisible: boolean;
  readonly labels: readonly EvidenceLabel[];
  readonly pressedCount: number;
  readonly pressedDifficulty: string | null;
  readonly title: string;
  readonly overlayTitle: string;
  readonly overlayKicker: string;
  readonly eyebrow: string;
  readonly statusText: string | null;
  readonly lives: string | null;
}

interface EvidenceManifestEntry {
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
  readonly file: string;
  readonly sha256: string;
}

/**
 * Read-only structure and provenance guard for the Issue #1271 t2 evidence.
 *
 * `evidence/plan-1271/README.md` indexes the sixteen container-captured PNGs,
 * the fixed Before baseline `3b556a49` and the journey's final product tree
 * `08b1fe70`; `capture-report.json` records every matrix capture with its
 * sha256, dimensions, READY state and difficulty selector contract. This suite
 * never starts a browser, the container or a Vite preview: it re-reads the
 * committed bytes and text, spawns the capture script only in its
 * `--print-capture-targets` declaration mode (which exits before any tree
 * preparation or build) and exercises the pure report parser with tampered
 * copies. It fails when a PNG, sha256, dimension, pinned commit, product-tree
 * digest, report contract field, README row / image link, docs source index
 * link or capture script declaration drifts away.
 */

// The guard spawns the capture script's declaration mode; bound the child and
// the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = PLAN_1271_EVIDENCE_DIR;
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(ROOT, PLAN_1271_CAPTURE_REPORT);
const SCRIPT_PATH = join(ROOT, PLAN_1271_CAPTURE_SCRIPT);
const DOCS_SCREENSHOTS_README_PATH = join(
  ROOT,
  'docs',
  'screenshots',
  'README.md',
);

const SCRIPT_NAME = PLAN_1271_CAPTURE_SCRIPT;
const PREVIEW_PORT = 4520;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const SOURCE_INDEX_HEADING =
  '## 四款游戏难度 Before/After 来源（Issue #1271 / 子任务 2）';
const PNG_SIGNATURE = '89504e470d0a1a0a';

/** Expected sha256 for every PNG in the contract matrix, keyed by basename. */
const EXPECTED_SHA256: Readonly<Record<string, string>> = Object.freeze({
  'before-snake-difficulty-1440x1000.png':
    '24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773',
  'before-snake-difficulty-320x640.png':
    'e9b7257e7e79edbc9b4ea33ab44c0b171c7791531435252278ed360e28326f86',
  'before-tetris-difficulty-1440x1000.png':
    'a5e818bcf5b616cc56d8509bb85a54f04b5008b5ea724a26a67dd701b80b967a',
  'before-tetris-difficulty-320x640.png':
    '61e96f7d0f424f3f451ef2f9a9b88cc3b0558dde0e29d0ecca10c0371eeb8854',
  'before-2048-difficulty-1440x1000.png':
    'a1c0ac7724697e5cbf1c3a07d91a3c3788d05de0c9fcd191e3daec5a595a98d9',
  'before-2048-difficulty-320x640.png':
    'cde738883ae77e6a7cc061e5505edd935a97c9786fa3253c3a68f38b632b5481',
  'before-breakout-difficulty-1440x1000.png':
    'f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5',
  'before-breakout-difficulty-320x640.png':
    '79de86d38a209f94a24c3ddf5a7cf892e48d4bacbc8b61c11365c409200e07cc',
  'after-snake-difficulty-1440x1000.png':
    '0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76',
  'after-snake-difficulty-320x640.png':
    'b2fa7da84878a0cacc7f362fa478720ee6a916e2a257c46a592adacb6a72d3cd',
  'after-tetris-difficulty-1440x1000.png':
    '5c95bb2b8dce15e8960dd3fbd6cccc5c5717846b98099b30ae8b666595e20847',
  'after-tetris-difficulty-320x640.png':
    '071c2622a4d7ab05303166aa5de4c97dfc6770c7389884fa945ead82cedd4500',
  'after-2048-difficulty-1440x1000.png':
    '004bdafbd0a3578dff65268e4a9fefaa7c23eb26ede5195499b669b00b380c34',
  'after-2048-difficulty-320x640.png':
    '747c9fb5848a66f21a7327d4410cf719a349fa76bc9cd3b00bc5417e0f7e2164',
  'after-breakout-difficulty-1440x1000.png':
    'd908729a143dc1721f4f71ab83e8358b4d9346bde4b51cd148a58e52aa69c56a',
  'after-breakout-difficulty-320x640.png':
    'eb8845476cbbe6700f1c875733a260bc52b238a780b3419f3f5aae2e1125f641',
});

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(
    buffer.subarray(0, 8).toString('hex'),
    'PNG signature',
  ).toBe(PNG_SIGNATURE);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readReport() {
  return parseCaptureReport(readFileSync(REPORT_PATH, 'utf8'), {
    source: PLAN_1271_CAPTURE_REPORT,
    expectedAfterCommit: AFTER_PRODUCT_COMMIT,
  });
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The Markdown table row that names the given PNG file. */
function screenshotRow(text: string, file: string): string {
  const row = text
    .split('\n')
    .find(
      (line) =>
        line.startsWith('|') &&
        line.includes(`[\`${file}\`](${file})`),
    );
  if (row === undefined) {
    throw new Error(`missing table row for: ${file}`);
  }
  return row;
}

describe('evidence/plan-1271 committed file set', () => {
  it('contains exactly the sixteen matrix PNGs, README, report and capture script', () => {
    const expectedFiles = [
      'README.md',
      'capture.mjs',
      'capture-report.json',
      ...EVIDENCE_MATRIX.map((entry: EvidenceMatrixEntry) =>
        basename(entry.file),
      ),
    ].sort();
    const actualFiles = readdirSync(EVIDENCE_DIR).sort();
    expect(actualFiles).toEqual(expectedFiles);
    expect(actualFiles).toHaveLength(19);
    expect(EVIDENCE_MATRIX).toHaveLength(16);
    expect(GAMES).toEqual(['snake', 'tetris', '2048', 'breakout']);
    expect(PHASES).toEqual(['before', 'after']);
    expect(VIEWPORTS.map((viewport: EvidenceViewport) => viewport.name)).toEqual([
      '1440x1000',
      '320x640',
    ]);
    expect(SCENARIO_VIEWPORTS).toEqual([
      { name: '1440x1000', width: 1440, height: 1000 },
      { name: '320x640', width: 320, height: 640 },
    ]);
    expect(existsSync(README_PATH)).toBe(true);
    expect(existsSync(REPORT_PATH)).toBe(true);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
  });

  it('builds the matrix in phase / game / viewport order with stable names', () => {
    const expectedOrder = PHASES.flatMap((phase: string) =>
      GAMES.flatMap((game: string) =>
        VIEWPORTS.map(
          (viewport: EvidenceViewport) =>
            `${PLAN_1271_EVIDENCE_DIR}/${phase}-${game}-difficulty-${viewport.name}.png`,
        ),
      ),
    );
    expect(EVIDENCE_MATRIX.map((entry: EvidenceMatrixEntry) => entry.file)).toEqual(expectedOrder);
    for (const entry of EVIDENCE_MATRIX) {
      expect(entry.route).toBe(SCENARIO_ROUTES[entry.game]);
      expect(entry.hash).toBe(SCENARIO_HASHES[entry.game]);
      expect(entry.target).toBe('desktop');
      expect(entry.deviceScaleFactor).toBe(1);
      expect(entry.width).toBe(
        entry.viewport === '1440x1000' ? 1440 : 320,
      );
      expect(entry.height).toBe(entry.viewport === '1440x1000' ? 1000 : 640);
      expect(evidenceMatrixEntry(entry.phase, entry.game, entry.viewport)).toBe(
        entry,
      );
    }
    expect(() =>
      evidenceMatrixEntry('before', 'minesweeper' as never, '320x640'),
    ).toThrow(
      /Unknown game/,
    );
    expect(() => evidenceMatrixEntry('during' as never, 'snake', '320x640')).toThrow(
      /Unknown phase/,
    );
    expect(() =>
      evidenceMatrixEntry('before', 'snake', '480x800' as never),
    ).toThrow(
      /Unknown viewport/,
    );
  });
});

describe('evidence/plan-1271 PNG bytes and report hashes', () => {
  it('matches every PNG signature, dimension, pinned sha256 and report manifest', () => {
    const report = readReport();
    const actualHashes: Record<string, string> = {};
    for (const entry of EVIDENCE_MATRIX) {
      const name = basename(entry.file);
      const path = join(ROOT, entry.file);
      expect(existsSync(path), `${entry.file} 存在`).toBe(true);
      const bytes = readFileSync(path);
      const size = pngSize(bytes);
      expect(EXPECTED_SHA256[name], `${name} 的期望 sha256`).toBeDefined();
      const actual = sha256(path);
      expect(actual, `${name} 的 sha256`).toBe(EXPECTED_SHA256[name]);
      actualHashes[entry.file] = actual;
      expect(size.width).toBe(entry.width);
      expect(size.height).toBe(entry.height);

      const capture = report.captures.find(
        (item: EvidenceCapture) => item.file === entry.file,
      );
      expect(capture, `capture-report.json 缺少 ${entry.file}`).toBeDefined();
      expect(capture?.phase).toBe(entry.phase);
      expect(capture?.game).toBe(entry.game);
      expect(capture?.viewport).toBe(entry.viewport);
      expect(capture?.target).toBe(entry.target);
      expect(capture?.width).toBe(entry.width);
      expect(capture?.height).toBe(entry.height);
      expect(capture?.sha256).toBe(actual);
      expect(capture?.state).toBe('READY');
      expect(capture?.overlayKicker).toBe('READY');
      expect(capture?.route).toBe(entry.route);
      expect(capture?.hash).toBe(entry.hash);
      expect(capture?.scrollY).toBeGreaterThanOrEqual(0);
      expect(capture?.overflow).toBeLessThanOrEqual(1);
      expect(capture?.canvas.width).toBeGreaterThan(0);
      expect(capture?.canvas.height).toBeGreaterThan(0);
      if (entry.phase === 'before') {
        expect(capture?.selectorCount).toBe(0);
        expect(capture?.selectorRole).toBeNull();
        expect(capture?.selectorRect).toBeNull();
        expect(capture?.selectorVisible).toBe(false);
        expect(capture?.labels).toEqual([]);
        expect(capture?.pressedCount).toBe(0);
        expect(capture?.pressedDifficulty).toBeNull();
      } else {
        expect(capture?.selectorCount).toBe(1);
        expect(capture?.selectorRole).toBe('group');
        expect(capture?.selectorVisible).toBe(true);
        expect(
          capture?.labels.map(
            ({ difficulty, text, pressed }: EvidenceLabel) => ({
              difficulty,
              text,
              pressed,
            }),
          ),
        ).toEqual(DIFFICULTY_SELECTOR_CONTRACT);
        expect(
          capture?.labels.every(
            (label: EvidenceLabel) =>
              typeof label.height === 'number' &&
              label.height >= MIN_TOUCH_TARGET &&
              label.disabled === false,
          ),
        ).toBe(true);
        expect(capture?.pressedCount).toBe(1);
        expect(capture?.pressedDifficulty).toBe('normal');
        expect(capture?.title).toBe(READY_TITLES[entry.game]);
        expect(capture?.overlayTitle).toBe(READY_TITLES[entry.game]);
        expect(capture?.eyebrow).toBe(EYEBROWS[entry.game]);
        expect(capture?.statusText).toBe(STATUS_TEXTS[entry.game]);
        expect(capture?.lives).toBe(LIVES_TEXTS[entry.game]);
      }
    }
    expect(Object.keys(actualHashes)).toHaveLength(16);
    expect(
      assertEvidenceSha256Manifest(report, actualHashes, {
        source: PLAN_1271_CAPTURE_REPORT,
        expectedAfterCommit: AFTER_PRODUCT_COMMIT,
      }),
    ).toEqual(
      EVIDENCE_MATRIX.map((entry: EvidenceMatrixEntry) => ({
        phase: entry.phase,
        game: entry.game,
        viewport: entry.viewport,
        file: entry.file,
        sha256: EXPECTED_SHA256[basename(entry.file)],
      })),
    );
  });

  it('keeps every Before / After pair byte-distinct', () => {
    for (const game of GAMES) {
      for (const viewport of VIEWPORTS) {
        const before = EXPECTED_SHA256[
          `before-${game}-difficulty-${viewport.name}.png`
        ];
        const after = EXPECTED_SHA256[
          `after-${game}-difficulty-${viewport.name}.png`
        ];
        expect(before, `${game} ${viewport.name} before hash`).toBeDefined();
        expect(after, `${game} ${viewport.name} after hash`).toBeDefined();
        expect(after, `${game} ${viewport.name} Before/After 必须不同`).not.toBe(
          before,
        );
      }
    }
  });
});

describe('evidence/plan-1271 capture report contract', () => {
  it('parses through the shared contract and pins both product trees', () => {
    const report = readReport();
    expect(report.issue).toBe(PLAN_1271_ISSUE);
    expect(report.issue).toBe(1271);
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.subtask).toBe(PLAN_1271_SUBTASK);
    expect(report.subtask).toBe('t2');
    expect(report.title).toContain('difficulty');
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_BASELINE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(BEFORE_BASELINE_COMMIT).toBe(
      '3b556a49ab49dde302585df575a463c64077b802',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      '08b1fe70a8399ce59eafe019579361977ea0195a',
    );
    expect(BEFORE_BASELINE_SHORT).toBe('3b556a49');
    expect(AFTER_PRODUCT_SHORT).toBe('08b1fe70');
    expect(BEFORE_FILE_COUNT).toBe(151);
    expect(AFTER_FILE_COUNT).toBe(156);
    expect(report.afterCommit.commit).not.toBe(report.beforeCommit.commit);
    expect(report.afterCommit.sha256).not.toBe(report.beforeCommit.sha256);
  });

  it('records the fixed READY scenario, viewports, selector contract and container environment', () => {
    const report = readReport();
    expect(report.scenario.state).toBe(SCENARIO_CONTRACT.state);
    expect(report.scenario.state).toBe('READY');
    expect(report.scenario.theme).toBe(SCENARIO_CONTRACT.theme);
    expect(report.scenario.theme).toBe('dark');
    expect(report.scenario.reducedMotion).toBe(
      SCENARIO_CONTRACT.reducedMotion,
    );
    expect(report.scenario.locale).toBe(SCENARIO_CONTRACT.locale);
    expect(report.scenario.timezone).toBe(SCENARIO_CONTRACT.timezone);
    expect(report.scenario.deviceScaleFactor).toBe(1);
    expect(report.scenario.minTouchTarget).toBe(44);
    expect(report.scenario.engine).toBe('chromium');
    expect(report.scenario.screenshot).toBe('viewport, stable frames');
    expect(report.scenario.viewports).toEqual(SCENARIO_VIEWPORTS);
    expect(report.scenario.routes).toEqual(SCENARIO_ROUTES);
    expect(report.scenario.hashes).toEqual(SCENARIO_HASHES);
    expect(report.environment).toEqual(FIXED_ENVIRONMENT);
    expect(report.environment.source).toBe('container');
    expect(report.environment.platform).toBe('linux/amd64');
    expect(report.environment.dpr).toBe('1');
    expect(SCENARIO_CONTRACT.mobileScroll).toContain('Tetris desktop');
    expect(MIN_TOUCH_TARGET).toBe(44);
    expect(DIFFICULTY_SELECTOR_CONTRACT).toEqual([
      { difficulty: 'easy', text: '简单', pressed: 'false' },
      { difficulty: 'normal', text: '普通', pressed: 'true' },
      { difficulty: 'hard', text: '困难', pressed: 'false' },
    ]);

    const manifest = captureSha256Manifest(report, {
      source: PLAN_1271_CAPTURE_REPORT,
      expectedAfterCommit: AFTER_PRODUCT_COMMIT,
    });
    expect(manifest.map((entry: EvidenceManifestEntry) => entry.file)).toEqual(
      EVIDENCE_MATRIX.map((entry: EvidenceMatrixEntry) => entry.file),
    );
    expect(report.captures).toHaveLength(16);
    expect(
      new Set(
        report.captures.map((capture: EvidenceCapture) => capture.file),
      ).size,
    ).toBe(16);
  });

  it('rejects report drift and selector contract violations', () => {
    const original = readReport();
    const raw = (): Record<string, unknown> =>
      JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Record<string, unknown>;

    const wrongAfter = raw();
    (wrongAfter.afterCommit as { commit: string }).commit = BEFORE_BASELINE_COMMIT;
    expect(() => parseCaptureReport(wrongAfter)).toThrow(/afterCommit/);

    const wrongDigest = raw();
    (wrongDigest.afterCommit as { sha256: string }).sha256 = BEFORE_TREE_SHA256;
    expect(() => parseCaptureReport(wrongDigest)).toThrow(/afterCommit/);

    const missingCapture = raw();
    (missingCapture.captures as unknown[]).pop();
    expect(() => parseCaptureReport(missingCapture)).toThrow(/missing/);

    const wrongEnvironment = raw();
    (wrongEnvironment.environment as { source: string }).source = 'host';
    expect(() => parseCaptureReport(wrongEnvironment)).toThrow(/environment/);

    const duplicateCapture = raw();
    (
      duplicateCapture.captures as Array<Record<string, unknown>>
    ).push({ ...(duplicateCapture.captures as Array<Record<string, unknown>>)[0] });
    expect(() => parseCaptureReport(duplicateCapture)).toThrow(/duplicates/);

    const beforeSelector = raw();
    const beforeCapture = (
      beforeSelector.captures as Array<Record<string, unknown>>
    ).find((capture) => capture.phase === 'before');
    expect(beforeCapture).toBeDefined();
    if (beforeCapture !== undefined) {
      beforeCapture.selectorCount = 1;
    }
    expect(() => parseCaptureReport(beforeSelector)).toThrow(/selectorCount/);

    const afterContract = raw();
    const afterCapture = (
      afterContract.captures as Array<Record<string, unknown>>
    ).find((capture) => capture.phase === 'after');
    expect(afterCapture).toBeDefined();
    if (afterCapture !== undefined) {
      const labels = afterCapture.labels as Array<Record<string, unknown>>;
      if (labels[1] !== undefined) {
        labels[1].pressed = 'false';
      }
    }
    expect(() => parseCaptureReport(afterContract)).toThrow(/pressed/);

    const wrongKicker = raw();
    const kickerCapture = (
      wrongKicker.captures as Array<Record<string, unknown>>
    ).find((capture) => capture.phase === 'before');
    expect(kickerCapture).toBeDefined();
    if (kickerCapture !== undefined) {
      kickerCapture.overlayKicker = 'NOT-READY';
    }
    expect(() => parseCaptureReport(wrongKicker)).toThrow(/overlayKicker/);

    const wrongSelectorRole = raw();
    const roleCapture = (
      wrongSelectorRole.captures as Array<Record<string, unknown>>
    ).find((capture) => capture.phase === 'after');
    expect(roleCapture).toBeDefined();
    if (roleCapture !== undefined) {
      roleCapture.selectorRole = null;
    }
    expect(() => parseCaptureReport(wrongSelectorRole)).toThrow(/selectorRole/);

    const wrongBeforeRole = raw();
    const beforeRoleCapture = (
      wrongBeforeRole.captures as Array<Record<string, unknown>>
    ).find((capture) => capture.phase === 'before');
    expect(beforeRoleCapture).toBeDefined();
    if (beforeRoleCapture !== undefined) {
      beforeRoleCapture.selectorRole = 'group';
    }
    expect(() => parseCaptureReport(wrongBeforeRole)).toThrow(/selectorRole/);

    expect(() =>
      parseCaptureReport(original, {
        expectedAfterCommit: BEFORE_BASELINE_COMMIT,
      }),
    ).toThrow(/expectedAfterCommit/);
  });
});

describe('evidence/plan-1271 README and source index', () => {
  const readme = readText(README_PATH);
  const screenshotsReadme = readText(DOCS_SCREENSHOTS_README_PATH);
  const sourceIndex = section(screenshotsReadme, SOURCE_INDEX_HEADING);

  it('pins Before 3b556a49, After 08b1fe70, both product trees and the reproduce commands', () => {
    for (const value of [
      BEFORE_BASELINE_COMMIT,
      BEFORE_BASELINE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      '4 场景 × 2 视口 × 2 阶段 = **16 张 PNG**',
      CAPTURE_COMMAND,
      `git archive ${BEFORE_BASELINE_COMMIT} | tar -x -C .plan/plan-1271-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1271-after`,
      'npm run deps:worktree',
      'capture-report.json',
      'tests/unit/evidence-plan-1271.test.ts',
      'docs/screenshots/README.md',
    ]) {
      expect(readme, `README 缺少 ${value}`).toContain(value);
    }
    expect(readme).not.toMatch(/`08b1fe70a8399ce59e0fe019/);
  });

  it('indexes the evidence directory from docs/screenshots/README.md', () => {
    expect(sourceIndex).toContain(
      '[`evidence/plan-1271/`](../../evidence/plan-1271/README.md)',
    );
    expect(sourceIndex).toContain('16 张 PNG');
    expect(sourceIndex).toContain(BEFORE_BASELINE_COMMIT);
    expect(sourceIndex).toContain(AFTER_PRODUCT_COMMIT);
    expect(sourceIndex).toContain(BEFORE_TREE_SHA256);
    expect(sourceIndex).toContain(AFTER_TREE_SHA256);
    expect(sourceIndex).toContain(CAPTURE_COMMAND);
    expect(sourceIndex).toContain('tests/unit/evidence-plan-1271.test.ts');
    expect(sourceIndex).toContain('tests/unit/screenshot-evidence-docs.test.ts');
    const linked = resolve(
      dirname(DOCS_SCREENSHOTS_README_PATH),
      '../../evidence/plan-1271/README.md',
    );
    expect(linked).toBe(README_PATH);
    expect(existsSync(linked)).toBe(true);
    expect(screenshotsReadme).toContain('难度 Before/After 来源');
  });

  it('lists every PNG with dimensions, byte size, sha256 and Before/After embeds', () => {
    const report = readReport();
    for (const entry of EVIDENCE_MATRIX) {
      const name = basename(entry.file);
      const row = screenshotRow(readme, name);
      const capture = report.captures.find(
        (item: EvidenceCapture) => item.file === entry.file,
      );
      expect(capture, `report capture ${name}`).toBeDefined();
      expect(row).toContain(`${entry.width}×${entry.height}`);
      expect(row).toContain(`${String(capture?.bytes)} B`);
      expect(row).toContain(`\`${EXPECTED_SHA256[name]}\``);
      expect(row).toContain(
        entry.phase === 'before' ? '| Before |' : '| After |',
      );
      expect(row).toContain(`| ${entry.game} |`);
      expect(readme).toContain(`](${name})`);
      expect(
        readme.match(new RegExp(`!\\[[^\\]]*\\]\\(${name}\\)`, 'g')) ?? [],
      ).toHaveLength(1);
    }
    expect(readme).toContain('Before（`3b556a49`）');
    expect(readme).toContain('After（`08b1fe70`）');
    expect(
      report.captures.every(
        (capture: EvidenceCapture) => typeof capture.bytes === 'number',
      ),
    ).toBe(true);
  });

  it('keeps the capture script wired to the shared contract and container entry', () => {
    const script = readText(SCRIPT_PATH);
    for (const literal of [
      'isPrintCaptureTargetsRequested(process.argv.slice(2))',
      'printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT)',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'createDesktopContext(',
      'computeProductTreeDigest(root)',
      'parseCaptureReport(report',
      'assertEvidenceSha256Manifest(parsed',
      'stable: true',
      'fullPage: false',
      'colorScheme: SCHEME',
      'reducedMotion: REDUCED_MOTION',
      'locale: LOCALE',
      'timezoneId: TIMEZONE',
      'assertPhaseMarkers(root, phase)',
      'assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME })',
    ]) {
      expect(script, `capture.mjs 缺少 ${literal}`).toContain(literal);
    }
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(script).toContain('BEFORE_BASELINE_COMMIT');
    expect(script).toContain('AFTER_PRODUCT_COMMIT');
  });

  it('declares the desktop target and reserved preview port without building', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  });
});
