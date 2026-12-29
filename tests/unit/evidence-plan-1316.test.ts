import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertPhaseMarkers,
  assertProductTrees,
  computeProductTreeDigest,
  digestProductTreeFiles,
} from '../../evidence/plan-1316-records/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface RecordEntry {
  readonly gameId: string | null;
  readonly href: string | null;
  readonly text: string;
}

interface ActionState {
  readonly testId: string;
  readonly found: boolean;
  readonly tag: string | null;
  readonly text: string;
  readonly box: Box | null;
}

interface BestValueState {
  readonly gameId: string;
  readonly difficulty: string;
  readonly testId: string;
  readonly found: boolean;
  readonly value: string;
  readonly expected: string;
  readonly gameTitle: string;
  readonly tierLabel: string;
  readonly visible: boolean;
  readonly box: Box | null;
}

interface ProbeState {
  readonly title: string;
  readonly h1Count: number;
  readonly h1: string;
  readonly recordsPageCount: number;
  readonly recordsEntryCount: number;
  readonly recordsEntries: readonly RecordEntry[];
  readonly recordsList: Box | null;
  readonly recordsEmptyCount: number;
  readonly actionsContainer: Box | null;
  readonly actions: readonly ActionState[];
  readonly bestSectionCount: number;
  readonly bestSection: Box | null;
  readonly bestTitle: string;
  readonly bestNote: string;
  readonly bestValues: readonly BestValueState[];
  readonly bodyText: string;
  readonly hash: string;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly historyValue: string | null;
  readonly seededHistoryText: string;
  readonly bestStorage: Readonly<Record<string, string | null>>;
  readonly allStorage: Readonly<Record<string, string>>;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: string;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly state: ProbeState;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly sha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly sha256: string;
      readonly fileCount: number;
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly scenario: {
    readonly page: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly viewports: readonly {
      readonly name: string;
      readonly width: number;
      readonly height: number;
    }[];
    readonly deviceScaleFactor: number;
    readonly screenshot: string;
    readonly seededHistoryKey: string;
    readonly seededRecords: readonly {
      readonly at: number;
      readonly card: Record<string, unknown>;
    }[];
    readonly seededBestScores: Readonly<Record<string, string>>;
    readonly expectedBestScores: Readonly<
      Record<string, Readonly<Record<string, string>>>
    >;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly dpr: string;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly engine: string;
  };
  readonly rows: readonly CaptureRow[];
}

