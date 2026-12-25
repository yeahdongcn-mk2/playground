import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';
import { digestProductTreeFiles } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the six-game resume-entry Before / After evidence
 * (Issue #1571 t2).
 *
 * The 24 PNGs are produced by `evidence/plan-1571/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees:
 * Before is the Issue baseline 2cbf6dae (no resume entry) and After is the
 * consolidated main product tree 2b4bac32 (includes the 2048 resume-prompt
 * fix in 21453be6). This suite never runs the capture; it re-reads the
 * committed bytes and fails when the file list, PNG sizes, byte counts,
 * sha256 values, report provenance, README recapture recipe or the
 * docs/screenshots source index (immutable revision links) drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1571';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const BEFORE_MANIFEST_PATH = join(EVIDENCE_DIR, 'before-product-tree.json');
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const ISSUE = 1571;
const SUBTASK = 't2';

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const BEFORE_SHORT = '2cbf6dae';
const AFTER_COMMIT = '2b4bac32530c0752aecec4c925b34faaa60f93de';
const AFTER_SHORT = '2b4bac32';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  '3315e5f74f42c698af3c6bbccc8fd28da8c52ca34756273a82221c61160cc904';
const BEFORE_FILE_COUNT = 161;
const AFTER_FILE_COUNT = 165;
const BEFORE_ROOT = '.plan/plan-1571-before';
const AFTER_ROOT = '.plan/plan-1571-after';
const PREVIEW_PORT = 4707;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const SCREENSHOTS_INDEX_HEADING =
  '## 六款游戏续玩入口 Before/After 来源（Issue #1571 / 子任务 t2）';
const EVIDENCE_README_LINK_PATH = 'evidence/plan-1571/README.md';
const GITHUB_BLOB_BASE =
  'https://github.com/yeahdongcn-mk2/playground/blob/';

type Phase = 'before' | 'after';
type ViewportName = '1440x1000' | '320x640';
type GameId = '2048' | 'breakout' | 'minesweeper' | 'snake' | 'tetris' | 'zhen-sha';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  { file: 'after-2048-resume-1440x1000.png', phase: 'after', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 378359, sha256: '48199d26e8dfecbe3b7e5bb0f6ef22732f7d5be42566ab77a41f34d9d49c8164' },
  { file: 'after-2048-resume-320x640.png', phase: 'after', game: '2048', viewport: '320x640', width: 320, height: 640, bytes: 135591, sha256: '39c4e8bea28d13110599fdc9107c52c2728978f73b3a12ba8a942d3fdf956c3f' },
  { file: 'after-breakout-resume-1440x1000.png', phase: 'after', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 360553, sha256: 'ac1411707322c972842a2f2f5d2a3a82d093a3864516affc2ae5f68ff3fd86ee' },
  { file: 'after-breakout-resume-320x640.png', phase: 'after', game: 'breakout', viewport: '320x640', width: 320, height: 640, bytes: 136729, sha256: '193212d2d4833534451e9c12db7b156b9429e08a354a14c5b1ad6100c19f53d2' },
  { file: 'after-minesweeper-resume-1440x1000.png', phase: 'after', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 370934, sha256: '578192a1001dc02e1e24c3095993ff850c843f8db76dbbd6295ab72dad354629' },
  { file: 'after-minesweeper-resume-320x640.png', phase: 'after', game: 'minesweeper', viewport: '320x640', width: 320, height: 640, bytes: 132887, sha256: '34255accd63f90c388f3b0a2e70fde52a6a4845c7a0be6df18600fa034c6d296' },
  { file: 'after-snake-resume-1440x1000.png', phase: 'after', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 373189, sha256: '49d305cef28eaf96a04fbdb03928e918fba91864c9701b0319f8090985c6dac7' },
  { file: 'after-snake-resume-320x640.png', phase: 'after', game: 'snake', viewport: '320x640', width: 320, height: 640, bytes: 125045, sha256: 'e6c3326d109daef6a7c04dfe97b5380692d7dba30c603f6abdebe3e10efe93a0' },
  { file: 'after-tetris-resume-1440x1000.png', phase: 'after', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 320223, sha256: '04031664c21966c97ef48ec4cbcbf056648fdae247754585549be9986e49b242' },
  { file: 'after-tetris-resume-320x640.png', phase: 'after', game: 'tetris', viewport: '320x640', width: 320, height: 640, bytes: 132727, sha256: '571731710ccde432069e7cd967f64d3db75cedd0e6c9d401c28be9754f94d91b' },
  { file: 'after-zhen-sha-resume-1440x1000.png', phase: 'after', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 316927, sha256: '8a8d684d5abf86a07ce981a611293a1dfee1f43a95fb996fdc3f2ecb905ff48e' },
  { file: 'after-zhen-sha-resume-320x640.png', phase: 'after', game: 'zhen-sha', viewport: '320x640', width: 320, height: 640, bytes: 70464, sha256: '232dc8361000bc41dce62b42ebb11684a99efba176a981fc30ef8bbb406d73e1' },
  { file: 'before-2048-resume-1440x1000.png', phase: 'before', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 377444, sha256: '4d76719b2617ea36756c6dd4691c61f3288837221fae9473bb1e9dce377a03ec' },
  { file: 'before-2048-resume-320x640.png', phase: 'before', game: '2048', viewport: '320x640', width: 320, height: 640, bytes: 135601, sha256: '12c1364dddc16176a9ea74b938867cd57ba084de4b390e5cf569fb2a245e20de' },
  { file: 'before-breakout-resume-1440x1000.png', phase: 'before', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 357622, sha256: '59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1' },
  { file: 'before-breakout-resume-320x640.png', phase: 'before', game: 'breakout', viewport: '320x640', width: 320, height: 640, bytes: 136297, sha256: 'bdffbcb8421c533e79b2b70b7ae9462e5c1555b7c1fed30da7f25a8c1ba846f2' },
  { file: 'before-minesweeper-resume-1440x1000.png', phase: 'before', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 263212, sha256: '052c91c5a0533587b33e5d94c6e78cdb42226af17e5f911244c3273f73027196' },
  { file: 'before-minesweeper-resume-320x640.png', phase: 'before', game: 'minesweeper', viewport: '320x640', width: 320, height: 640, bytes: 94761, sha256: '93ca4129dc4251e5d7ee9ec04a726d61ed2b2fae55362471148b242688bf23e0' },
  { file: 'before-snake-resume-1440x1000.png', phase: 'before', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 373260, sha256: 'af2ce9fe4b1b6877c0bf0ab55d7594096bf594371f404751b6244cf890abfc80' },
  { file: 'before-snake-resume-320x640.png', phase: 'before', game: 'snake', viewport: '320x640', width: 320, height: 640, bytes: 124559, sha256: '61826628880617c7cd364c21a9cd70c9ffa30e79e93c503b881fa3fe80a9dfb7' },
  { file: 'before-tetris-resume-1440x1000.png', phase: 'before', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 318315, sha256: 'c51b2525dd06ae9d596aafc206925c3464648adcff7494e7a2e2c49f6fad427e' },
  { file: 'before-tetris-resume-320x640.png', phase: 'before', game: 'tetris', viewport: '320x640', width: 320, height: 640, bytes: 130622, sha256: '88ee87ce65439ab27145535d833425568360914150539a298055720849f09ed7' },
  { file: 'before-zhen-sha-resume-1440x1000.png', phase: 'before', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 531927, sha256: 'c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863' },
  { file: 'before-zhen-sha-resume-320x640.png', phase: 'before', game: 'zhen-sha', viewport: '320x640', width: 320, height: 640, bytes: 169408, sha256: '6e58b537f739877fea97cc5e607bcd1c344893fe7dbd18b68cf4e2e5d637fcb7' },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  'before-product-tree.json',
  'after-product-tree.json',
  ...SHOTS.map((shot) => shot.file),
].sort();

const GAME_VIEW_FILES: Readonly<Record<GameId, string>> = {
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  minesweeper: 'src/games/minesweeper/view.ts',
  'zhen-sha': 'src/games/zhen-sha/zhen-sha-view.ts',
};

const EXPECTED_SCENARIOS: readonly {
  readonly game: GameId;
  readonly name: string;
  readonly url: string;
  readonly saveKey: string;
}[] = [
  {
    game: 'snake',
    name: '贪食蛇',
    url: '#/games/snake?debug=1&food=11,10&seed=7&ticks=3',
    saveKey: 'playground:v1:snake.run',
  },
  {
    game: 'tetris',
    name: '俄罗斯方块',
    url: '#/games/tetris?debug=1&seed=424242&piece=T',
    saveKey: 'playground:v1:tetris.run',
  },
  {
    game: '2048',
    name: '2048',
    url: '#/games/2048?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135',
    saveKey: 'playground:v1:2048.run',
  },
  {
    game: 'breakout',
    name: '打砖块',
    url: '#/games/breakout?debug=1&seed=99',
    saveKey: 'playground:v1:breakout.run',
  },
  {
    game: 'minesweeper',
    name: '扫雷',
    url: '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8',
    saveKey: 'playground:v1:minesweeper.run',
  },
  {
    game: 'zhen-sha',
    name: '镇煞',
    url: '#/games/zhen-sha?debug=1',
    saveKey: 'playground:v1:zhen-sha.run',
  },
];

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface ButtonProbe {
  readonly testid: string;
  readonly text: string;
  readonly hidden: boolean;
  readonly disabled: boolean | null;
  readonly rect: Rect | null;
  readonly minHeight: string;
  readonly display: string;
  readonly visibility: string;
}

interface SavedState {
  readonly difficulty?: string;
  readonly status?: string;
  readonly score?: number;
  readonly seed?: number;
  readonly roundSeed?: number;
  readonly boardLocked?: number;
  readonly elapsedMs?: number;
  readonly revealedCells?: number;
  readonly engine?: {
    readonly status?: string;
    readonly score?: number;
    readonly snakeLength?: number;
    readonly stepIndex?: number;
    readonly momentum?: number;
    readonly perfects?: number;
    readonly hits?: number;
  };
  readonly timing?: {
    readonly accumulator?: number;
    readonly gravityClock?: number;
    readonly softDropClock?: number;
  };
  readonly config?: { readonly rows?: number; readonly cols?: number; readonly mines?: number };
  readonly events?: number;
  readonly eventTypes?: readonly string[];
  readonly lastEvent?: { readonly type?: string; readonly step?: number };
}

interface SavedRound {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly daily: string | null;
  readonly savedAt: number;
  readonly state: SavedState;
}

interface Probe {
  readonly resumePromptPresent: boolean;
  readonly resumePromptHidden: boolean | null;
  readonly promptTitle: string;
  readonly promptBody: string;
  readonly runResumePresent: boolean;
  readonly runDiscardPresent: boolean;
  readonly primary: { readonly testid: string; readonly action: string; readonly text: string } | null;
  readonly saved: SavedRound | null;
  readonly savedRawPresent: boolean;
  readonly buttons: readonly ButtonProbe[];
  readonly pairs: readonly { readonly left: string; readonly right: string; readonly overlapArea: number }[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly document: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly environment: {
    readonly prefersDark: boolean;
    readonly prefersReducedMotion: boolean;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly status: string;
  readonly runSave: string | null;
}

interface CaptureRow {
  readonly game: GameId;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly probe: Probe;
  readonly assertions: readonly string[];
}

interface ProvenanceEntry {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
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
  readonly provenance: { readonly before: ProvenanceEntry; readonly after: ProvenanceEntry };
  readonly environment: Record<string, unknown>;
  readonly viewports: readonly string[];
  readonly scenarios: readonly {
    readonly game: GameId;
    readonly name: string;
    readonly url: string;
    readonly steps: readonly string[];
    readonly saveKey: string;
    readonly viewports: readonly string[];
  }[];
  readonly captures: readonly CaptureRow[];
  readonly assertions: Record<Phase, Record<string, readonly string[]>>;
}

interface ProductTreeManifest {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly files: Readonly<Record<string, string>>;
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const beforeManifest = JSON.parse(
  readFileSync(BEFORE_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const afterManifest = JSON.parse(
  readFileSync(AFTER_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

function pngSize(bytes: Buffer): { readonly width: number; readonly height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(shot: Shot): CaptureRow {
  const row = report.captures.find(
    (candidate) =>
      candidate.game === shot.game &&
      candidate.phase === shot.phase &&
      candidate.viewport === shot.viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${shot.phase} ${shot.game} ${shot.viewport}`);
  }
  return row;
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

