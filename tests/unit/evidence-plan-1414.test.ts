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
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  unlockedAchievementCount,
  type AchievementProgress,
} from '../../src/share/achievements';
import { nextAchievement } from '../../src/share/achievement-feedback';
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
  digestProductTreeFiles,
} from '../../evidence/plan-1414/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

type Phase = 'before' | 'after';
type ProgressStateId = 'partial' | 'complete';
type ViewportName = '1440x1000' | '320x640';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface BadgeState {
  readonly id: string;
  readonly state: string | null;
  readonly progress: string | null;
  readonly target: string | null;
}

interface NextBadgeState {
  readonly found: boolean;
  readonly visible: boolean;
  readonly box: Box | null;
  readonly inFrame: boolean;
  readonly state: string | null;
  readonly ariaLabel: string;
  readonly kicker: string;
  readonly title: string;
  readonly condition: string;
  readonly remaining: string;
  readonly completeText: string;
  readonly text: string;
  readonly afterSummary: boolean;
  readonly beforeGroups: boolean;
}

interface ProbeState {
  readonly hash: string;
  readonly title: string;
  readonly h1: string;
  readonly pageRootCount: number;
  readonly summaryText: string;
  readonly badgeCount: number;
  readonly badges: readonly BadgeState[];
  readonly nextBadge: NextBadgeState;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly documentWidth: number;
  readonly clientWidth: number;
  readonly documentHeight: number;
  readonly scrollY: number;
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
  readonly allStorage: Readonly<Record<string, string>>;
  readonly untrackedStorageKeys: readonly string[];
  readonly seededProgressText: string;
  readonly storedProgressText: string | null;
  readonly storageWrites: {
    readonly set: readonly string[];
    readonly remove: readonly string[];
    readonly clear: number;
  };
  readonly networkCalls: {
    readonly fetch: number;
    readonly xhr: number;
    readonly websocket: number;
  };
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly progressState: ProgressStateId;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly state: ProbeState;
}

interface ExpectedNext {
  readonly kicker: string;
  readonly title: string;
  readonly condition: string;
  readonly remaining: string;
  readonly completeText: string;
  readonly ariaLabel: string;
}

