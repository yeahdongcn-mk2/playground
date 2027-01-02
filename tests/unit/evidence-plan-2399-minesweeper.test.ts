import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for the Issue #2399 t3 Minesweeper large-text
 * Before / After evidence. It pins the two product revisions, their tree
 * digests and file counts, every screenshot's bytes / dimensions / sha256,
 * the README table, the report's layout assertions and the baseline defects
 * the Before tree reproduces. It never launches a browser, builds or runs the
 * container; it only reads committed bytes and the current git object store.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2399-minesweeper';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const AFTER_PRODUCT_COMMIT = '378f6fb6b480194f461ea5390ecef284ce1ea2f6';
const BEFORE_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_TREE_SHA256 =
  '3187d098feac35a10517e3ce640537a3d67d79ed886e764690aa22bc7ce06554';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 207;
const SHOT_COUNT = 32;
const COMPARISON_COUNT = 16;
const SCENE_COUNT = 9;

const SCENE_IDS = [
  'minesweeper-ready',
  'minesweeper-difficulty',
  'minesweeper-result',
  'minesweeper-touch',
  'minesweeper-resume',
  'online-landing',
  'online-waiting',
  'online-playing',
  'online-finished',
] as const;

const SHOT_SPECS = [
  ['minesweeper-ready', 'large', '1440x1000'],
  ['minesweeper-ready', 'xlarge', '1440x1000'],
  ['minesweeper-ready', 'large', '320x640'],
  ['minesweeper-ready', 'xlarge', '320x640'],
  ['minesweeper-difficulty', 'xlarge', '320x640'],
  ['minesweeper-result', 'xlarge', '320x640'],
  ['minesweeper-touch', 'xlarge', '320x640'],
  ['minesweeper-resume', 'xlarge', '1440x1000'],
  ['minesweeper-resume', 'xlarge', '320x640'],
  ['online-landing', 'large', '1440x1000'],
  ['online-landing', 'xlarge', '1440x1000'],
  ['online-landing', 'large', '320x640'],
  ['online-landing', 'xlarge', '320x640'],
  ['online-waiting', 'xlarge', '320x640'],
  ['online-playing', 'xlarge', '320x640'],
  ['online-finished', 'xlarge', '320x640'],
] as const;

const EXPECTED_FILES = SHOT_SPECS.flatMap(([scene, tier, viewport]) => [
  `before-${scene}-${tier}-${viewport}.png`,
  `after-${scene}-${tier}-${viewport}.png`,
]).sort();

interface BoxRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface ReportControl {
  readonly selector: string;
  readonly tag: string;
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly withinViewportX: boolean;
  readonly withinViewportY: boolean;
  readonly hitTarget44: boolean;
  readonly hitTestable: boolean;
  readonly clippedX: boolean;
  readonly clippedY: boolean;
  readonly clippedBy: string | null;
}

interface ReportGroupItem {
  readonly selector: string;
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly fullyVisible: boolean;
  readonly hitTarget44: boolean;
  readonly hitTestable: boolean;
}

interface ReportBoardGeometry {
  readonly kind: string;
  readonly stage?: BoxRect | null;
  readonly board: BoxRect | null;
  readonly cell: BoxRect | null;
  readonly cells: number;
  readonly flagMode?: BoxRect | null;
}

