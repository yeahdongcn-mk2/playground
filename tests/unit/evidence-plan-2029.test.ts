import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-2029');

const BASELINE_COMMIT = '6d626366e00b60a62e4c5dc9b9733e88d6c75aff';
const AFTER_PRODUCT_COMMIT = '909e3285d6e6d3cf28b1430f29988bb1270011a7';
const PAGE_IDS = ['about', 'achievements', 'ghosts', 'minesweeper', 'zhen-sha'];
const CONDITION_IDS = [
  'in-app-reduce-system-no-preference',
  'in-app-system-system-no-preference',
  'in-app-system-system-reduce',
];
const PNG_FILES = [
  'before-about-1440x1000.png',
  'after-about-1440x1000.png',
  'before-minesweeper-1440x1000.png',
  'after-minesweeper-1440x1000.png',
  'before-zhen-sha-1440x1000.png',
  'after-zhen-sha-1440x1000.png',
];

interface Probe {
  readonly key: string;
  readonly expectedState: string | null;
  readonly actualState: string | null;
  readonly pass: boolean;
}

interface MatrixRow {
  readonly phase: string;
  readonly page: string;
  readonly condition: string;
  readonly probes: readonly Probe[];
  readonly assertions: readonly { readonly pass: boolean }[];
}

interface Screenshot {
  readonly file: string;
  readonly phase: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly assertions: readonly { readonly pass: boolean }[];
}

interface Comparison {
  readonly scenario: string;
  readonly bytesIdentical: boolean;
}

interface Report {
  readonly baselineCommit: string;
  readonly afterProductCommit: string;
  readonly provenance: {
    readonly before: { readonly productTreeSha256: string; readonly fileCount: number };
    readonly after: { readonly productTreeSha256: string; readonly fileCount: number };
  };
  readonly matrix: readonly MatrixRow[];
  readonly screenshots: readonly Screenshot[];
  readonly comparison: {
    readonly scenarios: readonly Comparison[];
  };
  readonly assertions: readonly { readonly pass: boolean }[];
}

const report = JSON.parse(
  readFileSync(join(EVIDENCE_DIR, 'capture-report.json'), 'utf8'),
) as Report;

describe('evidence/plan-2029 reduced-motion CSS Before / After evidence', () => {
  it('keeps exactly the documented evidence files', () => {
    const files = readdirSync(EVIDENCE_DIR).sort();
    expect(files).toEqual(
      [
        'README.md',
        'capture.mjs',
        'capture-report.json',
        ...PNG_FILES,
      ].sort(),
    );
  });

  it('pins the Before / After product trees and all assertions pass', () => {
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.provenance.before.fileCount).toBe(180);
    expect(report.provenance.after.fileCount).toBe(180);
    expect(report.provenance.before.productTreeSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report.provenance.after.productTreeSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report.provenance.before.productTreeSha256).not.toBe(
      report.provenance.after.productTreeSha256,
    );
    expect(report.assertions.length).toBeGreaterThan(0);
    expect(report.assertions.every((assertion) => assertion.pass)).toBe(true);
  });

  it('records all Before / After page and motion-condition rows with passing probes', () => {
    expect(report.matrix).toHaveLength(
      2 * PAGE_IDS.length * CONDITION_IDS.length,
    );
    const seen = new Set<string>();
    for (const row of report.matrix) {
      expect(['before', 'after']).toContain(row.phase);
      expect(PAGE_IDS).toContain(row.page);
      expect(CONDITION_IDS).toContain(row.condition);
      expect(row.probes.length).toBeGreaterThan(0);
      for (const probe of row.probes) {
        expect(probe.pass, `${row.phase} ${row.page} ${row.condition} ${probe.key}`).toBe(
          true,
        );
        expect(probe.actualState).toBe(probe.expectedState);
      }
      expect(row.assertions.every((assertion) => assertion.pass)).toBe(true);
      seen.add(`${row.phase}:${row.page}:${row.condition}`);
    }
    expect(seen.size).toBe(report.matrix.length);
  });

  it('ties every screenshot to its PNG bytes and keeps the static pairs identical', () => {
    expect(report.screenshots).toHaveLength(PNG_FILES.length);
    for (const shot of report.screenshots) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))).toBe(
        true,
      );
      expect(bytes.readUInt32BE(16)).toBe(1440);
      expect(bytes.readUInt32BE(20)).toBe(1000);
      expect(bytes.length).toBe(shot.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(shot.png).toEqual({ width: 1440, height: 1000 });
      expect(shot.assertions.every((assertion) => assertion.pass)).toBe(true);
    }

    const comparisons = new Map(
      report.comparison.scenarios.map((scenario) => [scenario.scenario, scenario]),
    );
    expect(comparisons.get('about')?.bytesIdentical).toBe(true);
    expect(comparisons.get('minesweeper')?.bytesIdentical).toBe(true);
    expect(comparisons.get('zhen-sha')?.bytesIdentical).toBe(false);
  });

  it('documents both fixed commits, the capture command and every scenario', () => {
    const readme = readFileSync(join(EVIDENCE_DIR, 'README.md'), 'utf8');
    expect(readme).toContain(BASELINE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-2029/capture.mjs',
    );
    for (const file of PNG_FILES) {
      expect(readme).toContain(file);
    }
  });
});
