import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  findPrEvidenceLinkIssues,
  parsePrEvidenceLinks,
  validatePrEvidenceLinks,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the Minesweeper long-press scroll-offset Before / After
 * evidence added to PR #1813 (Issue #1814 t1). It pins the evidence inventory,
 * PNG dimensions, byte counts and sha256s, the Before / After commits and
 * product-tree provenance, the shared scene / viewport / engine / theme, the
 * captured behavioral difference (Before flags the held mine, After cancels
 * the hold and still accepts the next tap), and the README Before / After
 * evidence groups with immutable GitHub links.
 *
 * The suite reads committed text and PNG bytes and, when the local clone has
 * the pinned commits, extracts the two fixed product trees from `git archive`
 * to verify their recorded product-tree digests. It never launches a browser,
 * build or capture container.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1814';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = 'a1bf544222577a64829cd31b96c8f68772921a2f';
const AFTER_COMMIT = '0e818f38bb1570370acfe3ba8193be7a04947c14';
const HISTORICAL_AFTER_COMMIT =
  '7a44336a38b3ba86b3d07ac910e0c6931af6d7ab';
const VIEW_FILE = 'src/games/minesweeper/view.ts';
const BEFORE_VIEW_SHA256 =
  'b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de';
const AFTER_VIEW_SHA256 =
  '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add';
const BEFORE_TREE_SHA256 =
  '14773b5d15bc6a12c87baa1063c6226ea666bd3b180ff10b0fc1c4e8756117ff';
const AFTER_TREE_SHA256 =
  'f2a41757785c6f6bd9196ee63d3fad1ab0123f58e766cc232327dc6d117023aa';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1814/capture.mjs';
const SCENARIO_HASH =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const PRODUCT_FILE_COUNT = 171;
const PIN_TEST_TIMEOUT_MS = 60_000;
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface CellProbe {
  readonly state: string | null;
  readonly revealed: boolean;
  readonly text: string;
  readonly rect: Box | null;
  readonly inViewport: boolean;
}

interface SceneState {
  readonly scrollX: number;
  readonly scrollY: number;
  readonly scrollEvents: number;
  readonly blockedScrollEvents: number;
  readonly status: string | null;
  readonly statusText: string;
  readonly flaggedCount: number | null;
  readonly remainingMines: number | null;
  readonly flagCountText: string;
  readonly remainingMinesText: string;
  readonly timerText: string;
  readonly mineCell: CellProbe;
  readonly safeCell: CellProbe;
  readonly mineFlagged: boolean | null;
  readonly mineRevealed: boolean | null;
  readonly safeRevealed: boolean | null;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly devicePixelRatio: number;
}

interface CaptureAssertions {
  readonly scrollOffsetChanged: boolean;
  readonly scrollEventObservedAtWindow: boolean;
  readonly scrollEventBlockedFromView: boolean;
  readonly status: string | null;
  readonly mineFlagged: boolean;
  readonly mineHidden: boolean;
  readonly mineCellInViewport: boolean;
  readonly safeCellInViewport: boolean;
  readonly safeRevealed: boolean;
  readonly noHorizontalOverflow: boolean;
  readonly pageErrors: number;
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly scene: 'held' | 'next-tap';
  readonly viewport: string;
  readonly viewportCss: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly state: SceneState;
  readonly assertions: CaptureAssertions;
}