interface ReportState {
  readonly tier: string | null;
  readonly rootFontSize: string;
  readonly rootInlineFontSize: string;
  readonly bodyFontSize: string;
  readonly rootScrollWidth: number;
  readonly rootClientWidth: number;
  readonly bodyScrollWidth: number;
  readonly bodyClientWidth: number;
  readonly rootOverflowX: boolean;
  readonly viewOverflow: readonly {
    readonly selector: string;
    readonly left: number;
    readonly right: number;
    readonly width: number;
  }[];
  readonly horizontalScrollContainers: readonly {
    readonly selector: string;
    readonly clientWidth: number;
    readonly scrollWidth: number;
  }[];
  readonly clippedText: readonly {
    readonly selector: string;
    readonly axis: string;
  }[];
  readonly controls: readonly ReportControl[];
  readonly hitTestableControls: readonly string[];
  readonly overlaps: readonly {
    readonly a: string;
    readonly b: string;
    readonly overlapX: number;
    readonly overlapY: number;
  }[];
  readonly keyAction: readonly ReportGroupItem[];
  readonly keyActionGroup: readonly ReportGroupItem[];
  readonly boardGeometry: ReportBoardGeometry;
  readonly sampleFonts: Readonly<Record<string, string | null>>;
  readonly scroll: { readonly x: number; readonly y: number };
  readonly sceneState: {
    readonly overlayVisible: boolean;
    readonly overlayTitle: string | null;
    readonly overlayActions: number;
    readonly difficultyPresets: number;
    readonly customFields: number;
    readonly touchHintVisible: boolean;
    readonly touchActionsDisplay: string | null;
    readonly onlinePhase: string | null;
    readonly onlineRoomId: string | null;
    readonly onlineTitle: string | null;
    readonly onlineTurnOwner: string | null;
    readonly onlineResult: string | null;
    readonly onlineSeriesScore: string | null;
    readonly onlineStats: number;
    readonly onlineCellCount: number;
    readonly onlinePlayers: number;
    readonly onlineActions: number;
  };
}

interface ReportShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly tier: 'large' | 'xlarge';
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: ReportState;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
}

interface ReportComparison {
  readonly scenario: string;
  readonly tier: string;
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesDiffer: boolean;
}

interface ReportGeometryComparison {
  readonly scenario: string;
  readonly tier: string;
  readonly viewportId: string;
  readonly before: ReportBoardGeometry;
  readonly after: ReportBoardGeometry;
  readonly equal: boolean;
}

interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly afterProductCommit: string;
  readonly beforeMode: string;
  readonly afterMode: string;
  readonly onlineMode: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly {
    readonly id: string;
    readonly kind: string;
    readonly route: string;
    readonly label: string;
  }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly ReportShot[];
  readonly comparisons: readonly ReportComparison[];
  readonly geometryComparisons: readonly ReportGeometryComparison[];
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const script = readFileSync(SCRIPT_PATH, 'utf8');
const actualPngFiles = readdirSync(EVIDENCE_DIR)
  .filter((name) => name.endsWith('.png'))
  .sort();
const beforeShots = report.screenshots.filter((shot) => shot.phase === 'before');
const afterShots = report.screenshots.filter((shot) => shot.phase === 'after');
const narrowShots = report.screenshots.filter(
  (shot) => shot.viewport.width === 320,
);

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function readmeRow(file: string): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| [\`${file}\`](${file}) |`));
  expect(row, `README table row for ${file}`).toBeDefined();
  return row ?? '';
}

function shotNamed(file: string): ReportShot {
  const shot = report.screenshots.find((item) => item.file === file);
  expect(shot, `report screenshot ${file}`).toBeDefined();
  if (shot === undefined) {
    throw new Error(`missing screenshot ${file}`);
  }
  return shot;
}

function controlNamed(
  shot: ReportShot,
  selector: string,
): ReportControl {
  const control = shot.state.controls.find(
    (item) => item.selector === selector,
  );
  expect(
    control,
    `${shot.file} control ${selector}`,
  ).toBeDefined();
  if (control === undefined) {
    throw new Error(`missing control ${selector}`);
  }
  return control;
}

function pinnedCommitAvailable(commit: string): boolean {
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
    }).status === 0
  );
}

