import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for the Issue #2399 t1 large-text Before / After
 * evidence. It pins the two fixed product revisions, the product-tree digests,
 * every screenshot's bytes / dimensions / sha256, the README table, and the
 * report's contextual assertions. It never launches a browser, builds or runs
 * the container; it only reads committed bytes and the current product tree.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2399';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '944fe30e97a5d6d6ab53b0cc0382844b68326fa5';
const AFTER_PRODUCT_COMMIT = '2358f369b19d1b58ad8c6065f1712e90d384b197';
const BEFORE_TREE_SHA256 =
  '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810';
const AFTER_TREE_SHA256 =
  '4bbcac802841bd9cf907ab54d03a1c654c78f0ca69cab4d6181fd56ed4d465cf';
const PRODUCT_FILE_COUNT = 205;
const SHOT_COUNT = 24;
const COMPARISON_COUNT = 12;
const NARROW_SHOT_COUNT = 20;
const WIDE_SHOT_COUNT = 4;

interface BoxRect {
  readonly width: number;
  readonly height: number;
}

interface ReportOverflow {
  readonly selector: string;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly withinGame: boolean;
}

interface ReportShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly tier: 'large' | 'xlarge';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
  readonly state: {
    readonly tier: string | null;
    readonly rootFontSize: string;
    readonly bodyFontSize: string;
    readonly rootScrollWidth: number;
    readonly rootClientWidth: number;
    readonly overflowWithinViewport: boolean;
    readonly overflowingElements: readonly ReportOverflow[];
    readonly common: {
      readonly backLinkRect: BoxRect | null;
      readonly backLinkWhiteSpace: string | null;
      readonly headingColumns: string;
      readonly panelCardOverflowX: string | null;
      readonly controlListDdOverflowWrap: string | null;
    };
    readonly sceneState: {
      readonly routePillDisplay: string | null;
      readonly routePillWhiteSpace: string | null;
      readonly routePillAlignItems: string | null;
      readonly routePillJustifyContent: string | null;
      readonly routePillRect: BoxRect | null;
      readonly noticeAlignItems: string | null;
      readonly noticeEdges: BoxRect & { readonly left: number; readonly right: number } | null;
      readonly reportSaveFlexWrap: string | null;
      readonly reportSaveAlignItems: string | null;
      readonly challengeActionsAlignItems: string | null;
      readonly overlayCardBox: {
        readonly clientWidth: number;
        readonly scrollWidth: number;
      };
      readonly overlayActionsBox: {
        readonly clientWidth: number;
        readonly scrollWidth: number;
      };
      readonly overlayCardEdges: { readonly left: number; readonly right: number } | null;
    };
  };
}

interface ReportComparison {
  readonly scenario: string;
  readonly tier: string;
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly bytesDiffer: boolean;
}

interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly afterProductCommit: string;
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
  readonly scenes: readonly { readonly id: string }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly ReportShot[];
  readonly comparisons: readonly ReportComparison[];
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
const wideShots = report.screenshots.filter(
  (shot) => shot.viewport.width === 1440,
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
  const root = mkdtempSync(join(tmpdir(), 'plan-2399-evidence-'));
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

describe('evidence/plan-2399 inventory', () => {
  it('commits exactly the capture script, report, README and 24 screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'capture-report.json',
        'capture.mjs',
        ...actualPngFiles,
      ].sort(),
    );
    expect(actualPngFiles).toHaveLength(SHOT_COUNT);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(README_PATH)).toBe(true);
    expect(readme).toContain('Issue #2399');
    expect(readme).toContain('PR #2413');
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe('evidence/plan-2399/capture.mjs');
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
    expect(report.subtask).toBe('t1');
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-2399/capture.mjs',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_PRODUCT_COMMIT,
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
    });
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-2399/capture.mjs',
    );
    expect(readme).toContain('npm run deps:worktree');
    expect(script).toContain(BEFORE_COMMIT);
    expect(script).toContain(AFTER_PRODUCT_COMMIT);
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: '944fe30e' },
      { commit: AFTER_PRODUCT_COMMIT, short: '2358f369' },
    ]);
  });

  it('records the fixed container desktop capture context', () => {
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual([
      'blank',
      'snake',
      'snake-notice',
      '2048-gameover',
      'zhen-sha',
    ]);
    expect(report.viewports).toEqual([
      { id: '1440x1000', width: 1440, height: 1000 },
      { id: '320x640', width: 320, height: 640 },
    ]);
  });
});

