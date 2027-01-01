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
 * Read-only structural guard for the Issue #2398 t1 large-text Before / After
 * evidence. It pins the two fixed product revisions, the product-tree digests,
 * every screenshot's bytes / dimensions / sha256, the README table, and the
 * report's contextual assertions. It never launches a browser, builds or runs
 * the container; it only reads committed bytes and the current product tree.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2398';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '944fe30e97a5d6d6ab53b0cc0382844b68326fa5';
const AFTER_PRODUCT_COMMIT = '42a8f4069967773d081cf033e9608bdcc17ddca7';
const BEFORE_TREE_SHA256 =
  '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810';
const AFTER_TREE_SHA256 =
  '25e89349ac87bdf39db0a0a3ead128e4074689192620e06dad6ab232c43445f6';
const PRODUCT_FILE_COUNT = 205;
const SHOT_COUNT = 28;
const COMPARISON_COUNT = 14;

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
    readonly expectedBodyFontSize: string;
    readonly overflowWithinViewport: boolean;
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
  const root = mkdtempSync(join(tmpdir(), 'plan-2398-evidence-'));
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

describe('evidence/plan-2398 inventory', () => {
  it('commits exactly the capture script, report, README and 28 screenshots', () => {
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
    expect(readme).toContain('Issue #2398');
    expect(readme).toContain('PR #2412');
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe('evidence/plan-2398/capture.mjs');
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2398');
    expect(report.subtask).toBe('t1');
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-2398/capture.mjs',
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
    expect(readme).toContain('npm run screenshots:container -- evidence/plan-2398/capture.mjs');
    expect(readme).toContain('npm run deps:worktree');
    expect(script).toContain(BEFORE_COMMIT);
    expect(script).toContain(AFTER_PRODUCT_COMMIT);
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: '944fe30e' },
      { commit: AFTER_PRODUCT_COMMIT, short: '42a8f406' },
    ]);
  });

  it('records the fixed container desktop capture context', () => {
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      colorScheme: 'dark',
      reducedMotion: 'no-preference',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual([
      'hub',
      'report',
      'report-error',
      'route-error',
      'route-loading',
      'zhen-sha',
    ]);
  });
});

describe('evidence/plan-2398 screenshots', () => {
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

  it('keeps body text at 16px Before and scales it to 20 / 24px After', () => {
    for (const shot of report.screenshots) {
      const expectedRoot = shot.tier === 'large' ? '20px' : '24px';
      expect(shot.state.rootFontSize, shot.file).toBe(expectedRoot);
      expect(shot.state.bodyFontSize, shot.file).toBe(
        shot.phase === 'before' ? '16px' : expectedRoot,
      );
      expect(shot.state.expectedBodyFontSize, shot.file).toBe(
        shot.phase === 'before' ? '16px' : expectedRoot,
      );
    }
  });

  it('shows the 320px horizontal overflow Before and its removal After', () => {
    const beforeOverflow = report.screenshots.filter(
      (shot) =>
        shot.phase === 'before' &&
        shot.scene !== 'zhen-sha' &&
        shot.viewport.width === 320,
    );
    const afterOverflow = report.screenshots.filter(
      (shot) =>
        shot.phase === 'after' &&
        shot.scene !== 'zhen-sha' &&
        shot.viewport.width === 320,
    );
    expect(beforeOverflow).toHaveLength(10);
    expect(beforeOverflow.every((shot) => !shot.state.overflowWithinViewport)).toBe(
      true,
    );
    expect(afterOverflow).toHaveLength(10);
    expect(afterOverflow.every((shot) => shot.state.overflowWithinViewport)).toBe(
      true,
    );
  });

  it('pairs all 14 Before / After comparisons with different bytes', () => {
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

describe('evidence/plan-2398 provenance', () => {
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