function archiveProductTree(
  commit: string,
): { sha256: string; fileCount: number } | null {
  if (!pinnedCommitAvailable(commit)) {
    return null;
  }
  const root = mkdtempSync(join(tmpdir(), 'plan-2399-minesweeper-'));
  try {
    const extracted = spawnSync(
      'sh',
      ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
      { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
    );
    expect(extracted.status, extracted.stderr).toBe(0);
    const tree = computeProductTreeDigest(root);
    return { sha256: tree.sha256, fileCount: Object.keys(tree.files).length };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const beforeObjectAvailable = pinnedCommitAvailable(BEFORE_COMMIT);
const afterObjectAvailable = pinnedCommitAvailable(AFTER_PRODUCT_COMMIT);

describe('evidence/plan-2399-minesweeper inventory', () => {
  it('commits exactly the capture script, report, README and 32 screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(actualPngFiles).toHaveLength(SHOT_COUNT);
    expect(actualPngFiles).toEqual(EXPECTED_FILES);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(README_PATH)).toBe(true);
    expect(readme).toContain('Issue #2399');
    expect(readme).toContain('子任务 t3');
    expect(readme).toContain('Before');
    expect(readme).toContain('32 张');
    expect(readme).toContain('After');
    expect(readme).toContain('tests/unit/evidence-plan-2399-minesweeper.test.ts');
    expect(readme).toContain('src/games/minesweeper/large-text-css.test.ts');
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe(
      'evidence/plan-2399-minesweeper/capture.mjs',
    );
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
    expect(report.subtask).toBe('t3');
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-2399-minesweeper/capture.mjs',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_PRODUCT_COMMIT,
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    for (const text of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      'npm run screenshots:container -- evidence/plan-2399-minesweeper/capture.mjs',
      'npm run deps:worktree',
      'settings.textScale',
      'routeWebSocket',
      'tests/unit/evidence-plan-2399-minesweeper.test.ts',
      'src/games/minesweeper/large-text-css.test.ts',
    ]) {
      expect(readme, `README pin ${text}`).toContain(text);
    }
    expect(readme).toContain(
      `| Before | \`${BEFORE_COMMIT}\` | \`${BEFORE_TREE_SHA256}\` | ${String(BEFORE_PRODUCT_FILE_COUNT)} |`,
    );
    expect(readme).toContain(
      `| After | \`${AFTER_PRODUCT_COMMIT}\` | \`${AFTER_TREE_SHA256}\` | ${String(AFTER_PRODUCT_FILE_COUNT)} |`,
    );
    expect(readme).toContain('16 张 After');
    expect(readme).toContain('16 张 Before');
    expect(readme).toContain('`scrollWidth` 为 327（large）/355（xlarge）');
    expect(readme).toContain('输入高度只有 42.8px');
    expect(readme).toContain('右边界达到 342px');
    expect(readme).toContain('高度 43.9px');
    expect(readme).toContain('“重新开始”按钮底部到达 651.4px');
    for (const text of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      'page.routeWebSocket',
      'playground:v1:settings.textScale',
    ]) {
      expect(script, `script pin ${text}`).toContain(text);
    }
    expect(script).toContain('box.width >= 44 && box.height >= 44');
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: 'd11de418' },
      { commit: AFTER_PRODUCT_COMMIT, short: '378f6fb6' },
    ]);
  });

  it('records the fixed container desktop capture context and scene matrix', () => {
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual([...SCENE_IDS]);
    expect(report.scenes).toHaveLength(SCENE_COUNT);
    expect(report.viewports).toEqual([
      { id: '1440x1000', width: 1440, height: 1000 },
      { id: '320x640', width: 320, height: 640 },
    ]);
    expect(report.beforeMode).toContain('d11de418');
    expect(report.beforeMode).toContain('root font size');
    expect(report.afterMode).toContain('settings.textScale');
    expect(report.onlineMode).toContain('routeWebSocket');
  });
});

