import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structure and provenance guard for the #1269 Tetris difficulty Before /
 * After evidence.
 *
 * `evidence/plan-1269-tetris/capture.mjs` builds the pinned Before commit
 * (`main` 3b556a49) and After product commit in the fixed capture container
 * and writes the four PNGs plus `capture-report.json`; the README records the
 * same pins for reviewers. This suite never runs the capture and never
 * recomputes the live working tree (so later product changes do not break it):
 * it re-reads the committed evidence manifest, report and README, failing when
 * a recorded pin, PNG byte length / dimension / sha256 or README row drifts.
 */

const ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1269-tetris');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
const AFTER_COMMIT = 'bb046fb788c33acedd56050796539da06f171dfe';
const HISTORICAL_AFTER_COMMIT = 'eb5b45198c5d76388f88853afccd52973c84f10e';
const BEFORE_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const AFTER_TREE_SHA256 =
  '81eee012c61cdc9533de1d98babbb289fffdd894aa475fc91c50730dc0c69cce';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 156;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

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

const SHOTS = [
  {
    file: 'before-tetris-ready-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 341497,
    sha256: 'aa9a402b688867389d84878d25cf94a1e916e098113e83eefbde08a3167f428e',
  },
  {
    file: 'before-tetris-ready-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 131872,
    sha256: '31b3de0e1b47492686fc0a93c6e74451c20b2cc18e08073d8a40445e54a8f3cf',
  },
  {
    file: 'after-tetris-ready-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 326521,
    sha256: 'ac34bbd434a38e962e32a0b5d51ac7bf8c277cdbcfa5bc579b07d927f03d4531',
  },
  {
    file: 'after-tetris-ready-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 129127,
    sha256: '564cf72c23a4ed58e3de98fa6860821672d5c8be6a29c3a78dd150935c1a2930',
  },
] as const;