interface PhaseStates {
  readonly initial: SceneState;
  readonly held: SceneState;
  readonly released: SceneState;
  readonly nextTap: SceneState;
  readonly files: readonly string[];
  readonly productTree?: {
    readonly root: string;
    readonly commit: string;
    readonly short: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
}

interface CaptureReport {
  readonly title: string;
  readonly issue: number;
  readonly subtask: string;
  readonly pullRequest: number;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly viewSha256: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly viewSha256: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly device: string;
  readonly target: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly page: string;
  readonly scenario: {
    readonly mineCell: { readonly row: number; readonly col: number };
    readonly safeCell: { readonly row: number; readonly col: number };
    readonly scrollDistance: number;
    readonly holdWaitMs: number;
    readonly longPressMs: number;
  };
  readonly records: readonly CaptureRecord[];
  readonly phases: Readonly<Record<'before' | 'after', PhaseStates>>;
}

const EXPECTED_FILES = [
  'README.md',
  'after-held-412x839.png',
  'after-next-tap-412x839.png',
  'before-held-412x839.png',
  'before-next-tap-412x839.png',
  'capture-report.json',
  'capture.mjs',
];

const EXPECTED_SHOTS = [
  {
    file: 'before-held-412x839.png',
    phase: 'before' as const,
    scene: 'held' as const,
    bytes: 480658,
    sha256:
      'a224e29543dc28ea08fc8c1189912fc3efb7c31934ee63d4fa3613145cf0fe55',
  },
  {
    file: 'before-next-tap-412x839.png',
    phase: 'before' as const,
    scene: 'next-tap' as const,
    bytes: 427475,
    sha256:
      'd23cd72dcb92f6465eb0000ae785d3735a32c401d55dfef152a749c8e0c6aba3',
  },
  {
    file: 'after-held-412x839.png',
    phase: 'after' as const,
    scene: 'held' as const,
    bytes: 480235,
    sha256:
      '866a49717977da0830a25ae8bc5f1c8c0caa8e1b36a1e01c0eff122be38d25ff',
  },
  {
    file: 'after-next-tap-412x839.png',
    phase: 'after' as const,
    scene: 'next-tap' as const,
    bytes: 426726,
    sha256:
      'bd729b74cccc8a133af40bbaeeb74d07c108549076f1efd121cd5f92c2d66785',
  },
];

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function pngGeometry(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function recordFor(
  phase: 'before' | 'after',
  scene: 'held' | 'next-tap',
): CaptureRecord {
  const record = report.records.find(
    (entry) => entry.phase === phase && entry.scene === scene,
  );
  if (record === undefined) {
    throw new Error(`missing ${phase} ${scene} capture record`);
  }
  return record;
}

function reproSection(readmeText: string): string {
  const heading = '## 复现';
  const start = readmeText.indexOf(heading);
  if (start < 0) {
    throw new Error('README has no 复现 section');
  }
  const end = readmeText.indexOf('\n## ', start + heading.length);
  return readmeText.slice(start, end === -1 ? undefined : end);
}

function markdownSection(readmeText: string, heading: string): string {
  const marker = `\n${heading}\n`;
  const start = readmeText.indexOf(marker);
  if (start < 0) {
    throw new Error(`README has no ${heading} section`);
  }
  const bodyStart = start + marker.length;
  const end = readmeText.indexOf('\n## ', bodyStart);
  return readmeText.slice(bodyStart, end === -1 ? undefined : end);
}

describe('evidence/plan-1814 inventory', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('keeps the capture script, README and report wired to the container entry', () => {
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(
      "const SCRIPT_NAME = 'evidence/plan-1814/capture.mjs';",
    );
  });

  it('documents the fixed-archive repro steps before the container command', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    for (const prerequisite of [
      'npm run deps:worktree',
      `git archive ${BEFORE_COMMIT}`,
      `.plan/plan-1814-before`,
      `git archive ${AFTER_COMMIT}`,
      `.plan/plan-1814-after`,
    ]) {
      const index = repro.indexOf(prerequisite);
      expect(index, `missing repro prerequisite: ${prerequisite}`).toBeGreaterThanOrEqual(0);
      expect(
        index,
        `prerequisite must come before the container command: ${prerequisite}`,
      ).toBeLessThan(commandIndex);
    }
    expect(repro).toContain('tests/unit/evidence-plan-1814.test.ts');
  });
});

