import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the 2048 terminal overlay Before / After evidence line
 * (Issue #1472 t1, PR #1471). It pins the PNG inventory, PNG geometry, byte
 * counts and sha256s, the Before / After product-tree provenance, the README
 * links and recapture command, and the report assertions that make the fix
 * falsifiable: Before 861x800 / 1024x768 / 1440x1000 clips without scrolling;
 * After keeps those overlays in-stage and scrollable, keeps the desktop
 * sidebar restart button hit-testable, and keeps the fixed viewport layer on
 * narrow / short viewports.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1472-t1');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const DOCS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BASELINE_COMMIT = 'ba82b0f4802a8f6ea3b0140f5741535a76c015d7';
const BASELINE_SHORT = 'ba82b0f4';
const AFTER_COMMIT = 'b6d2de3d6db04f1e3a2b6d2619da2b902d64d7b5';
const AFTER_SHORT = 'b6d2de3d';
const BEFORE_PRODUCT_TREE_SHA256 =
  'd3924349a826a86fc1f2a7641e5cb4846c03eb46040e8a0d5945d9867ce6c6cf';
const AFTER_PRODUCT_TREE_SHA256 =
  '3db4203e0251121f40f5d38c69f7be41d7f1a0bf5d3167a611896aeae3cb913d';

interface AssertionRecord {
  readonly name: string;
  readonly pass: boolean;
}

interface ReportSummary {
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly fixedExpected: boolean;
  readonly assertions: readonly AssertionRecord[];
}

interface ReportRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly state: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly issue: number;
  readonly subtask: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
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
    readonly workingTree: {
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
  };
  readonly scenario: {
    readonly viewports: readonly string[];
  };
  readonly viewports: readonly ReportSummary[];
  readonly rows: readonly ReportRow[];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const docsReadme = readFileSync(DOCS_README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

const requiredViewports = [
  '1440x1000',
  '1280x720',
  '1024x768',
  '861x800',
  '768x640',
  '667x375',
  '320x640',
];

function summaryFor(
  phase: 'before' | 'after',
  viewport: string,
): ReportSummary {
  const match = report.viewports.find(
    (entry) => entry.phase === phase && entry.viewport === viewport,
  );
  if (match === undefined) {
    throw new Error(`missing summary for ${phase} ${viewport}`);
  }
  return match;
}

function assertionPass(summary: ReportSummary, name: string): boolean {
  const assertion = summary.assertions.find((entry) => entry.name === name);
  if (assertion === undefined) {
    throw new Error(`missing assertion "${name}" for ${summary.phase} ${summary.viewport}`);
  }
  return assertion.pass;
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function relativeLinks(text: string): string[] {
  return [...text.matchAll(/\]\(([^)]+)\)/g)]
    .map((match) => match[1] ?? '')
    .filter((target) => target !== '' && !/^(?:https?:|mailto:|#)/.test(target))
    .map((target) => (target.split('#')[0] ?? '').replace(/^\.\//, ''))
    .filter((target) => target !== '');
}

describe('2048 terminal overlay Before / After evidence (Issue #1472 t1)', () => {
  it('pins the before / after revisions, provenance digests and recapture command', () => {
    expect(report.issue).toBe(1472);
    expect(report.subtask).toBe('t1');
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.baselineShort).toBe(BASELINE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(report.provenance.before.productTreeSha256).toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(report.provenance.after.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(report.provenance.workingTree.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    // The committed evidence / docs / guard test must not change the product
    // tree the After screenshots were taken from.
    const current = computeProductTreeDigest(ROOT);
    expect(current.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(Object.keys(current.files).length).toBe(report.provenance.after.fileCount);
    expect(report.captureCommand).toBe(
      `npm run screenshots:container -- evidence/plan-1472-t1/capture.mjs --after-commit ${AFTER_COMMIT}`,
    );
    expect(captureSource).toContain(`'${BASELINE_COMMIT}'`);
    expect(captureSource).toContain(`'${BEFORE_PRODUCT_TREE_SHA256}'`);
    expect(captureSource).toContain('evidence/plan-1472-t1/capture.mjs');
  });

  it('covers every required viewport and keeps the Before / After PNG inventory exact', () => {
    expect(report.scenario.viewports).toEqual(requiredViewports);
    expect(report.viewports).toHaveLength(requiredViewports.length * 2);
    for (const viewport of requiredViewports) {
      expect(summaryFor('before', viewport).fixedExpected).toBe(
        viewport === '320x640' ||
          viewport === '667x375' ||
          viewport === '768x640' ||
          viewport === '1280x720',
      );
      expect(summaryFor('after', viewport).fixedExpected).toBe(
        summaryFor('before', viewport).fixedExpected,
      );
    }
    // 7 Before + 7 After viewport shots + 2 After scrolled-bottom shots.
    expect(report.rows).toHaveLength(16);
    const files = report.rows.map((row) => row.file);
    expect(new Set(files).size).toBe(files.length);
    const expectedFiles = requiredViewports.flatMap((viewport) => [
      `before-2048-gameover-${viewport}.png`,
      `after-2048-gameover-${viewport}.png`,
    ]);
    expectedFiles.push(
      'after-2048-gameover-1024x768-scrolled-bottom.png',
      'after-2048-gameover-861x800-scrolled-bottom.png',
    );
    expect([...files].sort()).toEqual([...expectedFiles].sort());
    const actualPngs = readdirSync(EVIDENCE_DIR)
      .filter((name) => name.endsWith('.png'))
      .sort();
    expect(actualPngs).toEqual([...expectedFiles].sort());
  });

  it('matches every PNG dimension, byte count and sha256 to the committed bytes', () => {
    for (const row of report.rows) {
      expect(['before', 'after']).toContain(row.phase);
      expect(requiredViewports).toContain(row.viewport);
      const path = join(EVIDENCE_DIR, row.file);
      expect(existsSync(path), `${row.file} missing`).toBe(true);
      const bytes = readFileSync(path);
      expect(pngSize(bytes), `${row.file} PNG size`).toEqual(row.png);
      expect(statSync(path).size, `${row.file} byte count`).toBe(row.bytes);
      expect(bytes.length, `${row.file} byte count`).toBe(row.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${row.file} sha256`,
      ).toBe(row.sha256);
      expect(row.png.width).toBe(Number(row.viewport.split('x')[0]));
      expect(row.png.height).toBe(Number(row.viewport.split('x')[1]));
    }
  });

  it('records the falsifiable Before clipping and After scroll / sidebar assertions', () => {
    for (const summary of report.viewports) {
      for (const assertion of summary.assertions) {
        expect(
          assertion.pass,
          `${summary.phase} ${summary.viewport} ${assertion.name}`,
        ).toBe(true);
      }
    }
    for (const viewport of ['861x800', '1024x768', '1440x1000']) {
      expect(
        assertionPass(summaryFor('before', viewport), 'baseline-clips-without-scroll'),
      ).toBe(true);
      const after = summaryFor('after', viewport);
      expect(assertionPass(after, 'in-stage-at-wide-tall')).toBe(true);
      expect(assertionPass(after, 'sidebar-restart-not-covered')).toBe(true);
      expect(assertionPass(after, 'card-scroll-reveals-bottom')).toBe(true);
      expect(after.fixedExpected).toBe(false);
    }
    for (const viewport of ['320x640', '667x375', '768x640', '1280x720']) {
      const after = summaryFor('after', viewport);
      expect(after.fixedExpected).toBe(true);
      expect(assertionPass(after, 'fixed-at-narrow-short')).toBe(true);
      expect(assertionPass(after, 'card-top-visible-at-top')).toBe(true);
    }
  });

  it('keeps the evidence README links, revision labels, PNG table and recapture command in sync', () => {
    expect(readme).toContain(BASELINE_COMMIT);
    expect(readme).toContain(BASELINE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain(
      `npm run screenshots:container -- evidence/plan-1472-t1/capture.mjs \\\n  --after-commit ${AFTER_COMMIT}`,
    );
    expect(readme).toContain('capture-report.json');
    const links = relativeLinks(readme);
    for (const link of links) {
      expect(existsSync(resolve(EVIDENCE_DIR, link)), `missing link ${link}`).toBe(true);
    }
    for (const row of report.rows) {
      expect(links, `${row.file} not linked from README`).toContain(row.file);
      expect(readme).toContain(`\`${row.file}\``);
      expect(readme).toContain(`\`${row.sha256}\``);
      expect(readme).toContain(`| ${row.bytes} |`);
    }
  });

  it('indexes the evidence line from docs/screenshots/README.md without copying PNGs there', () => {
    const marker = '\n## 2048 终局结算遮罩 Before/After 来源（Issue #1472 / 子任务 t1）\n';
    const start = docsReadme.indexOf(marker);
    expect(start, 'docs/screenshots/README.md index section missing').toBeGreaterThan(-1);
    const end = docsReadme.indexOf('\n## ', start + 1);
    const section = docsReadme.slice(start + 1, end === -1 ? undefined : end);
    expect(section).toContain('[`evidence/plan-1472-t1/`](../../evidence/plan-1472-t1/README.md)');
    expect(section).toContain(BASELINE_COMMIT);
    expect(section).toContain(AFTER_COMMIT);
    expect(section).toContain('tests/unit/evidence-plan-1472-t1.test.ts');
    expect(section).toContain('capture-report.json');
    expect(section).toContain('16 张 PNG');
    // The evidence PNGs stay under evidence/; only the existing docs
    // screenshots inventory lives in docs/screenshots/.
    expect(section).not.toMatch(/[`(]after-2048-gameover-/);
    expect(existsSync(resolve(ROOT, 'docs', 'screenshots', 'after-2048-gameover-1440x1000.png'))).toBe(false);
  });
});