const screenshotSection = section(screenshotsReadme, SCREENSHOTS_INDEX_HEADING);

describe('evidence/plan-1571 six-game resume-entry evidence guard', () => {
  it('commits README, capture script, report, both manifests and exactly 24 PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
    expect(SHOTS).toHaveLength(24);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(24);
  });

  it('keeps every committed PNG at its viewport size with the recorded sha256', () => {
    expect(report.captures, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} byte size`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const row = rowFor(shot);
      expect(row.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(row.width).toBe(shot.width);
      expect(row.height).toBe(shot.height);
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
    }
  });

  it('pins the Before baseline and the current After product tree in the report', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(ISSUE);
    expect(report.subtask).toBe(SUBTASK);
    expect(report.title).toContain('续玩');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance).toEqual({
      before: {
        root: BEFORE_ROOT,
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        manifest: 'before-product-tree.json',
      },
      after: {
        root: AFTER_ROOT,
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        manifest: 'after-product-tree.json',
      },
    });
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: 'linux/amd64',
      imageRepository: 'mcr.microsoft.com/playwright',
      imageTag: 'v1.64.1-noble',
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.viewports).toEqual(['1440x1000', '320x640']);
    expect(report.scenarios.map((scenario) => scenario.game)).toEqual(
      EXPECTED_SCENARIOS.map((scenario) => scenario.game),
    );
    for (const expected of EXPECTED_SCENARIOS) {
      const scenario = report.scenarios.find((candidate) => candidate.game === expected.game);
      expect(scenario, `scenario ${expected.game}`).toBeDefined();
      expect(scenario?.name).toBe(expected.name);
      expect(scenario?.url).toBe(expected.url);
      expect(scenario?.saveKey).toBe(expected.saveKey);
      expect(scenario?.viewports).toEqual(['1440x1000', '320x640']);
      expect(scenario?.steps.length, `${expected.game} steps`).toBeGreaterThanOrEqual(4);
      expect(scenario?.steps.some((step) => step.includes('reload'))).toBe(true);
    }
  });

  it('validates both product-tree manifests and their resume-entry source changes', () => {
    for (const [manifest, commit, digest, count] of [
      [beforeManifest, BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
      [afterManifest, AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
    ] as const) {
      expect(manifest.commit).toBe(commit);
      expect(manifest.productTreeSha256).toBe(digest);
      expect(manifest.fileCount).toBe(count);
      expect(Object.keys(manifest.files)).toHaveLength(count);
      expect(digestProductTreeFiles(manifest.files)).toBe(digest);
    }
    for (const file of Object.values(GAME_VIEW_FILES)) {
      expect(beforeManifest.files[file], `before manifest has ${file}`).toMatch(
        /^[0-9a-f]{64}$/,
      );
      expect(afterManifest.files[file], `after manifest has ${file}`).toMatch(
        /^[0-9a-f]{64}$/,
      );
      expect(
        beforeManifest.files[file],
        `${file} differs between Before and After`,
      ).not.toBe(afterManifest.files[file]);
    }
  });

  it('records the asserted resume-entry, touch-target and overflow evidence', () => {
    expect(Object.keys(report.assertions.before)).toHaveLength(12);
    expect(Object.keys(report.assertions.after)).toHaveLength(12);
    for (const row of report.captures) {
      const key = `${row.game} ${row.phase} ${row.viewport}`;
      const expectedAssertions =
        row.phase === 'before' ? report.assertions.before[key] : report.assertions.after[key];
      expect(expectedAssertions, `report assertion list ${key}`).toBeDefined();
      expect(row.assertions, `${key} assertions`).toEqual(expectedAssertions);
      expect(row.assertions).toContain('no-console-or-page-errors');
      expect(row.assertions).toContain('png-matches-viewport');
      expect(row.assertions).toContain('dark-reduced-motion');
      expect(row.assertions).toContain('locale-timezone');
      expect(row.assertions).toContain('no-horizontal-scroll');

      const probe = row.probe;
      expect(probe.viewport).toEqual({ width: row.width, height: row.height });
      expect(probe.document.scrollWidth).toBeLessThanOrEqual(probe.document.clientWidth);
      expect(probe.environment).toEqual({
        prefersDark: true,
        prefersReducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
    }
  });

  it('records the Before baseline as no resume entry and no run save', () => {
    const beforeRows = report.captures.filter((row) => row.phase === 'before');
    expect(beforeRows).toHaveLength(12);
    for (const row of beforeRows) {
      expect(row.probe.savedRawPresent, `${row.game} before saved`).toBe(false);
      expect(row.probe.saved, `${row.game} before saved payload`).toBeNull();
      expect(row.probe.runResumePresent, `${row.game} before resume`).toBe(false);
      expect(row.probe.runDiscardPresent, `${row.game} before discard`).toBe(false);
      expect(row.assertions).toContain('no-run-save');
      if (['snake', 'tetris', '2048', 'breakout'].includes(row.game)) {
        expect(row.probe.primary, `${row.game} before primary`).toEqual({
          testid: '',
          action: 'primary',
          text: '开始游戏',
        });
        expect(row.assertions).toContain(
          row.game === 'snake' ? 'before-old-ready-primary' : 'no-resume-entry',
        );
      } else {
        expect(row.probe.primary, `${row.game} before primary`).toBeNull();
        expect(row.probe.resumePromptPresent, `${row.game} before prompt`).toBe(false);
        expect(row.probe.buttons).toEqual([]);
        expect(row.assertions).toContain('no-resume-prompt');
      }
    }
  });

  it('records the After resume entry over the saved normal round', () => {
    const afterRows = report.captures.filter((row) => row.phase === 'after');
    expect(afterRows).toHaveLength(12);
    for (const row of afterRows) {
      const probe = row.probe;
      expect(probe.savedRawPresent, `${row.game} after saved`).toBe(true);
      expect(probe.runResumePresent, `${row.game} after resume`).toBe(true);
      expect(probe.runDiscardPresent, `${row.game} after discard`).toBe(true);
      expect(probe.resumePromptPresent, `${row.game} after prompt`).toBe(true);
      expect(probe.resumePromptHidden, `${row.game} after prompt hidden`).toBe(false);
      expect(probe.saved, `${row.game} after saved payload`).not.toBeNull();
      expect(probe.saved?.version).toBe(1);
      expect(probe.saved?.gameId).toBe(row.game);
      expect(probe.saved?.mode).toBe('normal');
      expect(probe.saved?.daily).toBeNull();
      expect(typeof probe.saved?.savedAt).toBe('number');
      expect(probe.buttons, `${row.game} after buttons`).toHaveLength(2);
      const resume = probe.buttons.find((button) => button.testid === 'run-resume');
      const discard = probe.buttons.find((button) => button.testid === 'run-discard');
      expect(resume?.text, `${row.game} resume label`).toBe('继续上一局');
      expect(discard?.text, `${row.game} discard label`).toBe('重新开始');
      for (const button of [resume, discard]) {
        expect(button, `${row.game} button ${button?.testid}`).toBeDefined();
        if (button === undefined || button === null) {
          continue;
        }
        expect(button.hidden, `${row.game} ${button.testid} hidden`).toBe(false);
        expect(button.disabled, `${row.game} ${button.testid} disabled`).toBe(false);
        expect(button.display, `${row.game} ${button.testid} display`).not.toBe('none');
        expect(button.visibility, `${row.game} ${button.testid} visibility`).not.toBe(
          'hidden',
        );
        expect(button.rect, `${row.game} ${button.testid} rect`).not.toBeNull();
        if (button.rect !== null) {
          expect(button.rect.height, `${row.game} ${button.testid} height`).toBeGreaterThanOrEqual(
            44,
          );
          expect(button.rect.width, `${row.game} ${button.testid} width`).toBeGreaterThan(0);
          expect(button.rect.x, `${row.game} ${button.testid} left`).toBeGreaterThanOrEqual(-0.5);
          expect(button.rect.y, `${row.game} ${button.testid} top`).toBeGreaterThanOrEqual(-0.5);
          expect(
            button.rect.right,
            `${row.game} ${button.testid} right`,
          ).toBeLessThanOrEqual(row.width + 0.5);
          expect(
            button.rect.bottom,
            `${row.game} ${button.testid} bottom`,
          ).toBeLessThanOrEqual(row.height + 0.5);
        }
      }
      for (const pair of probe.pairs) {
        expect(pair.overlapArea, `${row.game} overlap ${pair.left}/${pair.right}`).toBe(0);
      }
      expect(row.assertions).toContain('resume-and-discard-present');
      expect(row.assertions).toContain('touch-run-resume');
      expect(row.assertions).toContain('in-viewport-run-discard');
      expect(row.assertions).toContain('run-save-written');
      if (['snake', 'tetris', '2048', 'breakout'].includes(row.game)) {
        expect(probe.primary, `${row.game} after primary`).toEqual({
          testid: 'run-resume',
          action: 'primary',
          text: '继续上一局',
        });
      } else {
        expect(probe.primary, `${row.game} after primary`).toBeNull();
        expect(row.assertions).toContain('resume-prompt-visible');
      }
    }

    const savedByGame = new Map(
      afterRows
        .filter((row) => row.viewport === '1440x1000')
        .map((row) => [row.game, row.probe.saved?.state] as const),
    );
    expect(savedByGame.get('snake')).toMatchObject({
      difficulty: 'normal',
      roundSeed: 7,
      engine: { status: 'running', score: 10, snakeLength: 4 },
    });
    expect(savedByGame.get('tetris')).toMatchObject({
      status: 'running',
      score: 0,
      boardLocked: 4,
      difficulty: 'normal',
      roundSeed: 424242,
    });
    expect(savedByGame.get('2048')).toMatchObject({
      difficulty: 'normal',
      seed: 135,
      engine: { score: 60, status: 'playing' },
    });
    expect(savedByGame.get('breakout')).toMatchObject({
      status: 'running',
      score: 0,
      difficulty: 'normal',
      seed: 99,
    });
    const minesweeperState = savedByGame.get('minesweeper');
    expect(minesweeperState).toMatchObject({
      status: 'playing',
      config: { rows: 9, cols: 9, mines: 10 },
    });
    expect(minesweeperState?.elapsedMs).toBeGreaterThanOrEqual(1000);
    expect(minesweeperState?.elapsedMs).toBeLessThan(1100);
    expect(savedByGame.get('zhen-sha')).toMatchObject({
      engine: { status: 'playing', stepIndex: 561, momentum: 3, perfects: 3, hits: 0, score: 900 },
      events: 4,
      lastEvent: { type: 'break', step: 540 },
    });
  });

  it('documents the same scene, theme, save state and recapture recipe', () => {
    expect(readme).toContain('不是');
    expect(readme).toContain('mockup');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain(`git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`);
    expect(readme).toContain(`git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`);
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('dark');
    expect(readme).toContain('reducedMotion');
    expect(readme).toContain('reduce');
    expect(readme).toContain('zh-CN');
    expect(readme).toContain('UTC');
    expect(readme).toContain('真实 Chromium');
    expect(readme).not.toContain('git rev-parse HEAD');
    expect(readme).not.toContain('blob/agent/');
    for (const expected of EXPECTED_SCENARIOS) {
      expect(readme, `README scenario ${expected.game}`).toContain(expected.url);
      expect(readme, `README save key ${expected.game}`).toContain(expected.saveKey);
    }
    for (const shot of SHOTS) {
      expect(readme, `README lists ${shot.file}`).toContain(shot.file);
      expect(readme, `README sha256 for ${shot.file}`).toContain(shot.sha256);
      expect(readme, `README bytes for ${shot.file}`).toContain(String(shot.bytes));
    }
    const commandIndex = readme.indexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(readme.lastIndexOf('npm run deps:worktree', commandIndex)).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    for (const match of readme.matchAll(/\]\((\.\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(existsSync(resolve(EVIDENCE_DIR, path)), `README link ${target}`).toBe(true);
    }
    for (const match of readme.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)/g,
    )) {
      const ref = match[1];
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref ?? ''),
        `README github ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
    }
  });

  it('keeps the capture script pinned to both fixed trees and the container entry', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(captureSource).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).not.toContain('05ad336233e02f1b0f6041985eb293e5012e5d95');
    expect(captureSource).not.toContain('9d1b7370d31d341120c08ce3759fac52bf883b900584c41d52f843750c5223d3');
    expect(captureSource).toContain("!source.includes('run-resume')");
    expect(captureSource).toContain("source.includes('run-resume') && source.includes('run-discard')");
    expect(captureSource).toContain('scripts/lib/plan-1570-evidence.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-probe.mjs');
    expect(PLAN_1570_CAPTURE_SETTINGS).toEqual({
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezoneId: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(captureSource).toContain('scripts/lib/plan-1570-shared.mjs');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_ENVIRONMENT');
    expect(captureSource).toContain('settings: PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toMatch(
      /reducedMotion:\s*PLAN_1570_CAPTURE_SETTINGS\.reducedMotion/,
    );
    for (const field of ['theme', 'reducedMotion', 'locale', 'timezone']) {
      expect(captureSource).toMatch(
        new RegExp(
          `(?:${field}:\\s*PLAN_1570_CAPTURE_ENVIRONMENT\\.${field})`,
        ),
      );
    }
    for (const localName of [
      'SCHEME',
      'LOCALE',
      'TIMEZONE',
      'REDUCED_MOTION',
      'CAPTURE_SETTINGS',
    ]) {
      expect(captureSource, `local ${localName} declaration`).not.toMatch(
        new RegExp(`\\b(?:const|let|var)\\s+${localName}\\b`),
      );
    }
    expect(captureSource).not.toMatch(/\bcolorScheme\s*:/);
    expect(captureSource).not.toMatch(/\btimezoneId\s*:/);
    expect(captureSource).not.toMatch(/['"](?:dark|reduce|zh-CN|UTC)['"]/);
  });

  it('declares one desktop container target and its fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 60_000);

  it('indexes the evidence from docs/screenshots with immutable links', () => {
    expect(screenshotSection).toContain(ISSUE.toString());
    expect(screenshotSection).toContain(CAPTURE_COMMAND);
    expect(screenshotSection).toContain(BEFORE_COMMIT);
    expect(screenshotSection).toContain(AFTER_COMMIT);
    expect(screenshotSection).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain('evidence/plan-1571');
    expect(screenshotSection).toContain('tests/unit/evidence-plan-1571.test.ts');
    expect(screenshotSection).toContain('24 张 PNG');
    const relativeEvidenceLink = '](../../evidence/plan-1571/README.md)';
    expect(screenshotSection).toContain(relativeEvidenceLink);
    expect(
      existsSync(resolve(dirname(SCREENSHOTS_README_PATH), '../../evidence/plan-1571/README.md')),
      'relative evidence link resolves',
    ).toBe(true);
    const githubLinks = [
      ...screenshotSection.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)\/([^\s)]+)/g,
      ),
    ];
    expect(githubLinks.length, 'pinned GitHub links in index section').toBeGreaterThan(0);
    for (const match of githubLinks) {
      const ref = match[1] ?? '';
      const path = match[2] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref),
        `index link ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
      expect(path.length, `index link path ${match[0]}`).toBeGreaterThan(0);
    }
    expect(screenshotSection).not.toContain('blob/agent/');
    expect(
      githubLinks.some(
        (match) =>
          match[2] === EVIDENCE_README_LINK_PATH &&
          (match[1] === 'main' || /^[0-9a-f]{40}$/.test(match[1] ?? '')),
      ),
      'index section pins the evidence README link to an immutable revision',
    ).toBe(true);
    expect(
      githubLinks.some(
        (match) =>
          /^[0-9a-f]{40}$/.test(match[1] ?? '') &&
          (match[2] ?? '').startsWith('src/games/2048/view.ts'),
      ),
      'index section pins Before/After source links to commit SHAs',
    ).toBe(true);
    expect(screenshotSection).toContain(`${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/src/games/2048/view.ts`);
    expect(screenshotSection).toContain(`${GITHUB_BLOB_BASE}${AFTER_COMMIT}/src/games/2048/view.ts`);
  });
});