interface ShotContract {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: '1440x1000' | '320x640';
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

vi.setConfig({ testTimeout: 30_000 });

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function makePhaseFixture({
  page,
  css,
  bestScores,
}: {
  readonly page: string;
  readonly css: string;
  readonly bestScores: boolean;
}): string {
  const root = temporaryDirectory('plan-1316-phase-');
  mkdirSync(join(root, 'src/app'), { recursive: true });
  writeFileSync(join(root, 'src/app/records-page.ts'), page);
  writeFileSync(join(root, 'src/app/records-page.css'), css);
  if (bestScores) {
    mkdirSync(join(root, 'src/share'), { recursive: true });
    writeFileSync(join(root, 'src/share/best-scores.ts'), 'export {};\n');
  }
  return root;
}

function makeDriftedProductTree(): string {
  const root = temporaryDirectory('plan-1316-drift-');
  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  for (const file of [
    'index.html',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    writeFileSync(join(root, file), `${file}\n`);
  }
  writeFileSync(join(root, 'public/placeholder.txt'), 'placeholder\n');
  writeFileSync(join(root, 'src/placeholder.ts'), 'export {};\n');
  return root;
}

const HISTORICAL_AFTER_PRODUCT_COMMIT = 'c3e2b679807a622219d60a397451fcfeffeb749d';
const HISTORICAL_AFTER_SHORT = 'c3e2b679';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1316-records';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const DOCS_SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_SCREENSHOTS_README_PATH = join(DOCS_SCREENSHOTS_DIR, 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') {
    return false;
  }
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0 &&
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const SOURCE_INDEX_HEADING =
  '## 战绩册本机最高分区 Before/After 来源（Issue #1316 / 子任务 1）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const HISTORY_KEY = 'playground:v1:report.history';
const GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;
const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
const GAME_TITLES: Readonly<Record<string, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
};
const DIFFICULTY_LABELS: Readonly<Record<string, string>> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};
const EXPECTED_BEST_SCORES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  snake: { easy: '12', normal: '120', hard: '2048' },
  tetris: { easy: '640', normal: '1280', hard: '2560' },
  '2048': { easy: '512', normal: '65536', hard: '8192' },
  breakout: { easy: '100', normal: '250', hard: '500' },
};
const EXPECTED_SEEDED_BEST_SCORES: Readonly<Record<string, string>> = {
  'playground:v1:snake.best.easy': '12',
  'playground:v1:snake.best.normal': '120',
  'playground:v1:snake.best.hard': '2048',
  'playground:v1:snake.highscore': '90',
  'playground:v1:tetris.best.easy': '640',
  'playground:v1:tetris.best.normal': '1280',
  'playground:v1:tetris.best.hard': '2560',
  'playground:v1:2048.best.easy': '512',
  'playground:v1:2048.best.normal': '4096',
  'playground:v1:2048.best.hard': '8192',
  'playground:v1:2048.best': '65536',
  'playground:v1:breakout.best.easy': '100',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '500',
};
const EXPECTED_SEEDED_RECORDS = [
  {
    at: 1_800_000_000_000,
    card: {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 42,
      secondaryNumbers: [12.5, 3],
      timeLabel: '2026-12-05 21:30',
      accent: '#22d3ee',
    },
  },
  {
    at: 1_799_000_000_000,
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'ended',
      primaryNumber: 1280,
      secondaryNumbers: [8],
      timeLabel: '2026-12-04 19:05',
      accent: '#f0abfc',
    },
  },
];
const EXPECTED_FILES = [
  'README.md',
  'after-product-tree.json',
  'after-records-1440x1000.png',
  'after-records-320x640.png',
  'before-product-tree.json',
  'before-records-1440x1000.png',
  'before-records-320x640.png',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
].sort();
const SHOTS: readonly ShotContract[] = [
  {
    file: 'before-records-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 301802,
    sha256:
      '671ed5e5c639d0f961c5a5bc0aa3b6651e27ca0f9ce814f3b2106c3c187f4098',
  },
  {
    file: 'before-records-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 108091,
    sha256:
      '4f19405267ca4e56862df4fa622bf97dd1407da19349427515387282d2440835',
  },
  {
    file: 'after-records-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 245318,
    sha256:
      'dfa8268ca9c514ef23b2e52c086b463365acaff1e013c55eb10358434c58918f',
  },
  {
    file: 'after-records-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 115405,
    sha256:
      'fc99fb908b5f7d5f3c15c59b69ea4cfb0a2e96acc3740ab2e5b3b97dc332d7e8',
  },
];
const ACTION_TEST_IDS = [
  'save-export',
  'save-import',
  'records-clear',
  'enter-achievements',
  'records-home',
];
const COMMON_ASSERTIONS = [
  'no-console-or-page-errors',
  'records-page-route',
  'title',
  'single-h1',
  'records-page-mounted',
  'two-seeded-records',
  'seeded-record-order',
  'records-list-or-empty-state',
  'no-horizontal-scroll',
  'scroll-at-top',
  'viewport-matches',
  'dark-reduced-motion',
  'storage-not-rewritten',
  'action-controls-present',
  'cta-touch-targets-44',
  'png-matches-viewport',
];
const BEFORE_ASSERTIONS = [
  ...COMMON_ASSERTIONS,
  'best-section-absent',
  'best-values-absent',
  'best-copy-absent',
];
const AFTER_ASSERTIONS = [
  ...COMMON_ASSERTIONS,
  'best-section-present',
  'best-section-title',
  'best-values-12',
  'best-values-exact',
  'best-labels-readable',
  'best-values-visible',
  'best-values-inside-section',
  'best-values-non-overlapping',
  'best-section-not-overlapping-actions',
  'best-section-not-overlapping-list',
  'best-values-in-viewport',
  'best-section-in-viewport',
  'actions-in-viewport',
];

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex'), 'PNG signature').toBe(
    PNG_SIGNATURE,
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readReport(): CaptureReport {
  const parsed: unknown = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
  expect(parsed, 'capture-report.json parses to an object').toBeTypeOf('object');
  expect(parsed).not.toBeNull();
  return parsed as CaptureReport;
}

function sortedEntries(
  record: Readonly<Record<string, string | null>>,
): [string, string | null][] {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

function requireBox(box: Box | null, label: string): Box {
  if (box === null) {
    throw new Error(`${label}: expected a rendered box`);
  }
  return box;
}

function rectsOverlap(left: Box, right: Box): boolean {
  const overlapX =
    Math.min(left.x + left.width, right.x + right.width) -
    Math.max(left.x, right.x);
  const overlapY =
    Math.min(left.y + left.height, right.y + right.height) -
    Math.max(left.y, right.y);
  return overlapX > 0.5 && overlapY > 0.5;
}

function insideRect(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.right <= outer.right + 0.5 &&
    inner.bottom <= outer.bottom + 0.5
  );
}

function insideViewport(
  box: Box,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return (
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.right <= viewport.width + 0.5 &&
    box.bottom <= viewport.height + 0.5
  );
}