describe('evidence/plan-2399-minesweeper screenshots', () => {
  it('pins every PNG byte count, dimension and sha256 in the report and README', () => {
    expect(report.screenshots).toHaveLength(SHOT_COUNT);
    expect(report.screenshots.map((shot) => shot.file).sort()).toEqual(
      actualPngFiles,
    );
    for (const shot of report.screenshots) {
      const path = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(path), shot.file).toBe(true);
      expect(readFileSync(path).length, shot.file).toBe(shot.bytes);
      expect(sha256File(path), shot.file).toBe(shot.sha256);
      const size = pngSize(path);
      expect(size, shot.file).toEqual(shot.png);
      expect(size, shot.file).toEqual(shot.viewport);
      expect(shot.assertions.every((item) => item.pass), shot.file).toBe(true);
      expect(shot.theme, shot.file).toBe('dark');
      expect(shot.reducedMotion, shot.file).toBe('reduce');
      expect(shot.dpr, shot.file).toBe(1);
      expect(shot.locale, shot.file).toBe('zh-CN');
      expect(shot.timezone, shot.file).toBe('UTC');
      const scene = report.scenes.find((item) => item.id === shot.scene);
      expect(scene, `${shot.file} scene`).toBeDefined();
      expect(shot.route, shot.file).toBe(scene?.route);
      const rootPx = shot.tier === 'xlarge' ? 24 : 20;
      expect(shot.state.rootFontSize, shot.file).toBe(`${String(rootPx)}px`);
      if (shot.phase === 'after') {
        expect(shot.state.tier, shot.file).toBe(shot.tier);
        expect(shot.state.rootInlineFontSize, shot.file).toBe('');
      } else {
        expect(shot.state.tier, shot.file).toBeNull();
        expect(shot.state.rootInlineFontSize, shot.file).toBe(
          `${String(rootPx)}px`,
        );
      }
      const row = readmeRow(shot.file);
      expect(row, shot.file).toContain(`| ${shot.phase === 'before' ? 'Before' : 'After'} |`);
      expect(row, shot.file).toContain(`\`${shot.scene}\``);
      expect(row, shot.file).toContain(`\`${shot.tier}\``);
      expect(row, shot.file).toContain(
        `${String(shot.viewport.width)}×${String(shot.viewport.height)}`,
      );
      expect(row, shot.file).toContain(`| ${String(shot.bytes)} |`);
      expect(row, shot.file).toContain(`\`${shot.sha256}\``);
    }
  });

  it('covers single-player and online room scenes at 320x640 with representative 1440x1000 shots', () => {
    expect(beforeShots).toHaveLength(SHOT_COUNT / 2);
    expect(afterShots).toHaveLength(SHOT_COUNT / 2);
    expect(narrowShots).toHaveLength(22);
    expect(report.comparisons).toHaveLength(COMPARISON_COUNT);
    for (const [scene, tier, viewportId] of SHOT_SPECS) {
      expect(
        actualPngFiles,
        `${scene}/${tier}/${viewportId}`,
      ).toEqual(
        expect.arrayContaining([
          `before-${scene}-${tier}-${viewportId}.png`,
          `after-${scene}-${tier}-${viewportId}.png`,
        ]),
      );
      const comparison = report.comparisons.find(
        (item) =>
          item.scenario === scene &&
          item.tier === tier &&
          item.viewportId === viewportId,
      );
      expect(comparison, `${scene}/${tier}/${viewportId}`).toBeDefined();
      expect(comparison?.beforeFile).toBe(
        `before-${scene}-${tier}-${viewportId}.png`,
      );
      expect(comparison?.afterFile).toBe(
        `after-${scene}-${tier}-${viewportId}.png`,
      );
      expect(comparison?.bytesDiffer, `${scene}/${tier}/${viewportId}`).toBe(
        true,
      );
      expect(comparison?.beforeSha256).not.toBe(comparison?.afterSha256);
    }
    for (const scene of ['minesweeper-ready', 'online-landing']) {
      for (const tier of ['large', 'xlarge']) {
        for (const viewport of ['1440x1000', '320x640']) {
          expect(shotNamed(`after-${scene}-${tier}-${viewport}.png`)).toBeDefined();
        }
      }
    }
    expect(
      report.screenshots.some(
        (shot) =>
          shot.scene === 'minesweeper-ready' &&
          shot.tier === 'xlarge' &&
          shot.viewport.width === 320,
      ),
    ).toBe(true);
    expect(
      report.screenshots.some(
        (shot) =>
          shot.scene === 'online-waiting' &&
          shot.tier === 'xlarge' &&
          shot.viewport.width === 320,
      ),
    ).toBe(true);
    expect(
      report.geometryComparisons.every((item) => item.equal),
    ).toBe(true);
  });

  it('keeps every After scene inside the viewport with 44px controls and visible key actions', () => {
    for (const shot of afterShots) {
      expect(shot.state.rootOverflowX, shot.file).toBe(false);
      expect(shot.state.rootScrollWidth, shot.file).toBe(
        shot.state.rootClientWidth,
      );
      expect(shot.state.rootScrollWidth, shot.file).toBe(
        shot.viewport.width,
      );
      expect(shot.state.viewOverflow, shot.file).toEqual([]);
      expect(shot.state.horizontalScrollContainers, shot.file).toEqual([]);
      expect(shot.state.clippedText, shot.file).toEqual([]);
      expect(shot.state.controls.length, shot.file).toBeGreaterThan(0);
      for (const control of shot.state.controls) {
        expect(control.hitTarget44, `${shot.file} ${control.selector}`).toBe(
          true,
        );
        expect(
          control.withinViewportX,
          `${shot.file} ${control.selector}`,
        ).toBe(true);
        expect(control.clippedX, `${shot.file} ${control.selector}`).toBe(
          false,
        );
        expect(control.clippedY, `${shot.file} ${control.selector}`).toBe(
          false,
        );
      }
      expect(shot.state.overlaps, shot.file).toEqual([]);
      for (const item of [...shot.state.keyAction, ...shot.state.keyActionGroup]) {
        expect(item.fullyVisible, `${shot.file} ${item.selector}`).toBe(true);
        expect(item.hitTarget44, `${shot.file} ${item.selector}`).toBe(true);
        expect(item.hitTestable, `${shot.file} ${item.selector}`).toBe(true);
      }
    }
  });

  it('keeps the key actions and scene markers for each After scene', () => {
    const difficulty = shotNamed(
      'after-minesweeper-difficulty-xlarge-320x640.png',
    );
    expect(difficulty.state.keyAction.map((item) => item.selector)).toContain(
      '[data-testid="custom-difficulty-submit"]',
    );
    expect(difficulty.state.keyAction).toHaveLength(1);

    const result = shotNamed('after-minesweeper-result-xlarge-320x640.png');
    expect(result.state.sceneState.overlayVisible).toBe(true);
    expect(result.state.sceneState.overlayActions).toBeGreaterThanOrEqual(3);
    expect(result.state.keyActionGroup.length).toBeGreaterThanOrEqual(3);

    const touch = shotNamed('after-minesweeper-touch-xlarge-320x640.png');
    expect(touch.state.sceneState.touchHintVisible).toBe(true);
    expect(touch.state.keyAction.map((item) => item.selector)).toContain(
      '[data-testid="mobile-restart-button"]',
    );

    const resume = shotNamed(
      'after-minesweeper-resume-xlarge-320x640.png',
    );
    expect(resume.state.sceneState.overlayVisible).toBe(true);
    expect(resume.state.sceneState.overlayActions).toBeGreaterThanOrEqual(2);
    expect(resume.state.keyActionGroup).toHaveLength(2);
    expect(resume.state.keyActionGroup.map((item) => item.text)).toEqual([
      '继续上一局',
      '重新开始',
    ]);
    const resumeWide = shotNamed(
      'after-minesweeper-resume-xlarge-1440x1000.png',
    );
    expect(resumeWide.state.sceneState.overlayVisible).toBe(true);
    expect(resumeWide.state.keyActionGroup).toHaveLength(2);

    const landing = shotNamed('after-online-landing-xlarge-320x640.png');
    expect(landing.state.sceneState.onlinePhase).toBe('idle');
    expect(
      landing.state.keyActionGroup.map((item) => item.selector).sort(),
    ).toEqual(
      ['[data-testid="create-room"]', '[data-testid="join-room"]'].sort(),
    );

    const waiting = shotNamed('after-online-waiting-xlarge-320x640.png');
    expect(waiting.state.sceneState).toMatchObject({
      onlinePhase: 'waiting',
      onlinePlayers: 2,
      onlineRoomId: 'room_2399_minesweeper',
      onlineActions: 3,
    });
    expect(waiting.state.keyActionGroup).toHaveLength(3);

    const playing = shotNamed('after-online-playing-xlarge-320x640.png');
    expect(playing.state.sceneState).toMatchObject({
      onlinePhase: 'playing',
      onlineSeriesScore: '1 : 0',
      onlineCellCount: 81,
    });
    expect(playing.state.keyAction.map((item) => item.selector)).toEqual([
      '[data-testid="online-board-flag-mode"]',
    ]);
    expect(playing.state.boardGeometry.cells).toBe(81);

    const finished = shotNamed('after-online-finished-xlarge-320x640.png');
    expect(finished.state.sceneState).toMatchObject({
      onlinePhase: 'finished',
      onlineSeriesScore: '2 : 1',
      onlineStats: 4,
    });
    expect(finished.state.keyActionGroup).toHaveLength(2);
  });

  it('proves the baseline defects and the conservative normal-size geometry', () => {
    const beforeLargeReady = shotNamed(
      'before-minesweeper-ready-large-320x640.png',
    );
    for (const selector of [
      '[data-testid="custom-rows"]',
      '[data-testid="custom-cols"]',
      '[data-testid="custom-mines"]',
    ]) {
      expect(
        controlNamed(beforeLargeReady, selector).height,
        `baseline ${selector} height`,
      ).toBeLessThan(44);
      expect(
        controlNamed(
          shotNamed('after-minesweeper-ready-large-320x640.png'),
          selector,
        ).height,
        `after ${selector} height`,
      ).toBeGreaterThanOrEqual(44);
    }

    const beforeWaiting = shotNamed(
      'before-online-waiting-xlarge-320x640.png',
    );
    const overflowingShare = beforeWaiting.state.viewOverflow.find(
      (item) => item.selector === '[data-testid="room-share-link"]',
    );
    expect(overflowingShare).toBeDefined();
    expect(overflowingShare?.right ?? 0).toBeGreaterThan(320);
    expect(
      shotNamed('after-online-waiting-xlarge-320x640.png').state.viewOverflow,
    ).toEqual([]);

    const beforePlaying = shotNamed(
      'before-online-playing-xlarge-320x640.png',
    );
    const flagMode = controlNamed(
      beforePlaying,
      '[data-testid="online-board-flag-mode"]',
    );
    expect(flagMode.height).toBeLessThan(44);
    expect(flagMode.hitTarget44).toBe(false);
    const afterFlagMode = controlNamed(
      shotNamed('after-online-playing-xlarge-320x640.png'),
      '[data-testid="online-board-flag-mode"]',
    );
    expect(afterFlagMode.height).toBeGreaterThanOrEqual(44);
    expect(afterFlagMode.hitTarget44).toBe(true);

    const beforeResumeDiscard = shotNamed(
      'before-minesweeper-resume-xlarge-320x640.png',
    ).state.keyActionGroup.find((item) => item.text === '重新开始');
    expect(beforeResumeDiscard).toBeDefined();
    expect(beforeResumeDiscard?.fullyVisible).toBe(false);
    expect(beforeResumeDiscard?.bottom ?? 0).toBeGreaterThan(640);
    expect(beforeResumeDiscard?.bottom).toBeCloseTo(651.4, 1);
    const afterResumeDiscard = shotNamed(
      'after-minesweeper-resume-xlarge-320x640.png',
    ).state.keyActionGroup.find((item) => item.text === '重新开始');
    expect(afterResumeDiscard).toBeDefined();
    expect(afterResumeDiscard?.fullyVisible).toBe(true);
    expect(afterResumeDiscard?.bottom ?? 0).toBeLessThanOrEqual(640);
    expect(afterResumeDiscard?.bottom).toBeCloseTo(466.5, 1);

    for (const shot of narrowShots.filter((item) => item.phase === 'before')) {
      expect(shot.state.rootScrollWidth, shot.file).toBeGreaterThan(320);
      expect(shot.state.rootOverflowX, shot.file).toBe(true);
    }
    for (const shot of narrowShots.filter((item) => item.phase === 'after')) {
      expect(shot.state.rootScrollWidth, shot.file).toBe(320);
      expect(shot.state.rootOverflowX, shot.file).toBe(false);
    }

    expect(report.geometryComparisons).toHaveLength(COMPARISON_COUNT);
    expect(report.geometryComparisons.every((item) => item.equal)).toBe(true);
    const readyNarrow = shotNamed(
      'before-minesweeper-ready-xlarge-320x640.png',
    );
    expect(readyNarrow.state.boardGeometry).toMatchObject({
      kind: 'minesweeper',
      cells: 81,
      board: { width: 316, height: 316 },
      cell: { width: 34.2, height: 34.2 },
    });
    const readyWide = shotNamed(
      'after-minesweeper-ready-xlarge-1440x1000.png',
    );
    expect(readyWide.state.boardGeometry).toMatchObject({
      kind: 'minesweeper',
      cells: 81,
      board: { width: 474, height: 474 },
      cell: { width: 50, height: 50 },
    });
    const playingBefore = shotNamed(
      'before-online-playing-xlarge-320x640.png',
    ).state.boardGeometry;
    const playingAfter = shotNamed(
      'after-online-playing-xlarge-320x640.png',
    ).state.boardGeometry;
    expect(playingBefore.cells).toBe(81);
    expect(playingBefore.board?.width).toBe(playingAfter.board?.width);
    expect(playingBefore.board?.height).toBe(playingAfter.board?.height);
    expect(playingBefore.cell?.width).toBe(playingAfter.cell?.width);
    expect(playingBefore.cell?.height).toBe(playingAfter.cell?.height);
    expect(playingBefore.board?.width).toBeLessThanOrEqual(316);
    expect(playingBefore.cell?.width ?? 0).toBeGreaterThan(0);

    for (const shot of afterShots) {
      if (shot.scene.startsWith('minesweeper')) {
        expect(
          Number.parseFloat(shot.state.sampleFonts.statValue ?? '0'),
          shot.file,
        ).toBeGreaterThan(16);
      } else {
        expect(
          Number.parseFloat(shot.state.sampleFonts.roomTitle ?? '0'),
          shot.file,
        ).toBeGreaterThan(16);
        if (['online-playing', 'online-finished'].includes(shot.scene)) {
          expect(
            Number.parseFloat(shot.state.sampleFonts.seriesScore ?? '0'),
            shot.file,
          ).toBeGreaterThan(16);
        }
      }
    }
  });

  it('keeps the report summary honest', () => {
    expect(report.assertions).toHaveLength(5);
    expect(report.assertions.every((item) => item.pass)).toBe(true);
    expect(report.assertions.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('screenshots pass their per-shot'),
        'every Before / After pair has different screenshot bytes',
        'the baseline reproduces clipping or overflow in the 320px scenes',
        expect.stringContaining('baseline reproduces a reported in-view'),
        'board geometry is unchanged between Before and After',
      ]),
    );
  });
});

describe('evidence/plan-2399-minesweeper provenance', () => {
  it.skipIf(!beforeObjectAvailable)(
    'rebuilds the pinned Before product tree from its archive',
    () => {
      expect(archiveProductTree(BEFORE_COMMIT)).toEqual({
        sha256: BEFORE_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it.skipIf(!afterObjectAvailable)(
    'rebuilds the pinned After product tree from its archive',
    () => {
      expect(archiveProductTree(AFTER_PRODUCT_COMMIT)).toEqual({
        sha256: AFTER_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );
});
