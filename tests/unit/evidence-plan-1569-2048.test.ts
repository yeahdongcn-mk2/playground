import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
 * Structural guard for the 2048 resume-entry Before / After evidence
 * (Issue #1569 / t1).
 *
 * The historical PR branch commit d03091ec is no longer reachable from main
 * after the squash merge. The After tree is rebuilt from the main-reachable
 * baseline 88bf6bb4 plus the committed after-product.patch, whose SHA-256 is
 * pinned here and whose applied product-tree digest must match the report.
 * The suite also re-reads every PNG dimension / byte count / SHA-256 and keeps
 * the README reproduction pins and evidence links tied to main history.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1569', '2048');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const PATCH_RELATIVE = 'evidence/plan-1569/2048/after-product.patch';
const PATCH_PATH = join(ROOT, PATCH_RELATIVE);

const BASELINE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = '88bf6bb4688bd6faa6d2c4e66d03d3b754badbbb';
const HISTORICAL_AFTER_COMMIT = 'd03091ecd7bed1904b2bae01a97e9ceb5c3e0dd2';
const EVIDENCE_COMMIT = '9a5ff4ac7ad949a472f335c4bd93883cb1b600a7';
const AFTER_PATCH_SHA256 =
  '140ec6b9594684aaf52d577a50b2d0157261c38d8068694e8e507c984e7d54b4';
const AFTER_PRODUCT_TREE_SHA256 =
  '656a28e939e526f9396d828af962b876b6b7cb97e7feab6c4e390d15cbda199f';
const AFTER_FILE_COUNT = 165;
const SHOTS = [
  {
    file: 'before-2048-resume-1440x1000.png',
    width: 1440,
    height: 1000,
    bytes: 377444,
    sha256:
      '4d76719b2617ea36756c6dd4691c61f3288837221fae9473bb1e9dce377a03ec',
  },
  {
    file: 'before-2048-resume-320x640.png',
    width: 320,
    height: 640,
    bytes: 135332,
    sha256:
      'e208524b366b685c0dabd5b93bc97bcd251fe80296a000ae3c8f6fe488c92878',
  },
  {
    file: 'after-2048-resume-1440x1000.png',
    width: 1440,
    height: 1000,
    bytes: 378787,
    sha256:
      '6301ec243acb365222d19004038485befd0eb87c4b362d6846b537cfb574712d',
  },
  {
    file: 'after-2048-resume-320x640.png',
    width: 320,
    height: 640,
    bytes: 135591,
    sha256:
      '39c4e8bea28d13110599fdc9107c52c2728978f73b3a12ba8a942d3fdf956c3f',
  },
] as const;

interface CaptureRow {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly issue: number;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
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
  readonly captures: readonly CaptureRow[];
}

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    }).status === 0
  );
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status === 'reachable' &&
  gitSucceeds(['cat-file', '-e', `${AFTER_COMMIT}^{commit}`]) &&
  gitSucceeds(['archive', '--format=tar', AFTER_COMMIT]) &&
  gitSucceeds(['cat-file', '-e', `${BASELINE_COMMIT}^{commit}`]);

describe('evidence/plan-1569/2048 evidence guard', () => {
  it('commits the expected files and one pinned product patch', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'after-product.patch',
        'capture-report.json',
        'capture.mjs',
        ...SHOTS.map((shot) => shot.file),
      ].sort(),
    );
    expect(
      createHash('sha256').update(readFileSync(PATCH_PATH)).digest('hex'),
      'after-product.patch sha256',
    ).toBe(AFTER_PATCH_SHA256);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(PATCH_RELATIVE);
  });

  it('pins report provenance, capture constants and the README recipe to the main-reachable baseline', () => {
    expect(report.issue).toBe(1569);
    expect(report.subtask).toBe('t1');
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-1569/2048/capture.mjs',
    );
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.baselineShort).toBe(BASELINE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.afterPatch).toBe(PATCH_RELATIVE);
    expect(report.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(report.provenance.after.short).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.provenance.after.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(report.provenance.after.fileCount).toBe(AFTER_FILE_COUNT);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BASELINE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(
      `const AFTER_PATCH = '${PATCH_RELATIVE}';`,
    );
    expect(captureSource).toContain('afterPatch: AFTER_PATCH');
    expect(captureSource).not.toContain(
      `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );
    expect(captureSource).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1569-2048-after ${PATCH_RELATIVE}`,
    );
  });

  it('keeps every committed PNG at its recorded dimensions, byte count and sha256', () => {
    expect(report.captures).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(pngSize(bytes), `${shot.file} dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      const row = report.captures.find((capture) =>
        capture.file.endsWith(`/${shot.file}`),
      );
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row !== undefined) {
        expect(row.width).toBe(shot.width);
        expect(row.height).toBe(shot.height);
        expect(row.bytes).toBe(shot.bytes);
        expect(row.sha256).toBe(shot.sha256);
      }
    }
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BASELINE_COMMIT,
      AFTER_COMMIT,
    ]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    expect(linkRefs).toContain(EVIDENCE_COMMIT);
    for (const ref of new Set(linkRefs)) {
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `README link ref ${ref}`,
      ).toBe(true);
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
    for (const match of readme.matchAll(/\]\((\.\.?\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(
        existsSync(resolve(EVIDENCE_DIR, path)),
        `README link ${target}`,
      ).toBe(true);
    }
  }, 20_000);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'applies after-product.patch to the pinned baseline and reproduces the After product tree',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-1569-2048-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${AFTER_COMMIT} | tar -x -C ${JSON.stringify(temp)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        const applied = spawnSync(
          'git',
          ['apply', '--unidiff-zero', PATCH_PATH],
          { cwd: temp, encoding: 'utf8', timeout: 120_000 },
        );
        expect(applied.status, applied.stderr).toBe(0);
        const digest = computeProductTreeDigest(temp);
        expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
        expect(Object.keys(digest.files)).toHaveLength(AFTER_FILE_COUNT);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
    20_000,
  );
});