function rowFor(
  report: CaptureReport,
  phase: string,
  viewport: string,
): CaptureRow {
  const row = report.rows.find(
    (candidate) =>
      candidate.phase === phase && candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase} ${viewport} 行`);
  }
  return row;
}

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const bodyStart = start + 1 + heading.length;
  const end = text.indexOf('\n## ', bodyStart);
  return text.slice(bodyStart, end === -1 ? undefined : end);
}

function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

function readmeRow(text: string, file: string): string {
  const row = text
    .split('\n')
    .find(
      (line) =>
        line.startsWith('|') &&
        line.includes(`[\`${file}\`](./${file})`),
    );
  if (row === undefined) {
    throw new Error(`README 缺少 ${file} 的表格行`);
  }
  return row;
}

describe('evidence/plan-1316-records committed file set', () => {
  it('contains exactly the four PNGs, README, capture script, report, provenance and product-tree manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp'))).toEqual(
      [],
    );
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `${file} 存在`).toBe(true);
    }
    expect(SHOTS).toHaveLength(4);
  });
});

describe('evidence/plan-1316-records PNG bytes and report rows', () => {
  it('matches every PNG signature, IHDR dimension, byte count, sha256 and report row', () => {
    const report = readReport();
    expect(report.rows.map((row) => row.file)).toEqual(
      SHOTS.map((shot) => shot.file),
    );
    expect(new Set(report.rows.map((row) => `${row.phase}:${row.viewport}`)).size).toBe(
      4,
    );
    expect(new Set(report.rows.map((row) => row.sha256)).size).toBe(4);

    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      const bytes = readFileSync(path);
      const size = pngSize(bytes);
      expect(size, `${shot.file} 的 IHDR`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} 的字节数`).toBe(shot.bytes);
      expect(sha256(path), `${shot.file} 的实际 sha256`).toBe(shot.sha256);

      const row = rowFor(report, shot.phase, shot.viewport);
      expect(row.file).toBe(shot.file);
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.state.viewport).toEqual({
        width: shot.width,
        height: shot.height,
      });
    }
  });

  it('keeps the Before and After pairs byte-distinct', () => {
    const byPhaseAndViewport = new Map(
      SHOTS.map((shot) => [`${shot.phase}:${shot.viewport}`, shot.sha256]),
    );
    for (const viewport of ['1440x1000', '320x640']) {
      const before = byPhaseAndViewport.get(`before:${viewport}`);
      const after = byPhaseAndViewport.get(`after:${viewport}`);
      expect(before, `before ${viewport} sha256`).toBeDefined();
      expect(after, `after ${viewport} sha256`).toBeDefined();
      expect(after, `${viewport} Before/After 必须字节不同`).not.toBe(before);
    }
  });
});

describe('evidence/plan-1316-records report API assertions and geometry', () => {
  it('records the fixed seeded history, best scores and read-only storage state', () => {
    const report = readReport();
    expect(report.scenario.seededHistoryKey).toBe(HISTORY_KEY);
    expect(report.scenario.seededRecords).toEqual(EXPECTED_SEEDED_RECORDS);
    expect(report.scenario.seededBestScores).toEqual(
      EXPECTED_SEEDED_BEST_SCORES,
    );
    expect(report.scenario.expectedBestScores).toEqual(EXPECTED_BEST_SCORES);

    for (const row of report.rows) {
      const state = row.state;
      expect(state.title).toBe('战绩册 · Playground Arcade');
      expect(state.h1Count).toBe(1);
      expect(state.h1).toBe('战绩册');
      expect(state.recordsPageCount).toBe(1);
      expect(state.hash).toBe('#/records');
      expect(state.recordsEntryCount).toBe(2);
      expect(state.recordsEntries.map((entry) => entry.gameId)).toEqual([
        'snake',
        'tetris',
      ]);
      expect(
        state.recordsEntries.every((entry) =>
          String(entry.href).startsWith('#/report/'),
        ),
      ).toBe(true);
      expect(state.recordsEmptyCount).toBe(0);
      expect(state.recordsList, `${row.file} 战绩列表盒`).not.toBeNull();
      expect(state.scrollY).toBe(0);
      expect(state.scrollWidth, `${row.file} 无横向滚动`).toBe(
        state.clientWidth,
      );
      expect(state.clientWidth).toBe(state.viewport.width);
      expect(state.prefersDark).toBe(true);
      expect(state.prefersReducedMotion).toBe(true);
      expect(state.historyValue).toBe(JSON.stringify({ version: 1, entries: EXPECTED_SEEDED_RECORDS }));
      expect(state.seededHistoryText).toBe(state.historyValue);
      expect(sortedEntries(state.bestStorage)).toEqual(
        sortedEntries(EXPECTED_SEEDED_BEST_SCORES),
      );
      for (const [key, value] of Object.entries(EXPECTED_SEEDED_BEST_SCORES)) {
        expect(state.allStorage[key], `${row.file} 预置键 ${key}`).toBe(value);
      }

      expect(state.actions.map((action) => action.testId)).toEqual(
        ACTION_TEST_IDS,
      );
      for (const action of state.actions) {
        expect(action.found, `${row.file} ${action.testId}`).toBe(true);
        expect(action.text.length, `${row.file} ${action.testId} 文案`).toBeGreaterThan(
          0,
        );
        const box = requireBox(action.box, `${row.file} ${action.testId}`);
        expect(box.width).toBeGreaterThan(0);
        expect(box.height, `${row.file} ${action.testId} ≥44px`).toBeGreaterThanOrEqual(
          44,
        );
      }
    }

    for (const phase of ['before', 'after']) {
      for (const viewport of ['1440x1000', '320x640']) {
        const row = rowFor(report, phase, viewport);
        const expectedAssertions =
          phase === 'before' ? BEFORE_ASSERTIONS : AFTER_ASSERTIONS;
        for (const assertionName of expectedAssertions) {
          expect(
            row.assertions,
            `${row.file} 缺少断言 ${assertionName}`,
          ).toContain(assertionName);
        }
        expect(new Set(row.assertions).size).toBe(row.assertions.length);
      }
    }
  });

  it('renders no best-scores section in Before and exactly twelve readable values in After', () => {
    const report = readReport();
    for (const shot of SHOTS.filter((candidate) => candidate.phase === 'before')) {
      const row = rowFor(report, 'before', shot.viewport);
      const state = row.state;
      expect(state.bestSectionCount).toBe(0);
      expect(state.bestSection).toBeNull();
      expect(state.bestTitle).toBe('');
      expect(state.bodyText).not.toContain('本机最高分');
      expect(state.bestValues).toHaveLength(12);
      for (const value of state.bestValues) {
        expect(value.found).toBe(false);
        expect(value.visible).toBe(false);
        expect(value.box).toBeNull();
        expect(value.value).toBe('');
      }
    }

    for (const shot of SHOTS.filter((candidate) => candidate.phase === 'after')) {
      const row = rowFor(report, 'after', shot.viewport);
      const state = row.state;
      const viewport = { width: shot.width, height: shot.height };
      expect(state.bestSectionCount).toBe(1);
      expect(state.bestTitle).toBe('本机最高分');
      expect(state.bestValues).toHaveLength(12);
      const sectionBox = requireBox(state.bestSection, `${row.file} 最高分区`);
      expect(insideViewport(sectionBox, viewport)).toBe(true);

      const expectedCombinations = GAME_IDS.flatMap((gameId) =>
        DIFFICULTIES.map((difficulty) => `${gameId}:${difficulty}`),
      );
      expect(
        state.bestValues.map((value) => `${value.gameId}:${value.difficulty}`),
      ).toEqual(expectedCombinations);

      const boxes: Box[] = [];
      for (const value of state.bestValues) {
        expect(value.found, `${row.file} ${value.testId}`).toBe(true);
        expect(value.visible, `${row.file} ${value.testId} 可见`).toBe(true);
        expect(value.value, `${row.file} ${value.testId} 的值`).toBe(
          EXPECTED_BEST_SCORES[value.gameId]?.[value.difficulty],
        );
        expect(value.expected).toBe(value.value);
        expect(value.gameTitle, `${row.file} ${value.testId} 中文游戏名`).toBe(
          GAME_TITLES[value.gameId],
        );
        expect(value.tierLabel, `${row.file} ${value.testId} 中文难度`).toBe(
          DIFFICULTY_LABELS[value.difficulty],
        );
        const box = requireBox(value.box, `${row.file} ${value.testId}`);
        expect(box.width).toBeGreaterThan(0);
        expect(box.height).toBeGreaterThan(0);
        expect(
          insideRect(box, sectionBox),
          `${row.file} ${value.testId} 位于最高分区内`,
        ).toBe(true);
        expect(
          insideViewport(box, viewport),
          `${row.file} ${value.testId} 位于视口内`,
        ).toBe(true);
        boxes.push(box);
      }
      for (const [index, left] of boxes.entries()) {
        for (const right of boxes.slice(index + 1)) {
          expect(
            rectsOverlap(left, right),
            `${row.file} 最高分读数不得重叠`,
          ).toBe(false);
        }
      }

      const actionsBox = requireBox(
        state.actionsContainer,
        `${row.file} 动作容器`,
      );
      expect(rectsOverlap(sectionBox, actionsBox)).toBe(false);
      for (const action of state.actions) {
        const box = requireBox(action.box, `${row.file} ${action.testId}`);
        expect(
          rectsOverlap(sectionBox, box),
          `${row.file} 最高分区不与 ${action.testId} 重叠`,
        ).toBe(false);
        expect(
          insideViewport(box, viewport),
          `${row.file} ${action.testId} 位于视口内`,
        ).toBe(true);
      }
      const listBox = requireBox(state.recordsList, `${row.file} 战绩列表`);
      expect(
        rectsOverlap(sectionBox, listBox),
        `${row.file} 最高分区不与战绩列表重叠`,
      ).toBe(false);
      expect(
        sectionBox.y + sectionBox.height,
        `${row.file} 最高分区底部`,
      ).toBeLessThanOrEqual(listBox.y + 0.5);
    }
  });

  it('keeps the 320x640 After geometry within the accepted contract', () => {
    const report = readReport();
    const row = rowFor(report, 'after', '320x640');
    const state = row.state;
    expect(state.scrollWidth).toBe(320);
    expect(state.clientWidth).toBe(320);
    expect(state.bestSectionCount).toBe(1);
    const sectionBox = requireBox(state.bestSection, 'after 320x640 最高分区');
    expect(sectionBox.y).toBeGreaterThanOrEqual(0);
    expect(sectionBox.bottom).toBeLessThanOrEqual(640);
    expect(state.bestValues).toHaveLength(12);
    expect(
      state.bestValues.every((value) =>
        insideViewport(requireBox(value.box, value.testId), {
          width: 320,
          height: 640,
        }),
      ),
    ).toBe(true);
    for (const action of state.actions) {
      const box = requireBox(action.box, action.testId);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(insideViewport(box, { width: 320, height: 640 })).toBe(true);
    }
    const listBox = requireBox(state.recordsList, 'after 320x640 战绩列表');
    expect(rectsOverlap(sectionBox, listBox)).toBe(false);
    expect(listBox.y).toBeGreaterThanOrEqual(sectionBox.bottom - 0.5);
  });
});

describe('evidence/plan-1316-records provenance and environment', () => {
  it('pins both product commits, manifests, digests and file counts', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe(
      'c304abcd9914dae5b18b99178b43da2b229076b7',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      'ac1cc989767dbf79995e47720eb6e6388126989b',
    );
    expect(BEFORE_PRODUCT_SHORT).toBe('c304abcd');
    expect(AFTER_PRODUCT_SHORT).toBe('ac1cc989');
    expect(BEFORE_FILE_COUNT).toBe(156);
    expect(AFTER_FILE_COUNT).toBe(157);
    expect(BEFORE_PRODUCT_TREE_SHA256).toBe(
      '4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).toBe(
      'd2bd77b9928781b15b10576fd3932bb4777f579369786a2081737a59fa52aa6b',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).not.toBe(BEFORE_PRODUCT_TREE_SHA256);

    const beforeManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'before-product-tree.json'),
      {
        expectedCommit: BEFORE_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1316-records/before-product-tree.json',
      },
    );
    const afterManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'after-product-tree.json'),
      {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: AFTER_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1316-records/after-product-tree.json',
      },
    );
    expect(beforeManifest.fileCount).toBe(BEFORE_FILE_COUNT);
    expect(afterManifest.fileCount).toBe(AFTER_FILE_COUNT);
    expect(Object.keys(beforeManifest.files)).toHaveLength(BEFORE_FILE_COUNT);
    expect(Object.keys(afterManifest.files)).toHaveLength(AFTER_FILE_COUNT);
    expect(digestProductTreeFiles(beforeManifest.files)).toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(digestProductTreeFiles(afterManifest.files)).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(PRODUCT_TREE_ROOTS).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);

    const isProductPath = (path: string): boolean =>
      PRODUCT_TREE_ROOTS.some(
        (root) => path === root || path.startsWith(`${root}/`),
      );
    const beforePaths = Object.keys(beforeManifest.files);
    const afterPaths = Object.keys(afterManifest.files);
    expect(beforePaths.every(isProductPath)).toBe(true);
    expect(afterPaths.every(isProductPath)).toBe(true);
    expect(beforePaths.some((path) => path.includes('.test.'))).toBe(false);
    expect(afterPaths.some((path) => path.includes('.test.'))).toBe(false);
    expect(beforeManifest.files['src/share/best-scores.ts']).toBeUndefined();
    expect(afterManifest.files['src/share/best-scores.ts']).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(beforeManifest.files['src/app/records-page.ts']).not.toBe(
      afterManifest.files['src/app/records-page.ts'],
    );
    expect(beforeManifest.files['src/app/records-page.css']).not.toBe(
      afterManifest.files['src/app/records-page.css'],
    );
  });

  it('records the exact provenance, scenario and fixed container environment in the report', () => {
    const report = readReport();
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1316);
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(
      'Records page local best-scores section Before / After',
    );
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(report.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
      },
      productTreeRoots: PRODUCT_TREE_ROOTS,
    });
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-1316-records-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.scenario).toMatchObject({
      page: '#/records',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      deviceScaleFactor: 1,
      screenshot: 'viewport, stable frames',
      viewports: [
        { name: '1440x1000', width: 1440, height: 1000 },
        { name: '320x640', width: 320, height: 640 },
      ],
    });
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: FIXED_IMAGE_DIGEST,
      browserVersion: FIXED_BROWSER_VERSION,
      engine: 'chromium',
    });
  });
});

describe('evidence/plan-1316-records README and docs source index', () => {
  it('documents every PNG hash and the non-mockup capture provenance', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      FIXED_IMAGE_DIGEST,
      CAPTURE_COMMAND,
      'npm run deps:worktree',
      '不是 mockup',
      '真实 Chromium',
      '1440×1000',
      '320×640',
      '44px',
      'tests/unit/evidence-plan-1316.test.ts',
      'git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1316-records-before',
      'git archive ac1cc989767dbf79995e47720eb6e6388126989b | tar -x -C .plan/plan-1316-records-after',
    ]) {
      expect(readme, `README 缺少「${marker}」`).toContain(marker);
    }
    for (const shot of SHOTS) {
      expect(readme, `README 缺少 ${shot.file}`).toContain(shot.file);
      expect(readme, `README 缺少 ${shot.file} 的图片链接`).toContain(
        `](./${shot.file})`,
      );
      const row = readmeRow(readme, shot.file);
      expect(row, `README ${shot.file} 阶段`).toContain(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      expect(row, `README ${shot.file} 尺寸`).toContain(
        `${shot.width}×${shot.height}`,
      );
      expect(row, `README ${shot.file} 字节数`).toContain(String(shot.bytes));
      expect(row, `README ${shot.file} sha256`).toContain(shot.sha256);
    }
    for (const target of localLinks(readme)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(
        readme
          .split('\n')
          .some(
            (line) =>
              line.includes('![') && line.includes(`](./${shot.file})`),
          ),
        `README 缺少 ${shot.file} 的图片嵌入`,
      ).toBe(true);
    }
  });

  it('indexes the evidence lane from docs/screenshots/README.md without adding PNG rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const indexSection = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(indexSection).toContain(
      '[`evidence/plan-1316-records/`](../../evidence/plan-1316-records/README.md)',
    );
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      CAPTURE_COMMAND,
      'before-product-tree.json',
      'after-product-tree.json',
      '1440×1000',
      '320×640',
      '不是 mockup',
      'tests/unit/evidence-plan-1316.test.ts',
    ]) {
      expect(indexSection, `docs 索引缺少「${marker}」`).toContain(marker);
    }
    expect(indexSection, 'docs 索引缺少 Before 归档展开命令').toContain(
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1316-records-before`,
    );
    expect(indexSection, 'docs 索引缺少 After 归档展开命令').toContain(
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1316-records-after`,
    );
    for (const historical of [
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(
        indexSection,
        `docs 索引不能把历史提交 ${historical} 写成 git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(
        indexSection,
        `docs 索引不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit ${historical}`);
    }
    const docsPins = extractEvidenceReproPins(indexSection);
    expect(docsPins.map((pin) => pin.commit), 'docs 索引的 git archive pin').toEqual(
      [BEFORE_PRODUCT_COMMIT, AFTER_PRODUCT_COMMIT],
    );
    const docsPinSummary = assertEvidenceReproPinsReachable(docsPins, {
      root: ROOT,
    });
    expect(
      docsPinSummary.checked.length + docsPinSummary.skipped.length,
    ).toBe(docsPins.length);
    for (const verdict of docsPinSummary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    for (const shot of SHOTS) {
      expect(indexSection, `docs 索引缺少 ${shot.file}`).toContain(shot.file);
      expect(indexSection, `docs 索引缺少 ${shot.file} sha256`).toContain(
        shot.sha256,
      );
      expect(
        existsSync(join(DOCS_SCREENSHOTS_DIR, shot.file)),
        `${shot.file} 不得复制进 docs/screenshots`,
      ).toBe(false);
    }
    expect(
      readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
        file.includes('plan-1316'),
      ),
      'docs/screenshots 不能新增 plan-1316 文件',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_SCREENSHOTS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能登记 plan-1316 证据`).not.toContain(
        'plan-1316',
      );
      for (const shot of SHOTS) {
        expect(text, `${manifest} 不能登记 ${shot.file}`).not.toContain(
          shot.file,
        );
      }
    }
    expect(indexSection.split('\n').filter((line) => line.startsWith('|'))).toEqual(
      [],
    );
    expect(indexSection).not.toContain('![');
    for (const target of localLinks(indexSection)) {
      expect(
        existsSync(resolve(DOCS_SCREENSHOTS_DIR, target)),
        `docs 索引相对链接不存在：${target}`,
      ).toBe(true);
    }
    const evidenceReadme = readFileSync(
      resolve(
        DOCS_SCREENSHOTS_DIR,
        '../../evidence/plan-1316-records/README.md',
      ),
      'utf8',
    );
    expect(evidenceReadme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(AFTER_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(CAPTURE_COMMAND);
  });
});

describe('evidence/plan-1316-records README reproduction pins', () => {
  it('keeps every README git archive pin reachable from origin/main', () => {
    const pins = extractEvidenceReproPins(readFileSync(README_PATH, 'utf8'));
    expect(pins.map((pin) => pin.commit).sort()).toEqual(
      [BEFORE_PRODUCT_COMMIT, AFTER_PRODUCT_COMMIT].sort(),
    );
    expect(readFileSync(README_PATH, 'utf8')).not.toContain(
      `git archive ${HISTORICAL_AFTER_PRODUCT_COMMIT}`,
    );
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  });

  it.skipIf(
    !archiveIsLocal(BEFORE_PRODUCT_COMMIT) ||
      !archiveIsLocal(AFTER_PRODUCT_COMMIT),
  )(
    'digests the pinned archives against the recorded Before and After manifests',
    () => {
      for (const [lane, commit, expected, expectedFiles] of [
        [
          'before',
          BEFORE_PRODUCT_COMMIT,
          BEFORE_PRODUCT_TREE_SHA256,
          BEFORE_FILE_COUNT,
        ],
        [
          'after',
          AFTER_PRODUCT_COMMIT,
          AFTER_PRODUCT_TREE_SHA256,
          AFTER_FILE_COUNT,
        ],
      ] as const) {
        const root = temporaryDirectory(`plan-1316-${lane}-archive-`);
        const extracted = spawnSync(
          'sh',
          ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        const tree = computeProductTreeDigest(root);
        expect(tree.sha256, lane).toBe(expected);
        expect(Object.keys(tree.files), `${lane} file count`).toHaveLength(
          expectedFiles,
        );
      }
    },
    180_000,
  );
});

describe('evidence/plan-1316-records capture script guards', () => {
  it('declares the desktop capture target before any tree preparation or build', () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH, '--print-capture-targets'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(result.error, 'capture preflight must exit promptly').toBeUndefined();
    expect(result.status, 'capture preflight status').toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: 4560,
    });
  });

  it('keeps provenance and phase-marker guards ahead of the builds', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    const declaration = source.indexOf(
      'isPrintCaptureTargetsRequested(process.argv.slice(2))',
    );
    const prepareBefore = source.indexOf("prepareRoot(beforeRoot, 'before')");
    const prepareAfter = source.indexOf("prepareRoot(afterRoot, 'after')");
    const buildBefore = source.indexOf('buildTree(beforeRoot');
    const buildAfter = source.indexOf('buildTree(afterRoot');

    expect(declaration).toBeGreaterThanOrEqual(0);
    expect(prepareBefore).toBeGreaterThanOrEqual(0);
    expect(prepareAfter).toBeGreaterThanOrEqual(0);
    expect(buildBefore).toBeGreaterThanOrEqual(0);
    expect(buildAfter).toBeGreaterThanOrEqual(0);
    expect(declaration).toBeLessThan(prepareBefore);
    expect(prepareBefore).toBeLessThan(buildBefore);
    expect(prepareAfter).toBeLessThan(buildAfter);
    expect(buildBefore).toBeLessThan(buildAfter);
    expect(source.indexOf('assertProductTrees(')).toBeGreaterThanOrEqual(0);
    expect(source.indexOf('assertPhaseMarkers(root, phase)')).toBeGreaterThanOrEqual(
      0,
    );
    expect(source).toContain('computeProductTreeDigest(root)');
    expect(source).toContain("launchCaptureBrowser('chromium')");
    expect(source).toContain('createHash(\'sha256\')');
    expect(source).toContain('renameSync(temp, target)');
    expect(source).toContain("storage-not-rewritten");
    expect(source).toContain("best-values-12");
    expect(source).toContain("best-section-not-overlapping-actions");
    expect(source).toContain("cta-touch-targets-44");
    expect(source).not.toContain('page.setContent');
    expect(source).not.toContain('data:image/png');
  });
});

describe('evidence/plan-1316-records provenance and phase-marker behavior', () => {
  it('reports both lanes when both product trees drift', () => {
    let message = '';
    try {
      assertProductTrees({
        beforeRoot: '/fixture-before',
        afterRoot: '/fixture-after',
        beforeActual: {
          sha256: '0'.repeat(64),
          files: { 'index.html': '1'.repeat(64) },
        },
        afterActual: {
          sha256: '2'.repeat(64),
          files: { 'index.html': '3'.repeat(64) },
        },
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('Product tree provenance failed for 2 lane(s)');
    expect(message).toContain('the pinned #1316 Before product tree');
    expect(message).toContain('the pinned #1316 After product tree');
  });

  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const before = makePhaseFixture({
      page: 'export {};\n',
      css: 'body {}\n',
      bestScores: false,
    });
    expect(() => assertPhaseMarkers(before, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(before, 'after')).toThrow(
      /is missing src\/share\/best-scores\.ts/,
    );

    const beforeWithBest = makePhaseFixture({
      page: 'export {};\n',
      css: 'body {}\n',
      bestScores: true,
    });
    expect(() => assertPhaseMarkers(beforeWithBest, 'before')).toThrow(
      /best-scores\.ts should not exist/,
    );

    const beforeWithPageMarker = makePhaseFixture({
      page: 'const marker = "records-best";\n',
      css: 'body {}\n',
      bestScores: false,
    });
    expect(() => assertPhaseMarkers(beforeWithPageMarker, 'before')).toThrow(
      /records page already renders the best-scores section/,
    );

    const beforeWithCssMarker = makePhaseFixture({
      page: 'export {};\n',
      css: '.records-page__best {}\n',
      bestScores: false,
    });
    expect(() => assertPhaseMarkers(beforeWithCssMarker, 'before')).toThrow(
      /records CSS already styles the best-scores section/,
    );

    const after = makePhaseFixture({
      page: 'records-best readBestScores 本机最高分\n',
      css: '.records-page__best {}\n@media (max-width: 560px) {}\n',
      bestScores: true,
    });
    expect(() => assertPhaseMarkers(after, 'after')).not.toThrow();

    const afterMissingBest = makePhaseFixture({
      page: 'records-best readBestScores 本机最高分\n',
      css: '.records-page__best {}\n@media (max-width: 560px) {}\n',
      bestScores: false,
    });
    expect(() => assertPhaseMarkers(afterMissingBest, 'after')).toThrow(
      /is missing src\/share\/best-scores\.ts/,
    );

    const afterMissingPageMarker = makePhaseFixture({
      page: 'export {};\n',
      css: '.records-page__best {}\n@media (max-width: 560px) {}\n',
      bestScores: true,
    });
    expect(() => assertPhaseMarkers(afterMissingPageMarker, 'after')).toThrow(
      /records page is missing the best-scores section contract/,
    );

    const afterMissingMedia = makePhaseFixture({
      page: 'records-best readBestScores 本机最高分\n',
      css: '.records-page__best {}\n',
      bestScores: true,
    });
    expect(() => assertPhaseMarkers(afterMissingMedia, 'after')).toThrow(
      /records CSS is missing the best-scores layout/,
    );
    expect(() => assertPhaseMarkers(after, 'sideways')).toThrow(
      /unknown phase/,
    );
  });

  it('exits non-zero from the provenance CLI for drifted and missing trees', () => {
    const driftedRoot = makeDriftedProductTree();
    for (const lane of [
      {
        name: 'before',
        label: 'Before',
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        archive: 'git archive c304abcd',
      },
      {
        name: 'after',
        label: 'After',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        archive: 'git archive ac1cc989',
      },
    ] as const) {
      const result = spawnSync(
        process.execPath,
        [PROVENANCE_PATH, driftedRoot, '--lane', lane.name],
        { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
      );
      expect(result.error, `${lane.name} provenance CLI must exit promptly`).toBeUndefined();
      expect(result.status, `${lane.name} drifted tree status`).toBe(1);
      expect(result.stderr).toContain(
        `the pinned #1316 ${lane.label} product tree`,
      );
      expect(result.stderr).toContain(lane.archive);
      const output = JSON.parse(result.stdout) as {
        readonly root: string;
        readonly commit: string;
        readonly productTreeSha256: string;
        readonly files: Record<string, string>;
      };
      expect(output.root).toBe(driftedRoot);
      expect(output.commit).toBe(lane.commit);
      expect(output.productTreeSha256).not.toBe(lane.sha256);
      expect(output.files).toHaveProperty('index.html');
    }

    const manifestOnly = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, driftedRoot, '--lane', 'after', '--manifest'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(manifestOnly.status).toBe(1);
    const manifestOutput = JSON.parse(manifestOnly.stdout) as Record<
      string,
      unknown
    >;
    expect(manifestOutput).not.toHaveProperty('root');
    expect(manifestOutput.commit).toBe(AFTER_PRODUCT_COMMIT);
    expect(manifestOutput.productTreeSha256).not.toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );

    const missingRoot = join(
      temporaryDirectory('plan-1316-missing-'),
      'absent',
    );
    const missing = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missingRoot, '--lane', 'after'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(missing.error, 'missing provenance CLI must exit promptly').toBeUndefined();
    expect(missing.status, 'missing tree status').toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toContain('is missing "index.html"');
    expect(missing.stderr).toContain('git archive ac1cc989 | tar -x -C');
  });
});
