import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Explicit budget for the README reproduction-pin guard: the shared
 * reachability helper runs several synchronous git commands per pin against
 * the complete history, which can exceed the Vitest default on a loaded host.
 * The helper's own child git timeouts are unchanged; this only relaxes how
 * long the case waits.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence/plan-1269-breakout');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PNG_SIGNATURE = '89504e470d0a1a0a';
const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
const AFTER_COMMIT = '0a16bbd500952b7f8d4ae7c7cca8f2716a0dd41f';
const HISTORICAL_AFTER_COMMIT = 'd3c8ec6ef6f30d4dcc5e687d25754126f91bc832';
const BEFORE_PRODUCT_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const AFTER_PRODUCT_TREE_SHA256 =
  'd7ebc62a3b4f0a4a34abb8f5a734313f31fc2d872b019f13d819051e182eca99';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 156;
const EXPECTED_FILES = ["README.md", "after-breakout-difficulty-1440x1000.png", "after-breakout-difficulty-320x640.png", "before-breakout-difficulty-1440x1000.png", "before-breakout-difficulty-320x640.png", "capture-report.json", "capture.mjs"];

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface ProductPin {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

interface ReportRow {
  readonly phase: string;
  readonly viewport: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly beforeCommit: ProductPin;
  readonly afterCommit: ProductPin;
  readonly captures: readonly ReportRow[];
}

const SHOTS: readonly Shot[] = [
  {
    "file": "before-breakout-difficulty-1440x1000.png",
    "phase": "before",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 393599,
    "sha256": "f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5"
  },
  {
    "file": "before-breakout-difficulty-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 37278,
    "sha256": "79de86d38a209f94a24c3ddf5a7cf892e48d4bacbc8b61c11365c409200e07cc"
  },
  {
    "file": "after-breakout-difficulty-1440x1000.png",
    "phase": "after",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 357272,
    "sha256": "d908729a143dc1721f4f71ab83e8358b4d9346bde4b51cd148a58e52aa69c56a"
  },
  {
    "file": "after-breakout-difficulty-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 34154,
    "sha256": "eb8845476cbbe6700f1c875733a260bc52b238a780b3419f3f5aae2e1125f641"
  }
];

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const script = readFileSync(SCRIPT_PATH, 'utf8');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') return false;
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

describe('evidence/plan-1269-breakout main-reachable evidence guard', () => {
  it('commits only the expected evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('pins the reachable Before baseline and After main squash commit in report, README and script', () => {
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_COMMIT,
      sha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.captures).toHaveLength(SHOTS.length);

    expect(script).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(script).toContain(`AFTER_COMMIT = '${AFTER_COMMIT}'`);
    expect(script).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
      const pins = extractEvidenceReproPins(readme);
      expect(pins.map((pin) => pin.commit).sort()).toEqual(
        [BEFORE_COMMIT, AFTER_COMMIT].sort(),
      );
      const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
      expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
      for (const verdict of summary.skipped) {
        expect(verdict.status).toBe('unknown');
      }
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it('matches every PNG signature, IHDR size, byte length, sha256 and report row', () => {
    for (const shot of SHOTS) {
      const row = report.captures.find(
        (candidate) => candidate.file === `evidence/plan-1269-breakout/${shot.file}`,
      );
      expect(row, shot.file).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.viewport).toBe(shot.viewport);
      expect(row?.width).toBe(shot.width);
      expect(row?.height).toBe(shot.height);
      expect(row?.sha256).toBe(shot.sha256);

      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length).toBe(shot.bytes);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
    }
  });

  it.skipIf(!archiveIsLocal(BEFORE_COMMIT) || !archiveIsLocal(AFTER_COMMIT))(
    'digests the pinned main-reachable archives against the recorded manifests',
    () => {
      for (const [chain, commit, expected, expectedCount] of [
        ['before', BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
        ['after', AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1269-breakout-${chain}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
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
});
