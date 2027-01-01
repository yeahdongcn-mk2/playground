import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2416/`, the Before / After
 * evidence for Issue #2416 task t1 (PR #2415 budget docs, baseline bytes and
 * records / achievements large / xlarge evidence).
 *
 * Before is the main baseline `944fe30e` (settings.textScale mirrors onto the
 * root but the records and achievements pages have no adaptation rules). After
 * is PR #2415 branch commit `15640a04`, whose product tree contains the scoped
 * `#2398` page rules introduced by its parent `471e6496`; `15640a04` itself
 * syncs the budget docs and score baseline bytes. Both fixed product trees were
 * built and captured in the fixed Playwright container at `1440x1000` and
 * `320x640` under large and xlarge body text with the same seeded local
 * history, best scores and achievement progress. Each page has a top scene and
 * a scrolled content scene so the adapted records list and badge grid are
 * visible in the evidence. This suite never launches a browser, builds a tree
 * or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2416';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-2416/capture.mjs';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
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
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

const EXPECTED_BEST: Readonly<Record<string, string>> = {
  'records-best-snake-easy': '12345',
  'records-best-snake-normal': '98765',
  'records-best-snake-hard': '123456789',
  'records-best-tetris-easy': '120',
  'records-best-tetris-normal': '9876',
  'records-best-tetris-hard': '12345678',
  'records-best-2048-easy': '512',
  'records-best-2048-normal': '4096',
  'records-best-2048-hard': '123456',
  'records-best-breakout-easy': '40',
  'records-best-breakout-normal': '500',
  'records-best-breakout-hard': '12345',
};
const EXPECTED_REPORT_HISTORY = {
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
};
const EXPECTED_ACHIEVEMENT_PROGRESS = {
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
};

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Rect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface SelectedElement {
  readonly label: string;
  readonly text: string;
  readonly display: string;
  readonly rect: Rect | null;
  readonly clipped: boolean;
  readonly scroll: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
  };
  readonly withinContainer: boolean;
  readonly withinViewportHorizontally: boolean;
}

interface InteractiveTarget {
  readonly tagName: string;
  readonly testId: string | null;
  readonly className: string;
  readonly text: string;
  readonly rect: Rect | null;
  readonly meets44: boolean;
}

interface RecordsState {
  readonly heading: string | null;
  readonly entryCount: number;
  readonly linkCount: number;
  readonly unavailableCount: number;
  readonly bestValues: Readonly<Record<string, string>>;
}

interface AchievementsState {
  readonly heading: string | null;
  readonly summary: string | null;
  readonly groupCount: number;
  readonly badgeCount: number;
  readonly unlockedCount: number;
  readonly nextText: string | null;
}

interface RecordsSignature {
  readonly openWhiteSpace: string | null;
  readonly openFlexBasis: string | null;
  readonly numberFlexBasis: string | null;
  readonly bestListColumns: string | null;
  readonly bestListTracks: number | null;
  readonly homeInlineMinHeight: string | null;
  readonly homeInlineMinWidth: string | null;
}

interface AchievementsSignature {
  readonly badgeColumns: string | null;
  readonly badgeTracks: number | null;
  readonly badgeStateWhiteSpace: string | null;
  readonly stateBelowTitle: boolean | null;
  readonly badgesColumns: string | null;
  readonly badgesTracks: number | null;
}

interface Signature {
  readonly rootTextScale: string | null;
  readonly rootFontSize: string;
  readonly records?: RecordsSignature;
  readonly achievements?: AchievementsSignature;
}

interface StorageState {
  readonly textScale: string | null;
  readonly motion: string | null;
  readonly sound: string | null;
  readonly reportHistoryEntries: number | null;
  readonly achievementProgress: {
    readonly version: number;
    readonly plays: Readonly<Record<string, number>>;
    readonly dailyDays: number;
  } | null;
}

type SceneName =
  | 'records-top'
  | 'records-list'
  | 'achievements-top'
  | 'achievements-badges';