describe('evidence/plan-1814 PNGs', () => {
  for (const shot of EXPECTED_SHOTS) {
    it(`${shot.file} matches its pinned dimensions, bytes and sha256`, () => {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngGeometry(buffer)).toEqual({ width: 1082, height: 2202 });
      expect(buffer.length).toBe(shot.bytes);
      expect(sha256(buffer)).toBe(shot.sha256);

      const record = recordFor(shot.phase, shot.scene);
      expect(record.name).toBe(shot.file);
      expect(record.viewport).toBe('mobile-touch-412x839');
      expect(record.viewportCss).toEqual({ width: 412, height: 839 });
      expect(record.dpr).toBe(2.625);
      expect(record.png).toEqual({ width: 1082, height: 2202 });
      expect(record.bytes).toBe(shot.bytes);
      expect(record.sha256).toBe(shot.sha256);

      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
      expect(readme).toContain(String(shot.bytes));
    });
  }

  it('README renders every image under its matching Before or After section', () => {
    const beforeSection = markdownSection(readme, '## Before');
    const afterSection = markdownSection(readme, '## After');
    for (const shot of EXPECTED_SHOTS) {
      const imageLink = `](${shot.file})`;
      expect(readme).toContain(imageLink);
      if (shot.phase === 'before') {
        expect(beforeSection).toContain(imageLink);
        expect(afterSection).not.toContain(imageLink);
      } else {
        expect(afterSection).toContain(imageLink);
        expect(beforeSection).not.toContain(imageLink);
      }
    }
  });
});

