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
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Read-only structural guard for the Issue #2399 task t2 Tetris / 2048
 * large-text Before / After evidence. It pins the fixed Before baseline and
 * After product revision, their product-tree digests, every screenshot's
 * bytes / dimensions / sha256, the README table, the report's DOM / layout
 * assertions and the canvas logical size preservation. It never launches a
 * browser, builds a tree or writes repository files; it only reads committed
 * bytes and the product trees archived from git.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2399-tetris-2048';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-2399-tetris-2048/capture.mjs';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const GUARD_TEST = 'tests/unit/evidence-plan-2399-tetris-2048.test.ts';
const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '9df26acc9f6828d408795e557506bad7f0da8d76';
const AFTER_PRODUCT_SHORT = '9df26acc';
const BEFORE_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_TREE_SHA256 =
  'b0051f3699943d72c6fd86d3ed3d07ce60ba756f713ddb52c6c56be58a9ff01a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 206;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const SHOT_COUNT = 20;
const COMPARISON_COUNT = 10;
const SCENE_IDS = [
  '2048-ready',
  '2048-panel',
  '2048-gameover',
  'tetris-ready',
  'tetris-panel',
  'tetris-gameover',
];
const NARROW_SHOTS = 12;

interface BoxRect {
  readonly left?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly width: number;
  readonly height: number;
}

interface ReportControl {
  readonly tag: string;
  readonly className: string;
  readonly testId: string | null;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly horizontalInViewport: boolean;
  readonly verticalInViewport: boolean;
  readonly hitTestable: boolean;
}

interface ReportShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly tier: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
  readonly state: {
    readonly rootFontSize: string;
    readonly bodyFontSize: string;
    readonly rootTextScale: string | null;
    readonly storageTextScale: string | null;
    readonly rootScrollWidth: number;
    readonly rootClientWidth: number;
    readonly rootScrollHeight: number;
    readonly overflowWithinViewport: boolean;
    readonly overflowingElements: readonly unknown[];
    readonly clippedText: readonly unknown[];
    readonly smallControls: readonly ReportControl[];
    readonly overlaps: readonly unknown[];
    readonly controls: readonly ReportControl[];
    readonly sceneState: {
      readonly gameStatus: string | null;
      readonly canvas: ReportCanvas | null;
      readonly overlay: {
        readonly position: string;
        readonly scrollWidth: number;
        readonly clientWidth: number;
        readonly scrollHeight: number;
        readonly clientHeight: number;
        readonly scrollable: boolean;
        readonly card: BoxRect | null;
        readonly actions: (BoxRect & {
          readonly scrollWidth: number;
          readonly clientWidth: number;
        }) | null;
      } | null;
    };
  };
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

interface ReportCanvasPreserved {
  readonly scene: string;
  readonly viewportId: string;
  readonly before: { readonly width: number; readonly height: number } | null;
  readonly after: { readonly width: number; readonly height: number } | null;
  readonly widthEqual: boolean;
  readonly heightEqual: boolean;
}

interface ReportCanvas {
  readonly width: number;
  readonly height: number;
  readonly cssWidth: number | null;
  readonly cssHeight: number | null;
}

interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly afterProductCommit: string;
  readonly textScale: string;
  readonly rootFontPx: number;
  readonly beforeRootFontInjection: boolean;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly imageDigest: string | null;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly {
    readonly id: string;
    readonly route: string;
    readonly label: string;
    readonly status: string;
  }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly ReportShot[];
  readonly comparisons: readonly ReportComparison[];
  readonly canvasPreserved: readonly ReportCanvasPreserved[];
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