interface ScrollState {
  readonly targetSelector: string | null;
  readonly y: number;
  readonly targetTop: number | null;
  readonly headerHeight: number;
}

interface ShellOverflowElement {
  readonly label: string;
  readonly rect: Rect | null;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: SceneName;
  readonly textScale: 'large' | 'xlarge';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly marker: string | null;
  readonly rootTextScale: string | null;
  readonly rootFontSize: string;
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  readonly pageOverflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  } | null;
  readonly shellOverflow: readonly ShellOverflowElement[];
  readonly scroll: ScrollState;
  readonly signature: Signature;
  readonly storage: StorageState;
  readonly records: RecordsState | null;
  readonly achievements: AchievementsState | null;
  readonly interactiveTargets: readonly InteractiveTarget[];
  readonly selectedElements: readonly SelectedElement[];
  readonly assertions: readonly Assertion[];
  readonly afterChecks: readonly Assertion[];
}

interface PixelDifference {
  readonly threshold: number;
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly pixelsOverThreshold: number;
  readonly maxChannelDelta: number;
}

interface Comparison {
  readonly scenario: SceneName;
  readonly sceneKind: 'records' | 'achievements';
  readonly textScale: 'large' | 'xlarge';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly signatureDiffers: boolean;
  readonly pixelDifference: PixelDifference;
  readonly visibleVisualDifference: boolean;
  readonly documentOverflowIdentical: boolean;
}

interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly adaptationMarker: {
      readonly marker: string;
      readonly before: { readonly records: boolean; readonly achievements: boolean };
      readonly after: { readonly records: boolean; readonly achievements: boolean };
    };
  };
  readonly fixedNow: { readonly ms: number; readonly iso: string };
  readonly scenario: string;
  readonly seed: {
    readonly settings: {
      readonly textScale: readonly string[];
      readonly motion: string;
      readonly sound: string;
    };
    readonly reportHistory: {
      readonly version: number;
      readonly entries: readonly unknown[];
    };
    readonly achievementProgress: {
      readonly version: number;
      readonly plays: Readonly<Record<string, number>>;
      readonly dailyDays: number;
    };
    readonly bestScores: Readonly<Record<string, string>>;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly node: string;
    readonly playwright: string;
    readonly browser: string;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly {
    readonly id: SceneName;
    readonly kind: 'records' | 'achievements';
    readonly route: string;
    readonly scrollTo: string | null;
  }[];
  readonly textScales: readonly { readonly id: string; readonly rootPx: number }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly Shot[];
  readonly comparisons: readonly Comparison[];
  readonly assertions: readonly Assertion[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const captureScript = readFileSync(SCRIPT_PATH, 'utf8');
const docsPins = extractEvidenceReproPins(readme);

const PHASES = ['before', 'after'] as const;
const SCENES = [
  {
    id: 'records-top',
    kind: 'records',
    route: '#/records',
    scrollTo: null,
  },
  {
    id: 'records-list',
    kind: 'records',
    route: '#/records',
    scrollTo: '.records-page__list',
  },
  {
    id: 'achievements-top',
    kind: 'achievements',
    route: '#/achievements',
    scrollTo: null,
  },
  {
    id: 'achievements-badges',
    kind: 'achievements',
    route: '#/achievements',
    scrollTo: '.achievements-page__badges',
  },
] as const;
const TEXT_SCALES = [
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
] as const;
const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const EXPECTED_FILES: string[] = [];
for (const phase of PHASES) {
  for (const textScale of TEXT_SCALES) {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        EXPECTED_FILES.push(
          `${phase}-${scene.id}-${textScale.id}-${viewport.id}.png`,
        );
      }
    }
  }
}

function pngHeader(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function git(args: readonly string[]): number {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      timeout: 5_000,
    }).status ?? 1
  );
}

function commitExists(commit: string): boolean {
  return git(['cat-file', '-e', `${commit}^{commit}`]) === 0;
}

function isAncestor(ancestor: string, descendant: string): boolean {
  return git(['merge-base', '--is-ancestor', ancestor, descendant]) === 0;
}