describe('evidence/plan-1814 provenance', () => {
  it('pins the Before main baseline and the main-reachable After commit', () => {
    expect(report.issue).toBe(1814);
    expect(report.subtask).toBe('t1');
    expect(report.pullRequest).toBe(1813);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      short: BEFORE_COMMIT.slice(0, 8),
      viewSha256: BEFORE_VIEW_SHA256,
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: 171,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_COMMIT,
      short: AFTER_COMMIT.slice(0, 8),
      viewSha256: AFTER_VIEW_SHA256,
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: 171,
    });
    for (const [phase, commit, digest] of [
      ['before', BEFORE_COMMIT, BEFORE_TREE_SHA256],
      ['after', AFTER_COMMIT, AFTER_TREE_SHA256],
    ] as const) {
      expect(report.phases[phase].productTree, `${phase} productTree`).toMatchObject({
        commit,
        short: commit.slice(0, 8),
        productTreeSha256: digest,
        fileCount: PRODUCT_FILE_COUNT,
      });
    }
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    for (const value of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
    ]) {
      expect(captureSource).toContain(value);
      expect(readme).toContain(value);
    }

    for (const [phase, label] of [
      ['before', 'Before'],
      ['after', 'After'],
    ] as const) {
      const row = readme
        .split('\n')
        .find((line) => line.startsWith(`| ${label} |`));
      expect(row, `README provenance row for ${label}`).toBeDefined();
      expect(row).toContain(`\`${report.provenance[phase].commit}\``);
      expect(row).toContain(`\`${report.provenance[phase].viewSha256}\``);
      expect(row).toContain(
        `\`${report.provenance[phase].productTreeSha256}\``,
      );
      expect(row).toContain(`| ${report.provenance[phase].fileCount} |`);
    }
  });

  it('guards that Before lacks the offset check and After contains it', () => {
    expect(captureSource).toContain('!source.includes(\'startScrollY\')');
    expect(captureSource).toContain(
      "source.includes('window.scrollX !== gesture.startScrollX')",
    );
    expect(captureSource).toContain(
      "source.includes('window.scrollY !== gesture.startScrollY')",
    );
  });

  it('pins every reproduction commit to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_COMMIT,
    ]);
    const allPins = extractAllEvidenceReproPins(readme);
    expect(allPins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_COMMIT,
    ]);
    expect(allPins.map((pin) => pin.commit)).not.toContain(
      HISTORICAL_AFTER_COMMIT,
    );
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const refs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    for (const ref of new Set(refs)) {
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
  }, PIN_TEST_TIMEOUT_MS);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees from origin/main',
    () => {
      for (const [lane, commit, expectedSha] of [
        ['before', BEFORE_COMMIT, BEFORE_TREE_SHA256],
        ['after', AFTER_COMMIT, AFTER_TREE_SHA256],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1814-${lane}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
            {
              cwd: ROOT,
              encoding: 'utf8',
              timeout: 120_000,
              env: GIT_ENV,
            },
          );
          expect(
            extracted.status,
            `${lane} git archive ${commit} failed: ${extracted.stderr ?? ''}`,
          ).toBe(0);
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} product tree`).toBe(expectedSha);
          expect(
            Object.keys(tree.files),
            `${lane} product file count`,
          ).toHaveLength(PRODUCT_FILE_COUNT);
          expect(
            createHash('sha256')
              .update(readFileSync(join(root, VIEW_FILE)))
              .digest('hex'),
            `${lane} view.ts`,
          ).toBe(lane === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );
});

describe('evidence/plan-1814 shared scene', () => {
  it('uses one Chromium Pixel 7 touch viewport, theme and locale for both phases', () => {
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.device).toBe('Pixel 7');
    expect(report.target).toBe('mobile-touch');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.page).toBe(SCENARIO_HASH);
    expect(report.scenario).toMatchObject({
      mineCell: { row: 0, col: 0 },
      safeCell: { row: 7, col: 4 },
      scrollDistance: 160,
      holdWaitMs: 650,
      longPressMs: 500,
    });
    expect(report.records.map((record) => `${record.phase}:${record.scene}`)).toEqual([
      'before:held',
      'before:next-tap',
      'after:held',
      'after:next-tap',
    ]);
    for (const record of report.records) {
      expect(record.state.viewport).toEqual({ width: 412, height: 839 });
      expect(record.state.devicePixelRatio).toBe(2.625);
      expect(record.state.overflow.scrollWidth).toBeLessThanOrEqual(
        record.state.overflow.clientWidth + 1,
      );
    }
    expect(readme).toContain('Pixel 7');
    expect(readme).toContain('412×839');
    expect(readme).toContain('1082×2202');
    expect(readme).toContain('2.625');
  });

  it('blocks the window scroll event after the offset moves in both phases', () => {
    for (const phase of ['before', 'after'] as const) {
      const { initial, held } = report.phases[phase];
      expect(initial.scrollY).toBe(0);
      expect(held.scrollY).toBe(160);
      expect(held.scrollEvents).toBeGreaterThan(initial.scrollEvents);
      expect(held.blockedScrollEvents).toBeGreaterThan(0);
      expect(held.mineCell.inViewport).toBe(true);
      expect(held.safeCell.inViewport).toBe(true);
      expect(held.mineCell.rect).not.toBeNull();
      expect(held.safeCell.rect).not.toBeNull();
    }
    expect(captureSource).toContain('stopImmediatePropagation');
    expect(captureSource).toContain('pointerdown');
  });
});

describe('evidence/plan-1814 behavioral difference', () => {
  it('shows Before flagging the held mine while After cancels the hold', () => {
    const before = report.phases.before;
    expect(before.initial).toMatchObject({
      status: 'ready',
      statusText: '待开始',
      flaggedCount: 0,
      remainingMines: 10,
    });
    expect(before.held).toMatchObject({
      status: 'ready',
      statusText: '待开始',
      flaggedCount: 1,
      remainingMines: 9,
      mineFlagged: true,
      mineRevealed: false,
      safeRevealed: false,
      flagCountText: '1',
      remainingMinesText: '9',
    });
    expect(before.held.mineCell).toMatchObject({
      state: 'flagged',
      revealed: false,
      text: '⚑',
    });

    const after = report.phases.after;
    expect(after.initial).toMatchObject({
      status: 'ready',
      statusText: '待开始',
      flaggedCount: 0,
      remainingMines: 10,
    });
    expect(after.held).toMatchObject({
      status: 'ready',
      statusText: '待开始',
      flaggedCount: 0,
      remainingMines: 10,
      mineFlagged: false,
      mineRevealed: false,
      safeRevealed: false,
      flagCountText: '0',
      remainingMinesText: '10',
    });
    expect(after.held.mineCell).toMatchObject({
      state: 'hidden',
      revealed: false,
      text: '',
    });
  });

  it('swallows the release click in both phases and does not swallow the next tap', () => {
    for (const phase of ['before', 'after'] as const) {
      const { held, released, nextTap } = report.phases[phase];
      expect(released.status).toBe('ready');
      expect(released.mineRevealed).toBe(false);
      expect(released.safeRevealed).toBe(false);
      expect(released.mineCell.state).toBe(held.mineCell.state);
      expect(released.flaggedCount).toBe(held.flaggedCount);

      expect(nextTap.status).toBe('playing');
      expect(nextTap.statusText).toBe('进行中');
      expect(nextTap.safeRevealed).toBe(true);
      expect(nextTap.safeCell).toMatchObject({
        state: 'revealed',
        revealed: true,
      });
      expect(nextTap.mineCell.state).toBe(held.mineCell.state);
      expect(nextTap.flaggedCount).toBe(held.flaggedCount);
      expect(nextTap.mineCell.inViewport).toBe(true);
      expect(nextTap.safeCell.inViewport).toBe(true);
      expect(nextTap.overflow.scrollWidth).toBeLessThanOrEqual(
        nextTap.overflow.clientWidth + 1,
      );
    }
    // The next real tap starts the game in both trees; the difference stays in
    // whether the cancelled hold left a flag behind.
    expect(report.phases.before.nextTap.flaggedCount).toBe(1);
    expect(report.phases.before.nextTap.remainingMines).toBe(9);
    expect(report.phases.after.nextTap.flaggedCount).toBe(0);
    expect(report.phases.after.nextTap.remainingMines).toBe(10);
  });

  it('records the asserted capture state for every screenshot', () => {
    for (const shot of EXPECTED_SHOTS) {
      const record = recordFor(shot.phase, shot.scene);
      expect(record.assertions).toMatchObject({
        scrollOffsetChanged: true,
        scrollEventObservedAtWindow: true,
        scrollEventBlockedFromView: true,
        mineCellInViewport: true,
        safeCellInViewport: true,
        noHorizontalOverflow: true,
        pageErrors: 0,
      });
      expect(record.assertions.mineFlagged).toBe(shot.phase === 'before');
      expect(record.assertions.mineHidden).toBe(shot.phase === 'after');
      expect(record.assertions.safeRevealed).toBe(shot.scene === 'next-tap');
      expect(record.assertions.status).toBe(
        shot.scene === 'next-tap' ? 'playing' : 'ready',
      );
    }
  });
});

describe('evidence/plan-1814 README Before / After groups', () => {
  it('passes the PR evidence-link contract with immutable Before and After links', () => {
    const result = validatePrEvidenceLinks(readme, { requiresEvidence: true });
    expect(result).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
    expect(findPrEvidenceLinkIssues(readme)).toEqual([]);
    const links = parsePrEvidenceLinks(readme);
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const link of links) {
      expect(link.immutable, `mutable evidence link ${link.url}`).toBe(true);
      expect(link.ref === 'main' || /^[0-9a-f]{7,40}$/.test(link.ref)).toBe(true);
      expect(link.url).toMatch(
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/(?:main|[0-9a-f]{7,40})\//,
      );
    }
    expect(readme).not.toContain('blob/agent/');
    expect(captureSource).not.toContain('blob/agent/');
  });

  it('labels the Before and After sections explicitly', () => {
    expect(readme).toMatch(/^## Before$/m);
    expect(readme).toMatch(/^## After$/m);
    expect(readme).toContain('https://github.com/yeahdongcn-mk2/playground/blob/');
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BEFORE_COMMIT}/${VIEW_FILE}`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/${VIEW_FILE}`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/minesweeper/view.test.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/tests/e2e/minesweeper-mobile-touch-cases.ts`,
    );
  });

  it('binds each section GitHub link to its own revision', () => {
    const beforeSection = markdownSection(readme, '## Before');
    const afterSection = markdownSection(readme, '## After');
    const beforeLinks = parsePrEvidenceLinks(beforeSection);
    const afterLinks = parsePrEvidenceLinks(afterSection);
    expect(beforeLinks.length).toBeGreaterThan(0);
    expect(afterLinks.length).toBeGreaterThan(0);
    for (const link of beforeLinks) {
      expect(['main', BEFORE_COMMIT]).toContain(link.ref);
    }
    for (const link of afterLinks) {
      expect(['main', AFTER_COMMIT]).toContain(link.ref);
    }
    expect(beforeSection).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BEFORE_COMMIT}/${VIEW_FILE}`,
    );
    expect(afterSection).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/${VIEW_FILE}`,
    );
    expect(afterSection).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/minesweeper/view.test.ts`,
    );
    expect(afterSection).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/tests/e2e/minesweeper-mobile-touch-cases.ts`,
    );
    expect(beforeSection).not.toContain(AFTER_COMMIT);
    expect(afterSection).not.toContain(BEFORE_COMMIT);
  });
});
