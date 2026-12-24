import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Structural guard for the 2048 hub-card controls-copy Before / After evidence
 * (Issue #1745).
 *
 * Both capture phases build fixed git-archive trees. The historical PR branch
 * commit c08b81f5 is no longer reachable from main after the squash merge;
 * e4678f2b is the main-reachable commit with the identical product tree and
 * evidence directory. This suite re-reads the committed PNG bytes, report
 * provenance and README reproduction pins, and fails when a pin or link becomes
 * unreachable from origin/main.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1745');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '29300ba8bb822916e6c3936f66427b6db3882e20';
const AFTER_COMMIT = 'e4678f2b45ba92b1732444b2c28899794e6312ac';
const HISTORICAL_AFTER_COMMIT =
  'c08b81f5c8dcdcc6d07c1ffafa9eb3028bb1d7a1';
const BEFORE_INDEX_SHA256 =
  'f989b5ce4f95299b4c799f0f758361e55a20dbf42b3ff3b3f751ab0e1de8aeed';
const AFTER_INDEX_SHA256 =
  '6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f';
const SHOTS = [
  {
    file: 'before-hub-2048-card-desktop-1440x1000.png',
    png: { width: 1440, height: 1000 },
    bytes: 510302,
    sha256:
      'fa794c0787e9216cd7481fce175055630ca125225c25b97ac3bfd0b72a061942',
  },
  {
    file: 'before-hub-2048-card-mobile-320x640.png',
    png: { width: 640, height: 1280 },
    bytes: 280108,
    sha256:
      '36763906bdb653a6414efe2dbcc3449da17f283f04ceec1cf72a27e5d0a12b9f',
  },
  {
    file: 'after-hub-2048-card-desktop-1440x1000.png',
    png: { width: 1440, height: 1000 },
    bytes: 508101,
    sha256:
      'b2d4cd9bc3db756047cb6aaa8f5a90d2e0eb80509c20d94275b6e0d6101c7d77',
  },
  {
    file: 'after-hub-2048-card-mobile-320x640.png',
    png: { width: 640, height: 1280 },
    bytes: 263852,
    sha256:
      '5b815c3ed03e61543bf11d1d129bf8eb864985d4bc092c8e3b4826ca406b5674',
  },
] as const;

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly assertions: {
    readonly cardVisible: boolean;
    readonly cardFullyInViewport: boolean;
    readonly controlsBefore: boolean;
    readonly controlsAfter: boolean;
    readonly noHorizontalOverflow: boolean;
    readonly pageErrors: number;
  };
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly indexSha256: string };
    readonly after: { readonly commit: string; readonly indexSha256: string };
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

describe('evidence/plan-1745 evidence guard', () => {
  it('commits the expected README, capture script, report and PNG inventory', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...SHOTS.map((shot) => shot.file)].sort(),
    );
    for (const shot of SHOTS) {
      expect(existsSync(join(EVIDENCE_DIR, shot.file))).toBe(true);
    }
  });

  it('pins report provenance, capture constants and README to the main-reachable commit', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-1745/capture.mjs',
    );
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      indexSha256: BEFORE_INDEX_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      indexSha256: AFTER_INDEX_SHA256,
    });
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(BEFORE_INDEX_SHA256);
    expect(captureSource).toContain(AFTER_INDEX_SHA256);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).not.toContain(HISTORICAL_AFTER_COMMIT.slice(0, 8));
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(`git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1745-after`);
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
      expect(row.assertions.cardVisible).toBe(true);
      expect(row.assertions.cardFullyInViewport).toBe(true);
      expect(row.assertions.noHorizontalOverflow).toBe(true);
      expect(row.assertions.controlsBefore).toBe(row.phase === 'before');
      expect(row.assertions.controlsAfter).toBe(row.phase === 'after');
    }
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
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
    for (const ref of new Set(linkRefs)) {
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
});
