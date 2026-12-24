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
 * Structural guard for the Minesweeper keyboard-help panel Before / After
 * evidence (Issue #1689 / PR #1731 review fixes).
 *
 * The historical PR branch commit 2db2d810 is no longer reachable from main
 * after the squash merge. After is rebuilt from main baseline 9bcfbf19 plus the
 * committed after-product.patch, whose SHA-256 and applied product-tree digest
 * are pinned here. This suite re-reads every PNG dimension / byte count /
 * SHA-256, the report provenance, and keeps the README reproduction pins and
 * links tied to origin/main history.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1689/fix-0';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PATCH_PATH = join(EVIDENCE_DIR, 'after-product.patch');

/**
 * Explicit Vitest budgets for the git-backed guards so a loaded host does not
 * trip Vitest's 5000ms default: the README pin guard spawns several git
 * commands, and the archive rebuild runs two children that each allow 120s.
 */
const PROVENANCE_PIN_TEST_TIMEOUT_MS = 30_000;
const ARCHIVE_REBUILD_TEST_TIMEOUT_MS = 180_000;

const BEFORE_COMMIT = '9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25';
const AFTER_COMMIT = '9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25';
const HISTORICAL_AFTER_COMMIT =
  '2db2d81003485309b13d14920923b3ec7a66e2c5';
const AFTER_PATCH = 'evidence/plan-1689/fix-0/after-product.patch';
const AFTER_PATCH_SHA256 =
  '2bb663b336fa33079a4621bbf0f66d1ca55e1d6aba1f698f8bfa5b24923579eb';
const AFTER_PRODUCT_TREE_SHA256 =
  'c10b51a33a2154601e5822b00d0a9100cf006c885b771026c32dfe480a7b1695';
const AFTER_FILE_COUNT = 171;
const BEFORE_VIEW_SHA256 =
  '07bb6af9283d7544093969dc3c6bde434b977810ec568984ad02f67f0b2d0eca';
const AFTER_VIEW_SHA256 =
  'b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de';
const SHOTS = [
  {
    file: 'before-minesweeper-keyboard-help-desktop-1440x1000.png',
    png: { width: 1440, height: 1529 },
    bytes: 361005,
    sha256:
      '3374ebe02fcd4e3c7aa278adb1eb5f013754ee44f328e38f6bf11dd3809e9a53',
  },
  {
    file: 'before-minesweeper-keyboard-help-mobile-pixel7.png',
    png: { width: 1082, height: 5523 },
    bytes: 1084725,
    sha256:
      'a4938d8004edf52762e2266ecc327c88aadbf701b5cc70ddd2c76e1e5d10c01a',
  },
  {
    file: 'after-minesweeper-keyboard-help-desktop-1440x1000.png',
    png: { width: 1440, height: 2104 },
    bytes: 378853,
    sha256:
      '8dd4b2b2e4f0d1a11de1fcdcfffc74537193afd23778857beba1796ec73d9cb8',
  },
  {
    file: 'after-minesweeper-keyboard-help-mobile-pixel7.png',
    png: { width: 1082, height: 6880 },
    bytes: 1115066,
    sha256:
      'a681e29dc1e4c012db1feb7a915fe6182d993cffd0e8591c076efe27dd834c74',
  },
] as const;

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly assertions: {
    readonly statusReady: boolean;
    readonly noHorizontalOverflow: boolean;
    readonly legendCount: number;
    readonly pageErrors: number;
  };
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly captureCommand: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly viewSha256: string };
    readonly after: { readonly commit: string; readonly viewSha256: string };
  };
  readonly records: readonly CaptureRecord[];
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

describe('evidence/plan-1689/fix-0 evidence guard', () => {
  it('commits the expected files with the pinned product patch', () => {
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
  });

  it('pins report provenance, capture constants and the README recipe to the main-reachable baseline', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-1689/fix-0/capture.mjs',
    );
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      viewSha256: BEFORE_VIEW_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      viewSha256: AFTER_VIEW_SHA256,
    });
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(
      `const AFTER_PATCH = '${AFTER_PATCH}';`,
    );
    expect(captureSource).toContain('afterPatch: AFTER_PATCH');
    expect(captureSource).not.toContain(
      `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
  });

  it('keeps every committed PNG at its recorded dimensions, byte count and sha256', () => {
    expect(report.records).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(pngSize(bytes), `${shot.file} dimensions`).toEqual(shot.png);
      const row = report.records.find((record) => record.name === shot.file);
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row === undefined) {
        continue;
      }
      expect(row.png).toEqual(shot.png);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.assertions.pageErrors).toBe(0);
      expect(row.assertions.noHorizontalOverflow).toBe(true);
      expect(row.assertions.statusReady).toBe(true);
      expect(row.assertions.legendCount).toBe(
        row.phase === 'before' ? 0 : 3,
      );
    }
  });

  it('pins README reproduction commits and links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([AFTER_COMMIT]);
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
  }, PROVENANCE_PIN_TEST_TIMEOUT_MS);

  it.skipIf(
    process.platform === 'win32' ||
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status !== 'reachable' ||
      spawnSync('git', ['cat-file', '-e', `${AFTER_COMMIT}^{commit}`], {
        cwd: ROOT,
        stdio: 'ignore',
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status !== 0,
  )('applies after-product.patch to the pinned baseline and reproduces the After product tree', () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1689-'));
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
  }, ARCHIVE_REBUILD_TEST_TIMEOUT_MS);
});