function assertionNamed(shot: ReportShot, name: string) {
  const assertion = shot.assertions.find((item) => item.name === name);
  expect(assertion, `${shot.file}: assertion "${name}"`).toBeDefined();
  return assertion ?? { name, pass: false, detail: '' };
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
  const root = mkdtempSync(join(tmpdir(), 'plan-2399-t2-evidence-'));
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

describe('evidence/plan-2399-tetris-2048 inventory', () => {
  it('commits exactly the capture script, report, README and 20 screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...actualPngFiles].sort(),
    );
    expect(actualPngFiles).toHaveLength(SHOT_COUNT);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(README_PATH)).toBe(true);
    expect(readme).toContain('Issue #2399');
    expect(readme).toContain('子任务 t2');
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
    expect(readme).toContain(GUARD_TEST);
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
    expect(report.subtask).toBe('t2');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.textScale).toBe('xlarge');
    expect(report.rootFontPx).toBe(24);
    expect(report.beforeRootFontInjection).toBe(true);
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(script).toContain(BEFORE_COMMIT);
    expect(script).toContain(AFTER_PRODUCT_COMMIT);
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_PRODUCT_COMMIT, short: AFTER_PRODUCT_SHORT },
    ]);
  });

  it('records the fixed container desktop capture context and its scenes', () => {
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual(SCENE_IDS);
    expect(report.viewports).toEqual([
      { id: '1440x1000', width: 1440, height: 1000 },
      { id: '320x640', width: 320, height: 640 },
    ]);
  });
});

describe('evidence/plan-2399-tetris-2048 screenshots', () => {
  it('pins every PNG byte count, dimension and sha256 in the report and README', () => {
    expect(report.screenshots).toHaveLength(SHOT_COUNT);
    expect(beforeShots).toHaveLength(SHOT_COUNT / 2);
    expect(afterShots).toHaveLength(SHOT_COUNT / 2);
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
      expect(shot.state.rootFontSize, shot.file).toBe('24px');
      expect(shot.state.bodyFontSize, shot.file).toBe(
        shot.phase === 'after' ? '24px' : '16px',
      );
      expect(shot.state.storageTextScale, shot.file).toBe('xlarge');
      const row = readmeRow(shot.file);
      expect(row, shot.file).toContain(`| ${String(shot.bytes)} |`);
      expect(row, shot.file).toContain(shot.sha256);
      expect(row, shot.file).toContain(`${String(shot.png.width)}×${String(shot.png.height)}`);
      expect(shot.state.sceneState.canvas, shot.file).not.toBeNull();
      expect(shot.state.sceneState.canvas?.width, shot.file).toBeGreaterThan(0);
      expect(shot.state.sceneState.canvas?.height, shot.file).toBeGreaterThan(0);
    }
  });

  it('covers every scene in both phases with the same scenario state', () => {
    for (const scene of SCENE_IDS) {
      for (const viewportId of ['1440x1000', '320x640']) {
        const file = `${scene}-${viewportId}.png`;
        if (scene.endsWith('-panel')) {
          if (viewportId === '1440x1000') {
            continue;
          }
        }
        expect(
          report.screenshots.some((shot) => shot.file === `before-${file}`),
          `before-${file}`,
        ).toBe(true);
        expect(
          report.screenshots.some((shot) => shot.file === `after-${file}`),
          `after-${file}`,
        ).toBe(true);
      }
    }
    for (const shot of report.screenshots) {
      const scene = report.scenes.find((item) => item.id === shot.scene);
      expect(scene, shot.file).toBeDefined();
      expect(shot.state.sceneState.gameStatus, shot.file).toBe(scene?.status);
      expect(shot.tier, shot.file).toBe('xlarge');
    }
  });

  it('shows the seeded xlarge contract After and the 24px baseline Before', () => {
    for (const shot of afterShots) {
      expect(shot.state.rootTextScale, shot.file).toBe('xlarge');
      expect(shot.state.overflowWithinViewport, shot.file).toBe(true);
      expect(shot.state.overflowingElements, shot.file).toEqual([]);
      expect(shot.state.clippedText, shot.file).toEqual([]);
      expect(shot.state.smallControls, shot.file).toEqual([]);
      expect(shot.state.overlaps, shot.file).toEqual([]);
      expect(
        assertionNamed(shot, 'no horizontal scrolling at the viewport width').pass,
        shot.file,
      ).toBe(true);
    }
    for (const shot of beforeShots) {
      expect(shot.state.rootTextScale, shot.file).toBeNull();
    }
    const beforeNarrow = narrowShots.filter((shot) => shot.phase === 'before');
    expect(beforeNarrow).toHaveLength(NARROW_SHOTS / 2);
    for (const shot of beforeNarrow) {
      const assertion = shot.assertions.find(
        (item) =>
          item.name ===
          'baseline reproduces horizontal page overflow or an off-screen primary action at 320x640',
      );
      expect(assertion?.pass, shot.file).toBe(true);
    }
  });

  it('keeps key controls visible with a >=44px hit target in the After panes', () => {
    const afterNarrow = narrowShots.filter((shot) => shot.phase === 'after');
    expect(afterNarrow).toHaveLength(NARROW_SHOTS / 2);
    for (const shot of afterNarrow.filter((item) => item.scene.endsWith('-panel'))) {
      const difficulty = shot.state.controls.filter((control) =>
        control.className.includes('difficulty-button'),
      );
      expect(difficulty.length, shot.file).toBeGreaterThan(0);
      for (const control of difficulty) {
        expect(control.width, shot.file).toBeGreaterThanOrEqual(43.5);
        expect(control.height, shot.file).toBeGreaterThanOrEqual(43.5);
        expect(control.horizontalInViewport, shot.file).toBe(true);
        expect(control.verticalInViewport, shot.file).toBe(true);
      }
    }
    for (const shot of afterNarrow.filter((item) => !item.scene.endsWith('-panel'))) {
      const primary = shot.state.controls.find(
        (control) => control.text === '开始游戏' || control.text === '再来一局',
      );
      expect(primary, shot.file).toBeDefined();
      expect(primary?.hitTestable, shot.file).toBe(true);
      expect(primary?.horizontalInViewport, shot.file).toBe(true);
      expect(primary?.verticalInViewport, shot.file).toBe(true);
    }
  });
});