describe('evidence/plan-2399 screenshots', () => {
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
      expect(shot.state.tier, shot.file).toBe(shot.tier);
      const row = readmeRow(shot.file);
      expect(row, shot.file).toContain(`| ${shot.bytes} |`);
      expect(row, shot.file).toContain(`\`${shot.sha256}\``);
    }
  });

  it('keeps body text at 16px and root text at 20 / 24px in both phases', () => {
    for (const shot of report.screenshots) {
      const expectedRoot = shot.tier === 'large' ? '20px' : '24px';
      expect(shot.state.rootFontSize, shot.file).toBe(expectedRoot);
      expect(shot.state.bodyFontSize, shot.file).toBe('16px');
    }
  });

  it('reflows the shared game shell from two columns to one at 320px', () => {
    expect(beforeShots).toHaveLength(12);
    expect(afterShots).toHaveLength(12);
    expect(narrowShots).toHaveLength(NARROW_SHOT_COUNT);
    for (const shot of beforeShots.filter((item) => item.viewport.width === 320)) {
      expect(shot.state.common.headingColumns.split(' '), shot.file).toHaveLength(
        2,
      );
      const backLink = shot.state.common.backLinkRect;
      expect(backLink, shot.file).not.toBeNull();
      expect(backLink?.width ?? Infinity, shot.file).toBeLessThanOrEqual(160);
      expect(shot.state.common.backLinkWhiteSpace, shot.file).toBe('nowrap');
    }
    for (const shot of afterShots.filter((item) => item.viewport.width === 320)) {
      expect(shot.state.common.headingColumns, shot.file).toBe('296px');
      const backLink = shot.state.common.backLinkRect;
      expect(backLink, shot.file).not.toBeNull();
      expect(backLink?.width ?? 0, shot.file).toBeGreaterThanOrEqual(295);
    }
    for (const shot of afterShots) {
      expect(shot.state.common.backLinkRect?.height ?? 0, shot.file).toBeGreaterThanOrEqual(44);
      expect(shot.state.common.backLinkWhiteSpace, shot.file).toBe('normal');
      expect(shot.state.common.panelCardOverflowX, shot.file).toBe('auto');
    }
    for (const shot of beforeShots) {
      expect(shot.state.common.panelCardOverflowX, shot.file).toBe('visible');
    }
  });

  it('pins the Before / After large-text contract of each shared atom', () => {
    const beforeBlankLarge = shotNamed('before-blank-large-1440x1000.png');
    const afterBlankLarge = shotNamed('after-blank-large-1440x1000.png');
    expect(beforeBlankLarge.state.sceneState.routePillDisplay).toBe('block');
    expect(beforeBlankLarge.state.sceneState.routePillWhiteSpace).toBe('nowrap');
    expect(
      beforeBlankLarge.state.sceneState.routePillRect?.height ?? Infinity,
    ).toBeLessThan(44);
    expect(afterBlankLarge.state.sceneState.routePillDisplay).toBe('flex');
    expect(afterBlankLarge.state.sceneState.routePillWhiteSpace).toBe('normal');
    expect(afterBlankLarge.state.sceneState.routePillAlignItems).toBe('center');
    expect(afterBlankLarge.state.sceneState.routePillJustifyContent).toBe(
      'center',
    );
    expect(
      afterBlankLarge.state.sceneState.routePillRect?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    for (const shot of [
      shotNamed('before-blank-large-320x640.png'),
      shotNamed('after-blank-large-320x640.png'),
    ]) {
      expect(shot.state.sceneState.routePillDisplay, shot.file).toBe('none');
    }

    for (const shot of beforeShots) {
      if (shot.scene !== 'zhen-sha') {
        expect(
          shot.state.common.controlListDdOverflowWrap,
          shot.file,
        ).toBe('normal');
      }
    }
    for (const shot of afterShots) {
      if (shot.scene !== 'zhen-sha') {
        expect(
          shot.state.common.controlListDdOverflowWrap,
          shot.file,
        ).toBe('anywhere');
      }
    }

    for (const tier of ['large', 'xlarge']) {
      const beforeNotice = shotNamed(
        `before-snake-notice-${tier}-320x640.png`,
      );
      const afterNotice = shotNamed(`after-snake-notice-${tier}-320x640.png`);
      expect(beforeNotice.state.sceneState.noticeAlignItems).toBe('baseline');
      expect(afterNotice.state.sceneState.noticeAlignItems).toBe('flex-start');
      expect(
        afterNotice.state.sceneState.noticeEdges?.right ?? Infinity,
      ).toBeLessThanOrEqual(321);

      const beforeOverlay = shotNamed(
        `before-2048-gameover-${tier}-320x640.png`,
      );
      const afterOverlay = shotNamed(`after-2048-gameover-${tier}-320x640.png`);
      expect(beforeOverlay.state.sceneState.reportSaveFlexWrap).toBe('nowrap');
      expect(beforeOverlay.state.sceneState.reportSaveAlignItems).toBe('center');
      expect(beforeOverlay.state.sceneState.challengeActionsAlignItems).toBe(
        'center',
      );
      expect(afterOverlay.state.sceneState.reportSaveFlexWrap).toBe('wrap');
      expect(afterOverlay.state.sceneState.reportSaveAlignItems).toBe('stretch');
      expect(afterOverlay.state.sceneState.challengeActionsAlignItems).toBe(
        'stretch',
      );
      for (const shot of [beforeOverlay, afterOverlay]) {
        expect(
          shot.state.sceneState.overlayCardBox.scrollWidth,
          shot.file,
        ).toBeLessThanOrEqual(
          shot.state.sceneState.overlayCardBox.clientWidth + 1,
        );
        expect(
          shot.state.sceneState.overlayActionsBox.scrollWidth,
          shot.file,
        ).toBeLessThanOrEqual(
          shot.state.sceneState.overlayActionsBox.clientWidth + 1,
        );
      }
    }
  });

  it('keeps the game shell inside the 320px viewport while shell chrome overflow stays outside it', () => {
    expect(narrowShots).toHaveLength(NARROW_SHOT_COUNT);
    expect(wideShots).toHaveLength(WIDE_SHOT_COUNT);
    for (const shot of wideShots) {
      expect(shot.state.overflowWithinViewport, shot.file).toBe(true);
    }
    for (const shot of narrowShots) {
      expect(shot.state.overflowWithinViewport, shot.file).toBe(false);
      expect(
        shot.state.rootScrollWidth,
        shot.file,
      ).toBe(shot.tier === 'large' ? 327 : 355);
      expect(shot.state.rootClientWidth, shot.file).toBe(320);
      expect(shot.state.overflowingElements.length, shot.file).toBeGreaterThan(
        0,
      );
      expect(
        shot.state.overflowingElements.every((item) => !item.withinGame),
        shot.file,
      ).toBe(true);
    }
    for (const scenario of ['blank', 'snake', 'snake-notice', '2048-gameover', 'zhen-sha']) {
      for (const tier of ['large', 'xlarge']) {
        const before = shotNamed(`before-${scenario}-${tier}-320x640.png`);
        const after = shotNamed(`after-${scenario}-${tier}-320x640.png`);
        expect(after.state.rootScrollWidth, after.file).toBe(
          before.state.rootScrollWidth,
        );
      }
    }
  });

  it('pairs all 12 Before / After comparisons with different bytes', () => {
    expect(report.comparisons).toHaveLength(COMPARISON_COUNT);
    const files = new Set(report.screenshots.map((shot) => shot.file));
    for (const item of report.comparisons) {
      expect(item.bytesDiffer, `${item.scenario}/${item.tier}@${item.viewportId}`).toBe(
        true,
      );
      expect(files.has(item.beforeFile), item.beforeFile).toBe(true);
      expect(files.has(item.afterFile), item.afterFile).toBe(true);
    }
    expect(report.assertions.every((item) => item.pass)).toBe(true);
  });
});

describe('evidence/plan-2399 provenance', () => {
  it.skipIf(!beforeObjectAvailable)(
    'rebuilds the pinned Before product tree from its archive',
    () => {
      expect(archiveProductTree(BEFORE_COMMIT)).toEqual({
        sha256: BEFORE_TREE_SHA256,
        fileCount: PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it.skipIf(!afterObjectAvailable)(
    'rebuilds the pinned After product tree from its archive',
    () => {
      expect(archiveProductTree(AFTER_PRODUCT_COMMIT)).toEqual({
        sha256: AFTER_TREE_SHA256,
        fileCount: PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );
});