interface ProductPin {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

interface DifficultyButton {
  readonly difficulty: string;
  readonly label: string;
  readonly pressed: string;
  readonly tag: string;
  readonly type: string;
  readonly height: number;
  readonly x: number;
  readonly right: number;
}

interface CaptureRecord {
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly target: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly title: string;
  readonly status: string;
  readonly score: string;
  readonly level: string;
  readonly lines: string;
  readonly overlayVisible: boolean;
  readonly scrollY: number;
  readonly overflow: number;
  readonly difficulty: {
    readonly hasSelector: boolean;
    readonly role: string | null;
    readonly buttons: readonly DifficultyButton[];
  };
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly beforeCommit: ProductPin;
  readonly afterCommit: ProductPin;
  readonly scenario: {
    readonly state: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly imageDigest: string;
  };
  readonly captures: readonly CaptureRecord[];
}

const readme = readFileSync(README_PATH, 'utf8');
const script = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

function stringConstant(source: string, name: string): string {
  const match = new RegExp(`const ${name} =\\s*'([^']+)';`).exec(source);
  if (!match?.[1]) {
    throw new Error(`capture.mjs is missing the ${name} string constant`);
  }
  return match[1];
}

function numberConstant(source: string, name: string): number {
  const match = new RegExp(`const ${name} = (\\d+);`).exec(source);
  if (!match?.[1]) {
    throw new Error(`capture.mjs is missing the ${name} number constant`);
  }
  return Number(match[1]);
}

function captureFor(
  phase: 'before' | 'after',
  viewport: '1440x1000' | '320x640',
): CaptureRecord {
  const capture = report.captures.find(
    (entry) => entry.phase === phase && entry.viewport === viewport,
  );
  if (!capture) {
    throw new Error(`capture-report.json is missing ${phase}/${viewport}`);
  }
  return capture;
}

describe('#1269 Tetris difficulty evidence', () => {
  it('pins the Before/After commits, product-tree digests and file counts across script, report and README', () => {
    expect(stringConstant(script, 'BEFORE_COMMIT')).toBe(BEFORE_COMMIT);
    expect(stringConstant(script, 'AFTER_COMMIT')).toBe(AFTER_COMMIT);
    expect(stringConstant(script, 'BEFORE_TREE_SHA256')).toBe(
      BEFORE_TREE_SHA256,
    );
    expect(stringConstant(script, 'AFTER_TREE_SHA256')).toBe(AFTER_TREE_SHA256);
    expect(numberConstant(script, 'BEFORE_FILE_COUNT')).toBe(BEFORE_FILE_COUNT);
    expect(numberConstant(script, 'AFTER_FILE_COUNT')).toBe(AFTER_FILE_COUNT);

    expect(report.script).toBe('evidence/plan-1269-tetris/capture.mjs');
    expect(report.issue).toBe(1269);
    expect(report.subtask).toBe('t1');
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.environment.source).toBe('container');
    expect(report.environment.imageDigest).toBe(IMAGE_DIGEST);
    expect(report.scenario.state).toBe('READY');
    expect(report.scenario.theme).toBe('dark');
    expect(report.scenario.reducedMotion).toBe('reduce');

    for (const value of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
    ]) {
      expect(readme).toContain(value);
    }
    expect(readme).toContain(`${BEFORE_FILE_COUNT} 个文件`);
    expect(readme).toContain(`${AFTER_FILE_COUNT} 个文件`);
    expect(readme).toContain(
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1269-tetris-before`,
    );
    expect(readme).toContain(
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1269-tetris-after`,
    );
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-1269-tetris/capture.mjs',
    );
  });

  // The shared reachability helper runs several synchronous git commands per
  // pin; on a loaded host that can exceed the Vitest default 5000ms budget.
  // The helper's own child git timeouts are unchanged.
  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
      const pins = extractEvidenceReproPins(readme);
      expect(pins.map((pin) => pin.commit).sort()).toEqual(
        [BEFORE_COMMIT, AFTER_COMMIT].sort(),
      );
      expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
      expect(script).not.toContain(`AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`);
      const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
      expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
      for (const verdict of summary.skipped) {
        expect(verdict.status).toBe('unknown');
      }
    },
    60_000,
  );

  it(
    'digests the pinned main-reachable archives against the recorded product-tree manifests',
    (context) => {
      if (
        !archiveIsLocal(BEFORE_COMMIT) ||
        !archiveIsLocal(AFTER_COMMIT)
      ) {
        context.skip(
          'the pinned #1269 Tetris commits are not available as local git archives',
        );
      }
      for (const [chain, commit, expected, expectedCount] of [
        ['before', BEFORE_COMMIT, BEFORE_TREE_SHA256, BEFORE_FILE_COUNT],
        ['after', AFTER_COMMIT, AFTER_TREE_SHA256, AFTER_FILE_COUNT],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1269-tetris-${chain}-`));
        try {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, chain).toBe(expected);
          expect(Object.keys(tree.files), `${chain} file count`).toHaveLength(
            expectedCount,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );

  it('matches each committed PNG byte length, dimensions and sha256 against the report and README', () => {
    expect(report.captures).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const record = captureFor(shot.phase, shot.viewport);
      expect(record.file).toBe(`evidence/plan-1269-tetris/${shot.file}`);
      expect(record.target).toBe('desktop');
      expect(record.width).toBe(shot.width);
      expect(record.height).toBe(shot.height);
      expect(record.sha256).toBe(shot.sha256);

      const pngPath = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(pngPath), `${shot.file} 不存在`).toBe(true);
      const bytes = readFileSync(pngPath);
      expect(bytes.length).toBe(shot.bytes);
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(bytes.readUInt32BE(16)).toBe(shot.width);
      expect(bytes.readUInt32BE(20)).toBe(shot.height);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);

      expect(readme).toContain(`[\`${shot.file}\`](${shot.file})`);
      expect(readme).toContain(`${shot.bytes} B`);
      expect(readme).toContain(shot.sha256);
    }
  });

  it('records the READY scene and the After difficulty selector in the capture report', () => {
    for (const capture of report.captures) {
      expect(capture.title).toBe('堆出你的最高分');
      expect(capture.status).toBe('待开始');
      expect(capture.score).toBe('0');
      expect(capture.level).toBe('1');
      expect(capture.lines).toBe('0');
      expect(capture.overlayVisible).toBe(true);
      expect(capture.scrollY).toBe(0);
      expect(capture.overflow).toBe(0);
    }

    for (const viewport of ['1440x1000', '320x640'] as const) {
      const before = captureFor('before', viewport);
      expect(before.difficulty.hasSelector).toBe(false);
      expect(before.difficulty.role).toBeNull();
      expect(before.difficulty.buttons).toEqual([]);

      const after = captureFor('after', viewport);
      expect(after.difficulty.hasSelector).toBe(true);
      expect(after.difficulty.role).toBe('group');
      expect(after.difficulty.buttons.map((button) => button.difficulty)).toEqual([
        'easy',
        'normal',
        'hard',
      ]);
      expect(after.difficulty.buttons.map((button) => button.label)).toEqual([
        '简单',
        '普通',
        '困难',
      ]);
      expect(after.difficulty.buttons.map((button) => button.pressed)).toEqual([
        'false',
        'true',
        'false',
      ]);
      for (const button of after.difficulty.buttons) {
        expect(button.tag).toBe('BUTTON');
        expect(button.type).toBe('button');
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.x).toBeGreaterThanOrEqual(0);
        expect(button.right).toBeLessThanOrEqual(after.width + 0.5);
      }
    }
  });
});