interface ScenarioState {
  readonly id: ProgressStateId;
  readonly progress: AchievementProgress;
  readonly expectedSummary: string;
  readonly expectedUnlockedIds: readonly string[] | null;
  readonly expectedNextState: 'in-progress' | 'complete';
  readonly expectedNext: ExpectedNext;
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
    readonly route: string;
    readonly hash: string;
    readonly documentTitle: string;
    readonly pageTitle: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
    readonly engine: string;
    readonly screenshot: string;
    readonly viewports: readonly {
      readonly name: ViewportName;
      readonly width: number;
      readonly height: number;
      readonly fullPage: boolean;
    }[];
    readonly progressStorageKey: string;
    readonly nextBadge: {
      readonly testId: string;
      readonly kicker: string;
      readonly completeText: string;
      readonly position: string;
    };
    readonly states: readonly ScenarioState[];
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

interface ExpectedShot {
  readonly file: string;
  readonly phase: Phase;
  readonly progressState: ProgressStateId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1414';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const DOCS_SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_SCREENSHOTS_README_PATH = join(DOCS_SCREENSHOTS_DIR, 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const SOURCE_INDEX_HEADING =
  '## 成就墙「下一枚徽章」Before/After 来源（Issue #1414 / 子任务 3）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_IMAGE_TAG = 'v1.64.1-noble';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const PLATFORM = 'linux/amd64';
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const NEXT_BADGE_KICKER = '下一枚徽章';
const NEXT_BADGE_COMPLETE_TEXT = '18 枚徽章已全部解锁';
const PROGRESS_VIEWPORTS: Readonly<
  Record<ViewportName, { readonly width: number; readonly height: number }>
> = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
};

const SHOTS: readonly ExpectedShot[] = [
  {
    file: 'before-achievements-partial-1440x1000.png',
    phase: 'before',
    progressState: 'partial',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 258433,
    sha256: '12925f5d4bbb4762243f3407787d225b9efd410e14834330df1b44e9ed3b740f',
  },
  {
    file: 'before-achievements-partial-320x640.png',
    phase: 'before',
    progressState: 'partial',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 129082,
    sha256: '9a6f3d2417437309178a92193730f31066e1603e33bb4d7d98dd6c48e1f1c9da',
  },
  {
    file: 'before-achievements-complete-1440x1000.png',
    phase: 'before',
    progressState: 'complete',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 250792,
    sha256: '5832f77838f605271e394d8179ccb54171a8e36ddeec686a4eaba3a3f0870540',
  },
  {
    file: 'before-achievements-complete-320x640.png',
    phase: 'before',
    progressState: 'complete',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 133125,
    sha256: '608472ed92e7b28485758c81df107f1c7782ca65176f037998bd0d45e051dc83',
  },
  {
    file: 'after-achievements-partial-1440x1000.png',
    phase: 'after',
    progressState: 'partial',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 239789,
    sha256: '0fcefd03f37a57e80a0033f185c855d27e3a3d08362512356b2bbbdb1ddc79e2',
  },
  {
    file: 'after-achievements-partial-320x640.png',
    phase: 'after',
    progressState: 'partial',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 113972,
    sha256: 'c44d38d40d3e85326c1470deabee70b66394ebaf53becbaade5fa719837dd3a8',
  },
  {
    file: 'after-achievements-complete-1440x1000.png',
    phase: 'after',
    progressState: 'complete',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 234776,
    sha256: 'e12821efc3857a29d19fc35b4cc38d65ecc9fe47272713917b0c9aac7dd47164',
  },
  {
    file: 'after-achievements-complete-320x640.png',
    phase: 'after',
    progressState: 'complete',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 130490,
    sha256: '3b4cade2157a4ca5fe7d1152c800f5987f6777e7651361be3b6e539f376197dd',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'after-achievements-complete-1440x1000.png',
  'after-achievements-complete-320x640.png',
  'after-achievements-partial-1440x1000.png',
  'after-achievements-partial-320x640.png',
  'after-product-tree.json',
  'before-achievements-complete-1440x1000.png',
  'before-achievements-complete-320x640.png',
  'before-achievements-partial-1440x1000.png',
  'before-achievements-partial-320x640.png',
  'before-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
];

const REPORT = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const README_TEXT = readFileSync(README_PATH, 'utf8');

function rowFor(
  phase: Phase,
  progressState: ProgressStateId,
  viewport: ViewportName,
): CaptureRow {
  const row = REPORT.rows.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.progressState === progressState &&
      candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row ${phase}/${progressState}/${viewport}`);
  }
  return row;
}

function scenarioState(id: ProgressStateId): ScenarioState {
  const state = REPORT.scenario.states.find((candidate) => candidate.id === id);
  if (state === undefined) {
    throw new Error(`missing scenario state ${id}`);
  }
  return state;
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function sortedEntries(
  record: Readonly<Record<string, string>>,
): readonly (readonly [string, string])[] {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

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
        line.startsWith('|') && line.includes(`[\`${file}\`](./${file})`),
    );
  if (row === undefined) {
    throw new Error(`README 缺少 ${file} 的表格行`);
  }
  return row;
}

/** Stage a temporary tree that `assertPhaseMarkers` can load. */
function makePhaseFixture({
  page,
  feedback,
}: {
  readonly page: string;
  readonly feedback: string | null;
}): string {
  const root = temporaryDirectory('plan-1414-phase-');
  mkdirSync(join(root, 'src/app'), { recursive: true });
  writeFileSync(join(root, 'src/app/achievements-page.ts'), page);
  if (feedback !== null) {
    mkdirSync(join(root, 'src/share'), { recursive: true });
    writeFileSync(join(root, 'src/share/achievement-feedback.ts'), feedback);
  }
  return root;
}

function makeDriftedProductTree(): string {
  const root = temporaryDirectory('plan-1414-drift-');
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

describe('evidence/plan-1414 committed file set and PNG bytes', () => {
  it('contains exactly the eight PNGs, README, capture script, report, provenance and manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')).sort(),
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('PNG signatures, IHDR dimensions, byte counts and sha256 match the pinned matrix', () => {
    const seen = new Set<string>();
    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      const bytes = readFileSync(path);
      const size = pngSize(bytes);
      expect(size, `${shot.file} dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(sha256(bytes), `${shot.file} sha256`).toBe(shot.sha256);
      seen.add(shot.sha256);
    }
    expect(seen.size, 'all eight captures must be byte-distinct').toBe(
      SHOTS.length,
    );
  });
});

describe('evidence/plan-1414 provenance manifests', () => {
  it('pins both product-tree commits, aggregates and manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe(
      '9a4d61d5416d86e600fb17d0a9665491eb2cb27c',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      '5e8c8b6bab393ef7e6849293c31301cbe1c3d8d5',
    );
    expect(BEFORE_PRODUCT_SHORT).toBe('9a4d61d5');
    expect(AFTER_PRODUCT_SHORT).toBe('5e8c8b6b');
    for (const lane of [
      {
        phase: 'before',
        file: 'before-product-tree.json',
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        report: REPORT.provenance.before,
      },
      {
        phase: 'after',
        file: 'after-product-tree.json',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        report: REPORT.provenance.after,
      },
    ] as const) {
      const manifest = readProductTreeManifest(
        join(EVIDENCE_DIR, lane.file),
      );
      expect(manifest.commit, `${lane.phase} manifest commit`).toBe(lane.commit);
      expect(manifest.productTreeSha256, `${lane.phase} manifest digest`).toBe(
        lane.sha256,
      );
      expect(manifest.fileCount, `${lane.phase} manifest files`).toBe(
        lane.fileCount,
      );
      expect(Object.keys(manifest.files).length).toBe(lane.fileCount);
      expect(
        digestProductTreeFiles(manifest.files),
        `${lane.phase} aggregate digest`,
      ).toBe(lane.sha256);
      expect(lane.report, `${lane.phase} report provenance`).toEqual({
        commit: lane.commit,
        sha256: lane.sha256,
        fileCount: lane.fileCount,
      });
    }
    expect(REPORT.provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);
    expect(REPORT.afterBuildTree).toEqual({
      root: '.plan/plan-1414-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
  });
});

describe('evidence/plan-1414 capture report', () => {
  it('records the fixed scenario, environment and both progressive states', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe(1414);
    expect(REPORT.subtask).toBe('t3');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(REPORT.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(REPORT.title).toContain('Before / After');
    expect(REPORT.afterBuildTree.root).toBe('.plan/plan-1414-after');

    expect(REPORT.environment).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: PLATFORM,
      imageTag: FIXED_IMAGE_TAG,
      imageDigest: FIXED_IMAGE_DIGEST,
      browserVersion: FIXED_BROWSER_VERSION,
      engine: 'chromium',
    });

    const scenario = REPORT.scenario;
    expect(scenario.route).toBe('#/achievements');
    expect(scenario.hash).toBe('#/achievements');
    expect(scenario.documentTitle).toBe('成就墙 · Playground Arcade');
    expect(scenario.pageTitle).toBe('成就墙');
    expect(scenario.theme).toBe('dark');
    expect(scenario.reducedMotion).toBe('reduce');
    expect(scenario.locale).toBe('zh-CN');
    expect(scenario.timezone).toBe('UTC');
    expect(scenario.deviceScaleFactor).toBe(1);
    expect(scenario.engine).toBe('chromium');
    expect(scenario.progressStorageKey).toBe(PROGRESS_STORAGE_KEY);
    expect(scenario.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
      { name: '320x640', width: 320, height: 640, fullPage: false },
    ]);
    expect(scenario.nextBadge).toEqual({
      testId: 'achievement-next',
      kicker: NEXT_BADGE_KICKER,
      completeText: NEXT_BADGE_COMPLETE_TEXT,
      position: 'between achievements-summary and achievements-page__groups',
    });
    expect(scenario.states.map((state) => state.id)).toEqual([
      'partial',
      'complete',
    ]);
    expect(ACHIEVEMENT_TOTAL).toBe(18);
  });

  it('derives both state expectations from the shared achievements contract', () => {
    const partial = scenarioState('partial');
    const complete = scenarioState('complete');

    expect(partial.progress).toEqual({
      version: ACHIEVEMENT_PROGRESS_VERSION,
      plays: {
        snake: 9,
        tetris: 1,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 2,
    });
    expect(complete.progress).toEqual({
      version: ACHIEVEMENT_PROGRESS_VERSION,
      plays: {
        snake: 10,
        tetris: 10,
        '2048': 10,
        breakout: 10,
        minesweeper: 10,
        'zhen-sha': 10,
      },
      dailyDays: 30,
    });

    for (const state of [partial, complete]) {
      const evaluations = evaluateAchievements(state.progress);
      const unlocked = evaluations
        .filter((evaluation) => evaluation.unlocked)
        .map((evaluation) => evaluation.id);
      const count = unlockedAchievementCount(state.progress);
      expect(evaluations, `${state.id} catalogue coverage`).toHaveLength(
        ACHIEVEMENT_CATALOG.length,
      );
      expect(state.expectedSummary).toBe(`已解锁 ${count} / 18`);
      if (state.expectedUnlockedIds === null) {
        expect(unlocked).toHaveLength(ACHIEVEMENT_TOTAL);
      } else {
        expect(state.expectedUnlockedIds).toEqual(unlocked);
      }
    }

    const partialNext = nextAchievement(partial.progress);
    expect(partial.expectedNextState).toBe('in-progress');
    expect(partialNext).not.toBeNull();
    expect(partialNext?.definition.id).toBe('snake.ten');
    expect(partialNext?.definition.title).toBe(partial.expectedNext.title);
    expect(partialNext?.definition.condition).toBe(
      partial.expectedNext.condition,
    );
    expect(partialNext?.remaining).toBe(1);
    expect(partialNext?.unit).toBe('rounds');
    expect(partial.expectedNext).toEqual({
      kicker: '下一枚徽章',
      title: '贪食蛇·十局',
      condition: '在「贪食蛇」完成 10 局',
      remaining: '还差 1 局',
      completeText: '',
      ariaLabel: '下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局',
    });

    expect(nextAchievement(complete.progress)).toBeNull();
    expect(complete.expectedNextState).toBe('complete');
    expect(complete.expectedNext).toEqual({
      kicker: '下一枚徽章',
      title: '',
      condition: '',
      remaining: '',
      completeText: '18 枚徽章已全部解锁',
      ariaLabel: '18 枚徽章已全部解锁',
    });
  });

  it('has exactly eight rows covering every phase, state and viewport', () => {
    expect(REPORT.rows).toHaveLength(SHOTS.length);
    expect(
      REPORT.rows.map((row) => row.file).sort(),
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
    for (const shot of SHOTS) {
      const row = rowFor(shot.phase, shot.progressState, shot.viewport);
      expect(row.file).toBe(shot.file);
      expect(row.fullPage).toBe(false);
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.assertions).toContain('png-matches-viewport');
      expect(row.assertions).toContain('no-console-or-page-errors');
      expect(row.assertions).toContain('read-only-storage');
      expect(row.assertions).toContain('no-network-calls');
    }
  });

  it('records the Before wall without a next-badge element in either state', () => {
    for (const progressState of ['partial', 'complete'] as const) {
      for (const viewport of Object.keys(PROGRESS_VIEWPORTS) as ViewportName[]) {
        const row = rowFor('before', progressState, viewport);
        const expectedState = scenarioState(progressState);
        expect(row.assertions).toContain('next-badge-absent');
        expect(row.assertions).not.toContain('next-badge-present');
        expect(row.state.nextBadge).toMatchObject({
          found: false,
          visible: false,
          box: null,
          inFrame: false,
          state: null,
          ariaLabel: '',
          kicker: '',
          title: '',
          condition: '',
          remaining: '',
          completeText: '',
          text: '',
          afterSummary: false,
          beforeGroups: false,
        });
        expect(row.state.summaryText).toBe(expectedState.expectedSummary);
        expect(row.assertions).not.toContain('next-badge-state');
      }
    }
  });

  it('records the After next-badge block in frame between summary and groups', () => {
    for (const progressState of ['partial', 'complete'] as const) {
      const scenario = scenarioState(progressState);
      for (const viewport of Object.keys(PROGRESS_VIEWPORTS) as ViewportName[]) {
        const row = rowFor('after', progressState, viewport);
        const dimensions = PROGRESS_VIEWPORTS[viewport];
        const next = row.state.nextBadge;
        expect(row.assertions).toContain('next-badge-present');
        expect(row.assertions).not.toContain('next-badge-absent');
        for (const name of [
          'next-badge-position',
          'next-badge-in-frame',
          'next-badge-state',
          'next-badge-text',
          'next-badge-accessible-name',
        ]) {
          expect(row.assertions, `${row.file} ${name}`).toContain(name);
        }
        expect(next.found).toBe(true);
        expect(next.visible).toBe(true);
        expect(next.inFrame).toBe(true);
        expect(next.afterSummary).toBe(true);
        expect(next.beforeGroups).toBe(true);
        expect(next.state).toBe(scenario.expectedNextState);
        expect(next.ariaLabel).toBe(scenario.expectedNext.ariaLabel);
        expect(next.kicker).toBe(scenario.expectedNext.kicker);
        expect(next.title).toBe(scenario.expectedNext.title);
        expect(next.condition).toBe(scenario.expectedNext.condition);
        expect(next.remaining).toBe(scenario.expectedNext.remaining);
        expect(next.completeText).toBe(scenario.expectedNext.completeText);
        expect(next.box).not.toBeNull();
        const box = next.box as Box;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(dimensions.width);
        expect(box.bottom).toBeLessThanOrEqual(dimensions.height);
        expect(box.width).toBeGreaterThan(0);
        expect(box.height).toBeGreaterThan(0);
        if (progressState === 'complete') {
          expect(row.assertions).toContain('next-badge-complete-text');
          expect(next.text).toContain(NEXT_BADGE_COMPLETE_TEXT);
          expect(next.text).not.toContain('还差');
        } else {
          expect(row.assertions).not.toContain('next-badge-complete-text');
          expect(next.text).toContain('贪食蛇·十局');
          expect(next.text).toContain('还差 1 局');
        }
      }
    }
  });

  it('records shared 18-badge evaluation, read-only storage and network probes for every row', () => {
    for (const row of REPORT.rows) {
      const scenario = scenarioState(row.progressState);
      const dimensions = PROGRESS_VIEWPORTS[row.viewport];
      const expectedProgress = scenario.progress;
      const seededText = JSON.stringify(expectedProgress);
      const evaluations = evaluateAchievements(expectedProgress);

      expect(row.state.hash).toBe('#/achievements');
      expect(row.state.title).toBe('成就墙 · Playground Arcade');
      expect(row.state.h1).toBe('成就墙');
      expect(row.state.pageRootCount).toBe(1);
      expect(row.state.summaryText).toBe(scenario.expectedSummary);
      expect(row.state.badgeCount).toBe(18);
      expect(row.state.badges).toEqual(
        evaluations.map((evaluation) => ({
          id: evaluation.id,
          state: evaluation.unlocked ? 'unlocked' : 'locked',
          progress: String(evaluation.progress),
          target: String(evaluation.target),
        })),
      );
      expect(row.state.viewport).toEqual(dimensions);
      expect(row.state.clientWidth).toBe(dimensions.width);
      expect(row.state.documentWidth).toBe(dimensions.width);
      expect(row.state.scrollY).toBe(0);
      expect(row.state.prefersDark).toBe(true);
      expect(row.state.prefersReducedMotion).toBe(true);
      expect(row.state.locale).toBe('zh-CN');
      expect(row.state.timezone).toBe('UTC');
      expect(row.state.seededProgressText).toBe(seededText);
      expect(row.state.storedProgressText).toBe(seededText);
      expect(sortedEntries(row.state.allStorage)).toEqual([
        [PROGRESS_STORAGE_KEY, seededText],
      ]);
      expect(row.state.untrackedStorageKeys).toEqual([]);
      expect(row.state.storageWrites).toEqual({
        set: [],
        remove: [],
        clear: 0,
      });
      expect(row.state.networkCalls).toEqual({
        fetch: 0,
        xhr: 0,
        websocket: 0,
      });
      for (const name of [
        'achievements-route',
        'page-document-title',
        'page-heading-h1',
        'page-root-mounted',
        'achievements-summary',
        'badges-eighteen',
        'badges-well-formed',
        'viewport-matches',
        'dark-reduced-motion',
        'locale-timezone',
        'scroll-at-top',
        'no-horizontal-scroll',
      ]) {
        expect(row.assertions, `${row.file} ${name}`).toContain(name);
      }
      if (scenario.expectedUnlockedIds === null) {
        expect(row.assertions).toContain('badges-all-unlocked');
      } else {
        expect(row.assertions).toContain('badges-expected-unlocked');
      }
    }
  });
});

describe('evidence/plan-1414 README and docs source index', () => {
  it('documents every PNG hash, commit and the non-mockup capture provenance', () => {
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
      'achievement-next',
      PROGRESS_STORAGE_KEY,
      '贪食蛇·十局',
      '还差 1 局',
      '18 枚徽章已全部解锁',
      'tests/unit/evidence-plan-1414.test.ts',
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1414-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1414-after`,
    ]) {
      expect(README_TEXT, `README 缺少「${marker}」`).toContain(marker);
    }
    for (const shot of SHOTS) {
      expect(README_TEXT, `README 缺少 ${shot.file}`).toContain(shot.file);
      expect(README_TEXT, `README 缺少 ${shot.file} 的图片链接`).toContain(
        `](./${shot.file})`,
      );
      const row = readmeRow(README_TEXT, shot.file);
      expect(row, `README ${shot.file} 阶段`).toContain(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      expect(row, `README ${shot.file} 进度状态`).toContain(
        shot.progressState === 'partial' ? '部分进度' : '全解锁',
      );
      expect(row, `README ${shot.file} 尺寸`).toContain(
        `${shot.width}×${shot.height}`,
      );
      expect(row, `README ${shot.file} 字节数`).toContain(String(shot.bytes));
      expect(row, `README ${shot.file} sha256`).toContain(shot.sha256);
      expect(
        README_TEXT
          .split('\n')
          .some(
            (line) =>
              line.includes('![') && line.includes(`](./${shot.file})`),
          ),
        `README 缺少 ${shot.file} 的图片嵌入`,
      ).toBe(true);
    }
    for (const target of localLinks(README_TEXT)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
  });

  it('indexes evidence/plan-1414 from docs/screenshots/README.md without copying PNGs or adding rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const indexSection = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(indexSection).toContain(
      '[`evidence/plan-1414/`](../../evidence/plan-1414/README.md)',
    );
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      CAPTURE_COMMAND,
      'before-product-tree.json',
      'after-product-tree.json',
      '1440×1000',
      '320×640',
      '不是 mockup',
      '仍可从两棵固定归档重采，不是冻结',
      'data-testid="achievement-next"',
      '贪食蛇·十局',
      '还差 1 局',
      '18 枚徽章已全部解锁',
      'tests/unit/evidence-plan-1414.test.ts',
    ]) {
      expect(indexSection, `docs 索引缺少「${marker}」`).toContain(marker);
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
        file.includes('plan-1414'),
      ),
      'docs/screenshots 不能新增 plan-1414 文件',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_SCREENSHOTS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能登记 plan-1414 证据`).not.toContain(
        'plan-1414',
      );
      for (const shot of SHOTS) {
        expect(text, `${manifest} 不能登记 ${shot.file}`).not.toContain(
          shot.file,
        );
      }
    }
    expect(
      indexSection.split('\n').filter((line) => line.startsWith('|')),
    ).toEqual([]);
    expect(indexSection).not.toContain('![');
    for (const target of localLinks(indexSection)) {
      expect(
        existsSync(resolve(DOCS_SCREENSHOTS_DIR, target)),
        `docs 索引相对链接不存在：${target}`,
      ).toBe(true);
    }
    const evidenceReadme = readFileSync(
      resolve(DOCS_SCREENSHOTS_DIR, '../../evidence/plan-1414/README.md'),
      'utf8',
    );
    expect(evidenceReadme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(AFTER_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(CAPTURE_COMMAND);
  });
});

describe('evidence/plan-1414 stage-marker and provenance guards', () => {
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
    expect(message).toContain('the pinned #1414 Before product tree');
    expect(message).toContain('the pinned #1414 After product tree');
  });

  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const beforePage =
      "section.setAttribute('data-testid', 'achievements-page');\n" +
      'const summary = \'<p data-testid="achievements-summary">已解锁</p>\';\n' +
      'const catalogue = ACHIEVEMENT_CATALOG;\n';
    const before = makePhaseFixture({ page: beforePage, feedback: null });
    expect(() => assertPhaseMarkers(before, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(before, 'after')).toThrow(
      /is missing src\/share\/achievement-feedback\.ts/,
    );

    const beforeWithFeedback = makePhaseFixture({
      page: beforePage,
      feedback: 'export function nextAchievement() {}\n',
    });
    expect(() => assertPhaseMarkers(beforeWithFeedback, 'before')).toThrow(
      /achievement-feedback\.ts should not exist/,
    );

    for (const marker of [
      'achievement-next',
      'nextAchievement',
      'achievements-page__next',
      '18 枚徽章已全部解锁',
      '还差',
    ]) {
      const beforeWithNext = makePhaseFixture({
        page: `${beforePage}\n// ${marker}\n`,
        feedback: null,
      });
      expect(() => assertPhaseMarkers(beforeWithNext, 'before')).toThrow(
        /already contains the next-badge marker/,
      );
    }

    const beforeMissingSummary = makePhaseFixture({
      page: "section.setAttribute('data-testid', 'achievements-page');\n",
      feedback: null,
    });
    expect(() => assertPhaseMarkers(beforeMissingSummary, 'before')).toThrow(
      /missing the baseline wall markers/,
    );

    const afterPage =
      beforePage +
      'export const next = nextAchievement;\n' +
      'const nextHtml = \'<section data-testid="achievement-next" data-state="in-progress" class="achievements-page__next"></section>\';\n' +
      'const completeHtml = \'<section data-testid="achievement-next" data-state="complete">18 枚徽章已全部解锁</section>\';\n' +
      'const remaining = "还差";\n';
    const afterFeedback =
      'export function nextAchievement() {}\nexport function achievementUnit() {}\n';
    const after = makePhaseFixture({
      page: afterPage,
      feedback: afterFeedback,
    });
    expect(() => assertPhaseMarkers(after, 'after')).not.toThrow();

    const afterMissingFeedback = makePhaseFixture({
      page: afterPage,
      feedback: null,
    });
    expect(() => assertPhaseMarkers(afterMissingFeedback, 'after')).toThrow(
      /is missing src\/share\/achievement-feedback\.ts/,
    );

    const afterMissingContract = makePhaseFixture({
      page: afterPage,
      feedback: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(afterMissingContract, 'after')).toThrow(
      /is missing the shared next-achievement contract/,
    );

    for (const marker of [
      'data-testid="achievement-next"',
      'data-state="in-progress"',
      'data-state="complete"',
      'achievements-page__next',
      '18 枚徽章已全部解锁',
      '还差',
    ]) {
      const afterMissingMarker = makePhaseFixture({
        page: afterPage.replaceAll(marker, 'MISSING'),
        feedback: afterFeedback,
      });
      expect(() => assertPhaseMarkers(afterMissingMarker, 'after')).toThrow(
        /missing the next-badge marker/,
      );
    }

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
        archive: 'git archive 9a4d61d5',
      },
      {
        name: 'after',
        label: 'After',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        archive: 'git archive 5e8c8b6b',
      },
    ] as const) {
      const result = spawnSync(
        process.execPath,
        [PROVENANCE_PATH, driftedRoot, '--lane', lane.name],
        { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
      );
      expect(
        result.error,
        `${lane.name} provenance CLI must exit promptly`,
      ).toBeUndefined();
      expect(result.status, `${lane.name} drifted tree status`).toBe(1);
      expect(result.stderr).toContain(
        `the pinned #1414 ${lane.label} product tree`,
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
      temporaryDirectory('plan-1414-missing-'),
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
    expect(missing.stderr).toContain('git archive 5e8c8b6b | tar -x -C');
  });
});

describe('evidence/plan-1414 capture script guards', () => {
  it('declares only the desktop target and the fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    const declaration = JSON.parse(result.stdout) as {
      readonly script: string;
      readonly targets: readonly string[];
      readonly previewPort: number;
    };
    expect(declaration.script).toBe(SCRIPT_NAME);
    expect(declaration.targets).toEqual(['desktop']);
    expect(declaration.previewPort).toBe(4600);
  });

  it('builds fixed archives through the container entry and never mocks the page', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    for (const marker of [
      "const BEFORE_ROOT = '.plan/plan-1414-before';",
      "const AFTER_ROOT = '.plan/plan-1414-after';",
      "const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';",
      'data-testid="achievement-next"',
      'achievement-feedback',
      'assertPhaseMarkers',
      'assertProductTrees',
      'vite',
      'preview',
      'fullPage: false',
    ]) {
      expect(source, `capture.mjs 缺少「${marker}」`).toContain(marker);
    }
    expect(source).not.toContain('page.setContent');
    expect(source).not.toContain('data:image/png');
  });
});
