import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-2029');

const BASELINE_COMMIT = '6d626366e00b60a62e4c5dc9b9733e88d6c75aff';
// PR #2060 merged as the origin/main squash commit 215d04e5; its product tree
// digest equals the historical PR branch head 909e3285. Both reproduction pins
// must stay reachable from origin/main.
const AFTER_PRODUCT_COMMIT = '215d04e536776af67feeba41542d35a1c0f41196';
const HISTORICAL_AFTER_PRODUCT_COMMIT =
  '909e3285d6e6d3cf28b1430f29988bb1270011a7';
const BEFORE_PRODUCT_TREE_SHA256 =
  '688ac36da818808e58d824e52f9655c1139db2c699e268cb99554d992227f712';
const AFTER_PRODUCT_TREE_SHA256 =
  '9eaf3c6999bb89c751ffba07e76e83fdac211f97dc11c128d666681ca6de3c82';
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
  readonly rootDataMotion: string;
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
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly visibleVisualDifference: boolean;
}

interface Report {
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

/**
 * The independently pinned phase / condition contract from the README:
 * `settings.motion=system` + system `no-preference` stays `normal` everywhere;
 * system `reduce` is `reduced` on both trees; the in-app `reduce` preference
 * only starts working on the After tree.
 */
function expectedProbeState(phase: string, condition: string): string {
  if (condition === 'in-app-system-system-reduce') {
    return 'reduced';
  }
  if (phase === 'after' && condition === 'in-app-reduce-system-no-preference') {
    return 'reduced';
  }
  return 'normal';
}

/** `data-motion` follows the effective motion value on both trees. */
function expectedRootDataMotion(condition: string): string {
  return condition === 'in-app-system-system-no-preference' ? 'system' : 'reduce';
}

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
    expect(report.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(report.provenance.after.commit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.provenance.before.fileCount).toBe(180);
    expect(report.provenance.after.fileCount).toBe(180);
    expect(report.provenance.before.productTreeSha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(report.provenance.after.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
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
      expect(
        row.rootDataMotion,
        `${row.phase} ${row.page} ${row.condition} root data-motion`,
      ).toBe(expectedRootDataMotion(row.condition));
      expect(row.probes.length).toBeGreaterThan(0);
      const expectedState = expectedProbeState(row.phase, row.condition);
      for (const probe of row.probes) {
        expect(probe.pass, `${row.phase} ${row.page} ${row.condition} ${probe.key}`).toBe(
          true,
        );
        expect(
          probe.expectedState,
          `${row.phase} ${row.page} ${row.condition} ${probe.key} expected state`,
        ).toBe(expectedState);
        expect(
          probe.actualState,
          `${row.phase} ${row.page} ${row.condition} ${probe.key} actual state`,
        ).toBe(expectedState);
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
    const shots = new Map(report.screenshots.map((shot) => [shot.file, shot]));
    for (const scenario of report.comparison.scenarios) {
      const before = shots.get(scenario.beforeFile);
      const after = shots.get(scenario.afterFile);
      expect(before, `${scenario.scenario} before screenshot`).toBeDefined();
      expect(after, `${scenario.scenario} after screenshot`).toBeDefined();
      if (before === undefined || after === undefined) {
        throw new Error(`${scenario.scenario} 对比引用了不存在的截图`);
      }
      expect(scenario.beforeSha256).toBe(before.sha256);
      expect(scenario.afterSha256).toBe(after.sha256);
      expect(scenario.bytesIdentical).toBe(before.sha256 === after.sha256);
      expect(scenario.visibleVisualDifference).toBe(before.sha256 !== after.sha256);
    }
    expect([...comparisons.keys()].sort()).toEqual([
      'about',
      'minesweeper',
      'zhen-sha',
    ]);
    expect(comparisons.get('about')?.bytesIdentical).toBe(true);
    expect(comparisons.get('minesweeper')?.bytesIdentical).toBe(true);
    expect(comparisons.get('zhen-sha')?.bytesIdentical).toBe(false);
  });

  it('documents both fixed commits, the capture command and every scenario', () => {
    const readme = readFileSync(join(EVIDENCE_DIR, 'README.md'), 'utf8');
    const captureSource = readFileSync(join(EVIDENCE_DIR, 'capture.mjs'), 'utf8');
    expect(readme).toContain(BASELINE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(
      readme,
      'README keeps the historical PR branch head as provenance only',
    ).toContain(HISTORICAL_AFTER_PRODUCT_COMMIT);
    expect(
      readme,
      'historical PR branch head is not a git archive reproduction pin',
    ).not.toContain(`git archive ${HISTORICAL_AFTER_PRODUCT_COMMIT}`);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-2029/capture.mjs',
    );
    for (const file of PNG_FILES) {
      expect(readme).toContain(file);
    }
    expect(
      captureSource,
      'capture script pins AFTER_PRODUCT_COMMIT to the main-reachable squash commit',
    ).toContain(`const AFTER_PRODUCT_COMMIT = '${AFTER_PRODUCT_COMMIT}';`);
    expect(captureSource).not.toContain(
      `const AFTER_PRODUCT_COMMIT = '${HISTORICAL_AFTER_PRODUCT_COMMIT}';`,
    );
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BASELINE_COMMIT,
      AFTER_PRODUCT_COMMIT,
    ]);
    // Both the Before baseline and the main-reachable #2060 squash commit are
    // ancestors of origin/main, so a clean clone can expand either tree with
    // the documented git archive recipe. `unknown` (shallow / missing history)
    // is skipped; an unreachable pin throws inside the helper.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, 30_000);
});
