import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Structural guard for the Snake and Tetris resume Before / After evidence
 * (Issue #1568 / t1 and t2).
 *
 * Both lanes capture two fixed git-archive product trees. The historical PR
 * branch commit 80b9fd3a is no longer reachable from main after the squash
 * merge; 6ce0ee31 is the main-reachable commit with the identical product
 * tree and evidence directory. This suite re-reads the committed PNGs, report
 * provenance and README reproduction pins, and fails when a pin or evidence
 * link becomes unreachable from origin/main.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = '6ce0ee318c9a6394ec8fd74f392f39913a1a6a32';
const HISTORICAL_AFTER_COMMIT = '80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687';
const HISTORICAL_EVIDENCE_COMMIT = '339b38735840113b4fa73afa4a179919014ae34b';

const LANES = [
  {
    label: 'snake-resume',
    dir: 'evidence/plan-1568/snake-resume',
    subtask: 't1',
    pngPrefix: 'snake-resume',
    expectedPngs: [
      'before-snake-resume-1440x1000.png',
      'before-snake-resume-320x640.png',
      'after-snake-resume-1440x1000.png',
      'after-snake-resume-320x640.png',
    ],
  },
  {
    label: 't2-tetris',
    dir: 'evidence/plan-1568/t2-tetris',
    subtask: 't2',
    pngPrefix: 'tetris-resume',
    expectedPngs: [
      'before-tetris-resume-1440x1000.png',
      'before-tetris-resume-320x640.png',
      'after-tetris-resume-1440x1000.png',
      'after-tetris-resume-320x640.png',
    ],
  },
] as const;

interface CaptureRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly png?: { readonly width: number; readonly height: number };
  readonly width?: number;
  readonly height?: number;
}

interface CaptureReport {
  readonly script: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: Record<
    'before' | 'after',
    { readonly commit: string; readonly short: string }
  >;
  readonly captures: readonly CaptureRow[];
}

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function readLane(lane: (typeof LANES)[number]) {
  const evidenceDir = join(ROOT, lane.dir);
  const readme = readFileSync(join(evidenceDir, 'README.md'), 'utf8');
  const captureSource = readFileSync(join(evidenceDir, 'capture.mjs'), 'utf8');
  const report = JSON.parse(
    readFileSync(join(evidenceDir, 'capture-report.json'), 'utf8'),
  ) as CaptureReport;
  return { evidenceDir, readme, captureSource, report };
}

describe('evidence/plan-1568 resume evidence guard', () => {
  for (const lane of LANES) {
    describe(lane.label, () => {
      const { evidenceDir, readme, captureSource, report } = readLane(lane);

      it('commits the expected README, capture script, report and PNG inventory', () => {
        const files = readdirSync(evidenceDir).sort();
        expect(files).toEqual(
          [
            'README.md',
            'capture-report.json',
            'capture.mjs',
            ...lane.expectedPngs,
          ].sort(),
        );
        for (const png of lane.expectedPngs) {
          expect(existsSync(join(evidenceDir, png)), `missing ${png}`).toBe(
            true,
          );
        }
      });

      it('keeps the capture report pinned to the main-reachable product commit', () => {
        expect(report.subtask).toBe(lane.subtask);
        expect(report.captureCommand).toBe(
          `npm run screenshots:container -- ${lane.dir}/capture.mjs`,
        );
        expect(report.baselineCommit).toBe(BEFORE_COMMIT);
        expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
        expect(report.afterCommit).toBe(AFTER_COMMIT);
        expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
        expect(report.provenance.before.commit).toBe(BEFORE_COMMIT);
        expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
        expect(report.provenance.before.short).toBe(BEFORE_COMMIT.slice(0, 8));
        expect(report.provenance.after.short).toBe(AFTER_COMMIT.slice(0, 8));
        expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
        expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
        expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
        expect(captureSource).not.toContain(HISTORICAL_EVIDENCE_COMMIT);
      });

      it('matches every committed PNG dimension, byte count and sha256 to the report', () => {
        expect(report.captures).toHaveLength(lane.expectedPngs.length);
        const seen = new Set<string>();
        for (const row of report.captures) {
          const file = basename(row.file);
          expect(lane.expectedPngs, `unexpected PNG ${file}`).toContain(file);
          seen.add(file);
          const bytes = readFileSync(join(evidenceDir, file));
          expect(bytes.length, `${file} byte count`).toBe(row.bytes);
          expect(
            createHash('sha256').update(bytes).digest('hex'),
            `${file} sha256`,
          ).toBe(row.sha256);
          const actual = pngSize(bytes);
          const expected = row.png ?? {
            width: row.width ?? -1,
            height: row.height ?? -1,
          };
          expect(actual, `${file} dimensions`).toEqual(expected);
        }
        expect([...seen].sort()).toEqual([...lane.expectedPngs].sort());
      });

      it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
        const pins = extractEvidenceReproPins(readme);
        expect(pins.map((pin) => pin.commit)).toEqual([
          BEFORE_COMMIT,
          AFTER_COMMIT,
        ]);
        expect(readme).toContain(AFTER_COMMIT);
        expect(readme).toContain(AFTER_COMMIT.slice(0, 8));
        expect(readme).not.toContain(HISTORICAL_AFTER_COMMIT);
        expect(readme).not.toContain(HISTORICAL_AFTER_COMMIT.slice(0, 8));
        expect(readme).not.toContain(HISTORICAL_EVIDENCE_COMMIT);
        expect(readme).not.toContain(HISTORICAL_EVIDENCE_COMMIT.slice(0, 8));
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
        expect(linkRefs.length).toBeGreaterThan(0);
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
            existsSync(resolve(evidenceDir, path)),
            `README link ${target}`,
          ).toBe(true);
        }
      }, 20_000);
    });
  }
});