function findShot(
  phase: 'before' | 'after',
  scene: SceneName,
  textScale: 'large' | 'xlarge',
  viewportId: string,
): Shot {
  const shot = report.screenshots.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.scene === scene &&
      candidate.textScale === textScale &&
      candidate.viewportId === viewportId,
  );
  expect(shot, `missing ${phase} ${scene} ${textScale} ${viewportId}`).toBeDefined();
  if (shot === undefined) {
    throw new Error(`missing ${phase} ${scene} ${textScale} ${viewportId}`);
  }
  return shot;
}

describe('evidence/plan-2416 structure', () => {
  it('contains exactly the 32 pinned PNGs, README, capture script and report', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2416');
    expect(report.subtask).toBe('t1');
    expect(report.title).toContain('战绩册与成就墙');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.fixedNow).toEqual({
      ms: Date.parse('2026-12-28T12:00:00.000Z'),
      iso: '2026-12-28T12:00:00.000Z',
    });
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        root: '.plan/plan-2416-before',
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        short: AFTER_PRODUCT_SHORT,
        root: '.plan/plan-2416-after',
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      },
      adaptationMarker: {
        marker: ADAPTATION_MARKER,
        before: { records: false, achievements: false },
        after: { records: true, achievements: true },
      },
    });
    expect(report.seed.settings).toEqual({
      textScale: ['large', 'xlarge'],
      motion: 'reduce',
      sound: 'off',
    });
    expect(report.seed.reportHistory).toEqual(EXPECTED_REPORT_HISTORY);
    expect(report.seed.achievementProgress).toEqual(
      EXPECTED_ACHIEVEMENT_PROGRESS,
    );
    expect(report.seed.bestScores).toEqual({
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
    expect(docsPins).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_PRODUCT_COMMIT, short: AFTER_PRODUCT_SHORT },
    ]);
    for (const marker of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2416-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2416-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2416.test.ts',
      '不是 mockup',
      '1440×1000',
      '320×640',
      '#/records',
      '#/achievements',
      'large',
      'xlarge',
      '44×44',
      '已解锁 8 / 18',
      'documentOverflowIdentical',
      'visibleVisualDifference',
      'records-list',
      'achievements-badges',
      'shellOverflow',
      'pixelDifference',
      '471e6496',
      'capture-report.json',
    ]) {
      expect(readme).toContain(marker);
    }
    for (const marker of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      'BEFORE_PRODUCT_FILE_COUNT = 205',
      'AFTER_PRODUCT_FILE_COUNT = 205',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'DECLARED_TARGETS',
      'computeProductTreeDigest',
      'captureStableBytes',
      'assertAllDeclaredCaptureTargets',
      'ADAPTATION_MARKER',
      'large / xlarge text-scale adaptation (#2398)',
      "'playground:v1:settings.textScale'",
      "'playground:v1:report.history'",
      "'playground:v1:achievement.progress'",
      'records-page__best-list',
      'achievements-page__badge',
      'page.clock.setFixedTime',
      'installProbeAndSeed',
      'records-list',
      'achievements-badges',
      'comparePngPixels',
      'inflateSync',
      'shellOverflow',
      '471e6496',
    ]) {
      expect(captureScript).toContain(marker);
    }
  });

  it('keeps every relative README link inside the evidence directory and resolves it', () => {
    const links = new Set<string>();
    const allowedLinks = new Set([
      'capture-report.json',
      'README.md',
      'capture.mjs',
      '../../tests/unit/evidence-plan-2416.test.ts',
      ...EXPECTED_FILES,
    ]);
    for (const match of readme.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1] ?? '';
      if (/^(?:https?:|mailto:|#)/.test(target)) {
        continue;
      }
      const clean = target.split('#')[0] ?? '';
      const normalized = clean.replace(/^\.\//, '');
      expect(
        allowedLinks.has(normalized),
        `unexpected relative link ${target}`,
      ).toBe(true);
      expect(
        existsSync(resolve(EVIDENCE_ROOT, normalized)),
        `broken link ${target}`,
      ).toBe(true);
      links.add(normalized);
    }
    expect(links.has('capture-report.json')).toBe(true);
    expect(links.has('capture.mjs')).toBe(true);
    expect(links.has('../../tests/unit/evidence-plan-2416.test.ts')).toBe(true);
    for (const file of EXPECTED_FILES) {
      expect(links.has(file), `README does not link ${file}`).toBe(true);
    }
  });

  it('records commits that are reachable where this branch can prove it', () => {
    if (!commitExists(BEFORE_COMMIT) || !commitExists(AFTER_PRODUCT_COMMIT)) {
      return;
    }
    expect(isAncestor(BEFORE_COMMIT, AFTER_PRODUCT_COMMIT)).toBe(true);
    if (git(['rev-parse', '--verify', 'origin/main']) === 0) {
      expect(isAncestor(BEFORE_COMMIT, 'origin/main')).toBe(true);
    }
  });

  it('captures both phases, both scenes, both text scales and both viewports in the fixed container', () => {
    expect(report.scenes).toEqual(SCENES);
    expect(report.textScales).toEqual(TEXT_SCALES);
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      playwright: '1.64.1',
    });
    expect(report.screenshots.map((shot) => shot.file)).toEqual(EXPECTED_FILES);
    expect(report.assertions.map((assertion) => assertion.name)).toEqual([
      'all screenshots pass their common render, scale, storage and network checks',
      'every After layout, clipping, wrapping and 44px target check passes',
      'every Before / After pair differs in bytes and computed layout signature',
      'every scrolled records-list and achievements-badges pair shows a visible pixel difference',
      'every achievements pair shows a visible pixel difference',
      'the Before tree lacks and the After tree contains the #2398 adaptation marker',
      'exactly the 32 expected PNGs were captured',
    ]);
    expect(
      report.assertions.every(
        (assertion) => assertion.pass && assertion.detail.length > 0,
      ),
    ).toBe(true);
    expect(report.comparisons).toHaveLength(16);
  });

  it('matches every PNG byte, dimension and sha256 to the report and README table', () => {
    for (const shot of report.screenshots) {
      expect(EXPECTED_FILES).toContain(shot.file);
      const path = join(EVIDENCE_ROOT, shot.file);
      expect(existsSync(path), `${shot.file} 不存在`).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length, `${shot.file} 字节数`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const header = pngHeader(bytes);
      expect(header).toEqual({ width: shot.width, height: shot.height });
      expect(header).toEqual(shot.viewport);
      expect(shot.viewportId).toBe(`${String(shot.width)}x${String(shot.height)}`);
      expect(shot.marker).toBe('alive');
      expect(shot.assertions).toHaveLength(8);
      expect(shot.assertions.every((assertion) => assertion.pass)).toBe(true);
      if (shot.phase === 'after') {
        expect(shot.afterChecks).toHaveLength(6);
        expect(shot.afterChecks.every((assertion) => assertion.pass)).toBe(true);
      } else {
        expect(shot.afterChecks).toEqual([]);
      }
    }
    const inventoryRows = readme
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('| [`') && line.endsWith('|'))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(inventoryRows).toHaveLength(EXPECTED_FILES.length);
    const shotsByFile = new Map(
      report.screenshots.map((shot) => [shot.file, shot]),
    );
    const covered = new Set<string>();
    for (const cells of inventoryRows) {
      expect(cells).toHaveLength(7);
      const linkMatch = /^\[`([^`]+)`\]\(\.\/([^)]+)\)$/.exec(
        cells[0] ?? '',
      );
      expect(linkMatch, `bad README inventory file cell ${String(cells[0])}`).not.toBeNull();
      if (linkMatch === null) {
        continue;
      }
      const file = linkMatch[1] ?? '';
      expect(linkMatch[2]).toBe(file);
      expect(EXPECTED_FILES).toContain(file);
      const shot = shotsByFile.get(file);
      expect(shot, `README table references unknown file ${file}`).toBeDefined();
      if (shot === undefined) {
        continue;
      }
      covered.add(file);
      expect(cells[1]).toBe(`\`${shot.phase}\``);
      expect(cells[2]).toBe(`\`${shot.scene}\``);
      expect(cells[3]).toBe(`\`${shot.textScale}\``);
      expect(cells[4]).toBe(`\`${shot.viewportId}\``);
      expect(cells[5]).toBe(String(shot.bytes));
      expect(cells[6]).toBe(`\`${shot.sha256}\``);
    }
    expect([...covered].sort()).toEqual([...EXPECTED_FILES].sort());
    expect(readme).toContain(SCRIPT_NAME);
  });

  it('validates the README Before / After comparison table row pairing', () => {
    const rows = readme
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^\|\s*`(?:records|achievements)-(?:top|list|badges)`\s*\|/.test(line))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(rows).toHaveLength(16);
    const seen = new Set<string>();
    for (const cells of rows) {
      expect(cells).toHaveLength(7);
      const scene = SCENES.find(
        (candidate) => cells[0] === `\`${candidate.id}\``,
      );
      expect(scene, `unknown comparison scene ${String(cells[0])}`).toBeDefined();
      if (scene === undefined) {
        continue;
      }
      expect(cells[1]).toContain(scene.route);
      expect(cells[1]).toContain(
        scene.kind === 'records' ? '战绩册' : '成就墙',
      );
      const scaleMatch = /^`(large|xlarge)`（根字号 (\d+)px）$/.exec(
        cells[2] ?? '',
      );
      expect(scaleMatch, `bad scale cell ${String(cells[2])}`).not.toBeNull();
      if (scaleMatch === null) {
        continue;
      }
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === scaleMatch[1],
      );
      expect(textScale?.rootPx).toBe(Number(scaleMatch[2]));
      const viewport = VIEWPORTS.find(
        (candidate) => cells[3] === `\`${candidate.id}\``,
      );
      expect(viewport, `unknown viewport ${String(cells[3])}`).toBeDefined();
      if (textScale === undefined || viewport === undefined) {
        continue;
      }
      const beforeFile = `before-${scene.id}-${textScale.id}-${viewport.id}.png`;
      const afterFile = `after-${scene.id}-${textScale.id}-${viewport.id}.png`;
      expect(cells[4]).toBe(`[\`${beforeFile}\`](./${beforeFile})`);
      expect(cells[5]).toBe(`[\`${afterFile}\`](./${afterFile})`);
      expect((cells[6] ?? '').length).toBeGreaterThan(4);
      expect(['记', '徽']).not.toContain(cells[6]);
      if (scene.id === 'records-top') {
        expect(cells[6]).toContain('最高分板');
      } else if (scene.id === 'records-list') {
        expect(cells[6]).toContain('战绩列表');
      } else {
        expect(cells[6]).toContain('徽章');
      }
      seen.add(`${scene.id}:${textScale.id}:${viewport.id}`);
    }
    expect(seen.size).toBe(16);
  });

  it('asserts seeded content, text scale, storage and zero network on every shot', () => {
    for (const shot of report.screenshots) {
      const scene = SCENES.find((candidate) => candidate.id === shot.scene);
      expect(scene, `unknown scene ${shot.scene}`).toBeDefined();
      if (scene === undefined) {
        continue;
      }
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === shot.textScale,
      );
      expect(textScale).toBeDefined();
      if (textScale === undefined) {
        continue;
      }
      const viewport = VIEWPORTS.find(
        (candidate) => candidate.id === shot.viewportId,
      );
      expect(viewport).toBeDefined();
      expect(shot.rootTextScale).toBe(shot.textScale);
      expect(shot.rootFontSize).toBe(`${String(textScale.rootPx)}px`);
      expect(shot.storage).toMatchObject({
        textScale: shot.textScale,
        motion: 'reduce',
        sound: 'off',
        reportHistoryEntries: 4,
        achievementProgress: EXPECTED_ACHIEVEMENT_PROGRESS,
      });
      expect(shot.pageOverflow).not.toBeNull();
      expect(shot.pageOverflow?.scrollWidth).toBeLessThanOrEqual(
        (shot.pageOverflow?.clientWidth ?? 0) + 1,
      );
      expect(Array.isArray(shot.shellOverflow)).toBe(true);
      if (viewport?.width === 320) {
        expect(shot.shellOverflow.length).toBeGreaterThan(0);
        expect(
          shot.shellOverflow.some((element) =>
            element.label.includes('site-nav'),
          ),
        ).toBe(true);
      }
      expect(shot.scroll.targetSelector).toBe(scene.scrollTo);
      if (scene.scrollTo === null) {
        expect(shot.scroll.y).toBe(0);
        expect(shot.scroll.targetTop).toBeNull();
      } else {
        expect(shot.scroll.y).toBeGreaterThan(0);
        expect(shot.scroll.targetTop).not.toBeNull();
        expect(shot.scroll.targetTop ?? -1).toBeGreaterThanOrEqual(0);
        expect(shot.scroll.targetTop ?? Infinity).toBeLessThan(
          (viewport?.height ?? 0) * 0.5,
        );
      }
      expect(shot.interactiveTargets.length).toBeGreaterThan(0);
      expect(shot.selectedElements.length).toBeGreaterThan(0);
      expect(
        shot.selectedElements.every(
          (element) =>
            element.withinViewportHorizontally &&
            element.withinContainer &&
            !element.clipped,
        ),
      ).toBe(true);

      const scrollAssertionName =
        scene.scrollTo === null
          ? 'scene is captured at the top of the page'
          : 'scene is captured at the requested scrolled content';
      const contentAssertionName =
        scene.kind === 'records'
          ? 'records page renders the seeded long history and best scores'
          : 'achievements wall renders the seeded progress and next badge';
      expect(shot.assertions.map((assertion) => assertion.name)).toEqual([
        'captured PNG, window and requested viewport have the same dimensions',
        scrollAssertionName,
        'root mirrors the selected text scale with the expected font size',
        contentAssertionName,
        'page emitted no pageerror',
        'page emitted no console.error',
        'page itself issued no fetch, XHR or WebSocket',
        'seeded report history and achievement progress are intact',
      ]);

      if (scene.kind === 'records') {
        expect(shot.achievements).toBeNull();
        expect(shot.records).toEqual({
          heading: '战绩册',
          entryCount: 4,
          linkCount: 3,
          unavailableCount: 1,
          bestValues: EXPECTED_BEST,
        });
      } else {
        expect(shot.records).toBeNull();
        expect(shot.achievements).toMatchObject({
          heading: '成就墙',
          summary: '已解锁 8 / 18',
          groupCount: 7,
          badgeCount: 18,
          unlockedCount: 8,
        });
        expect(shot.achievements?.nextText).toContain('下一枚徽章');
      }
    }
  });

  it('asserts the After records and achievements adaptation rules and Before gaps', () => {
    for (const textScale of TEXT_SCALES) {
      for (const viewport of VIEWPORTS) {
        const narrow = viewport.width <= 560;
        for (const scene of SCENES) {
          const before = findShot('before', scene.id, textScale.id, viewport.id);
          const after = findShot('after', scene.id, textScale.id, viewport.id);
          expect(before.signature.rootTextScale).toBe(textScale.id);
          expect(after.signature.rootTextScale).toBe(textScale.id);
          expect(before.signature.rootFontSize).toBe(
            `${String(textScale.rootPx)}px`,
          );
          expect(after.signature.rootFontSize).toBe(
            `${String(textScale.rootPx)}px`,
          );

          if (scene.kind === 'records') {
            expect(before.signature.records).toMatchObject({
              openWhiteSpace: 'nowrap',
              numberFlexBasis: 'auto',
              bestListTracks: narrow ? 4 : 1,
              homeInlineMinHeight: '0px',
              homeInlineMinWidth: '0px',
            });
            expect(after.signature.records).toMatchObject({
              openWhiteSpace: 'normal',
              numberFlexBasis: '100%',
              bestListTracks: narrow ? 2 : 1,
              homeInlineMinHeight: '44px',
              homeInlineMinWidth: '44px',
            });
          } else {
            expect(before.signature.achievements).toMatchObject({
              badgeTracks: 2,
              badgeStateWhiteSpace: 'nowrap',
              stateBelowTitle: false,
            });
            expect(after.signature.achievements).toMatchObject({
              badgeTracks: 1,
              badgeStateWhiteSpace: 'normal',
              stateBelowTitle: true,
              badgesTracks: narrow ? 1 : 2,
            });
          }

          expect(after.afterChecks.map((assertion) => assertion.name)).toEqual(
            scene.kind === 'records'
              ? [
                  'page section has no horizontal overflow',
                  'selected text stays inside its card and horizontal viewport bounds without clipping',
                  'every visible interactive target in the page area stays at least 44x44 CSS px',
                  'records numbers take a full row and the entry action can wrap',
                  'records best-scores board reflows to the expected column count',
                  'records inline home link keeps a 44px minimum target',
                ]
              : [
                  'page section has no horizontal overflow',
                  'selected text stays inside its card and horizontal viewport bounds without clipping',
                  'every visible interactive target in the page area stays at least 44x44 CSS px',
                  'achievement badge stacks its state instead of sharing the title row',
                  'achievement badge state may wrap',
                  'achievement wall groups reflow to the expected column count',
                ],
          );
          expect(
            after.interactiveTargets.every((target) => target.meets44),
          ).toBe(true);
          expect(after.pageOverflow).not.toBeNull();
          expect(after.pageOverflow?.scrollWidth).toBeLessThanOrEqual(
            (after.pageOverflow?.clientWidth ?? 0) + 1,
          );
        }
      }
    }
  });

  it('asserts all 16 Before / After pairs differ in bytes and layout signature', () => {
    for (const textScale of TEXT_SCALES) {
      for (const viewport of VIEWPORTS) {
        for (const scene of SCENES) {
          const before = findShot('before', scene.id, textScale.id, viewport.id);
          const after = findShot('after', scene.id, textScale.id, viewport.id);
          const comparison = report.comparisons.find(
            (candidate) =>
              candidate.scenario === scene.id &&
              candidate.textScale === textScale.id &&
              candidate.viewportId === viewport.id,
          );
          expect(
            comparison,
            `missing comparison ${scene.id} ${textScale.id} ${viewport.id}`,
          ).toBeDefined();
          if (comparison === undefined) {
            continue;
          }
          expect(comparison).toMatchObject({
            scenario: scene.id,
            sceneKind: scene.kind,
            textScale: textScale.id,
            viewport: { width: viewport.width, height: viewport.height },
            viewportId: viewport.id,
            beforeFile: before.file,
            afterFile: after.file,
            beforeSha256: before.sha256,
            afterSha256: after.sha256,
            bytesIdentical: false,
            signatureDiffers: true,
            documentOverflowIdentical: true,
          });
          expect(comparison.pixelDifference.totalPixels).toBe(
            viewport.width * viewport.height,
          );
          expect(comparison.pixelDifference.threshold).toBe(8);
          expect(
            comparison.pixelDifference.changedPixels,
          ).toBeLessThanOrEqual(comparison.pixelDifference.totalPixels);
          expect(
            comparison.pixelDifference.pixelsOverThreshold,
          ).toBeLessThanOrEqual(comparison.pixelDifference.changedPixels);
          expect(comparison.visibleVisualDifference).toBe(
            comparison.pixelDifference.pixelsOverThreshold > 0,
          );
          if (
            scene.id === 'records-list' ||
            scene.id === 'achievements-badges'
          ) {
            expect(comparison.visibleVisualDifference).toBe(true);
            expect(
              comparison.pixelDifference.pixelsOverThreshold,
            ).toBeGreaterThan(0);
          }
          expect(before.sha256).not.toBe(after.sha256);
          expect(JSON.stringify(before.signature)).not.toBe(
            JSON.stringify(after.signature),
          );
          expect(before.overflow).toEqual(after.overflow);
        }
      }
    }
  });
});