describe('evidence/plan-2399-tetris-2048 comparisons', () => {
  it('has a distinct Before / After pair for every scene and viewport', () => {
    expect(report.comparisons).toHaveLength(COMPARISON_COUNT);
    const files = new Set(report.screenshots.map((shot) => shot.file));
    const pairs = new Set<string>();
    for (const item of report.comparisons) {
      expect(files.has(item.beforeFile), item.beforeFile).toBe(true);
      expect(files.has(item.afterFile), item.afterFile).toBe(true);
      expect(item.tier).toBe('xlarge');
      expect(item.bytesDiffer, `${item.scenario}@${item.viewportId}`).toBe(true);
      const beforeCanvas = shotNamed(item.beforeFile).state.sceneState.canvas;
      const afterCanvas = shotNamed(item.afterFile).state.sceneState.canvas;
      expect(beforeCanvas?.width, item.beforeFile).toBe(afterCanvas?.width);
      expect(beforeCanvas?.height, item.beforeFile).toBe(afterCanvas?.height);
      pairs.add(`${item.scenario}@${item.viewportId}`);
    }
    expect(pairs.size).toBe(COMPARISON_COUNT);
  });

  it('preserves canvas logical width and height for every scene and viewport', () => {
    expect(report.canvasPreserved).toHaveLength(COMPARISON_COUNT);
    for (const item of report.canvasPreserved) {
      expect(item.widthEqual, `${item.scene}@${item.viewportId}`).toBe(true);
      expect(item.heightEqual, `${item.scene}@${item.viewportId}`).toBe(true);
      expect(item.before?.width, `${item.scene}@${item.viewportId}`).toBe(
        item.after?.width,
      );
      expect(item.before?.height, `${item.scene}@${item.viewportId}`).toBe(
        item.after?.height,
      );
    }
    expect(report.assertions.every((item) => item.pass)).toBe(true);
  });
});

describe('evidence/plan-2399-tetris-2048 provenance', () => {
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
