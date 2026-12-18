import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  digestProductTreeFiles,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

const EVIDENCE_DIR = join(process.cwd(), 'evidence', 'plan-1446-t3');
const README = readFileSync(join(EVIDENCE_DIR, 'README.md'), 'utf8');
const CAPTURE_SCRIPT = readFileSync(
  join(EVIDENCE_DIR, 'capture.mjs'),
  'utf8',
);

const BEFORE_COMMIT = 'df15daf31bccac31b871c3d913b68b01f1eba09e';
const BEFORE_SHORT = 'df15daf3';
const AFTER_COMMIT = 'c664a5c8169ade842e543c287e88f95e93fdbdca';
const AFTER_SHORT = 'c664a5c8';
const BEFORE_CSS_SHA256 =
  '940adb6e8bde113b0d56fd6d39db23f70d951669c5f275b03e564ad392eecd99';
const AFTER_CSS_SHA256 =
  '1468fcf177c36afd4776eef0334aecf82bfb2cfb90f9d911e111e304067c4e61';
const BEFORE_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
const AFTER_PRODUCT_TREE_SHA256 =
  '4551cbf54c6306c28e8db4f81d56c7cf0bd7273eb44038bd7b7e3ebbdaebdf16';
const REQUIRED_VIEWPORTS = [
  '768x640',
  '667x375',
  '1280x720',
  '1024x768',
  '861x800',
  '320x640',
  '844x390',
] as const;
const SCROLLED_FILE = 'after-667x375-scrolled.png';
const REQUIRED_AFTER_ASSERTIONS = [
  'after-fixed-layer',
  'after-overlay-z-index',
  'after-stage-above-header',
  'after-card-within-overlay-width',
  'after-no-horizontal-overflow',
] as const;

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Capture {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly viewportPx: { readonly width: number; readonly height: number };
  readonly scrolled: boolean;
  readonly engine: string;
  readonly theme: string;
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly tetrisCssSha256: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: Provenance;
    readonly after: Provenance;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly captures: readonly Capture[];
}

const report = JSON.parse(
  readFileSync(join(EVIDENCE_DIR, 'capture-report.json'), 'utf8'),
) as CaptureReport;

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function expectedProvenance(
  commit: string,
  short: string,
  cssSha256: string,
  treeSha256: string,
  manifest: string,
): Provenance {
  return {
    commit,
    short,
    tetrisCssSha256: cssSha256,
    productTreeSha256: treeSha256,
    fileCount: 161,
    manifest: `evidence/plan-1446-t3/${manifest}`,
  };
}

describe('evidence-plan-1446-t3', () => {
  it('pins the baseline, after revision and product-tree provenance', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance.before).toEqual(
      expectedProvenance(
        BEFORE_COMMIT,
        BEFORE_SHORT,
        BEFORE_CSS_SHA256,
        BEFORE_PRODUCT_TREE_SHA256,
        'before-product-tree.json',
      ),
    );
    expect(report.provenance.after).toEqual(
      expectedProvenance(
        AFTER_COMMIT,
        AFTER_SHORT,
        AFTER_CSS_SHA256,
        AFTER_PRODUCT_TREE_SHA256,
        'after-product-tree.json',
      ),
    );
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });

    for (const phase of ['before', 'after'] as const) {
      const provenance = report.provenance[phase];
      const manifest = readProductTreeManifest(
        join(process.cwd(), provenance.manifest),
        {
          expectedCommit: provenance.commit,
          expectedSha256: provenance.productTreeSha256,
        },
      );
      expect(manifest.productTreeSha256).toBe(provenance.productTreeSha256);
      expect(Object.keys(manifest.files).length).toBe(provenance.fileCount);
      expect(digestProductTreeFiles(manifest.files)).toBe(
        provenance.productTreeSha256,
      );
    }
  });

  it('captures every required viewport with verified PNGs and assertions', () => {
    expect(report.captures).toHaveLength(15);
    expect(new Set(report.captures.map((capture) => capture.file)).size).toBe(
      report.captures.length,
    );
    const files = new Set(report.captures.map((capture) => capture.file));
    for (const viewport of REQUIRED_VIEWPORTS) {
      expect(files.has(`before-${viewport}.png`)).toBe(true);
      expect(files.has(`after-${viewport}.png`)).toBe(true);
    }
    expect(files.has(SCROLLED_FILE)).toBe(true);

    for (const capture of report.captures) {
      expect(capture.file.startsWith(`${capture.phase}-`)).toBe(true);
      expect(REQUIRED_VIEWPORTS).toContain(capture.viewport);
      expect(capture.viewportPx).toEqual({
        width: Number(capture.viewport.split('x')[0]),
        height: Number(capture.viewport.split('x')[1]),
      });
      expect(capture.engine).toBe('chromium');
      expect(capture.theme).toBe('dark');
      expect(capture.dpr).toBe(1);
      expect(capture.assertions.length).toBeGreaterThan(0);
      expect(capture.assertions.every((assertion) => assertion.pass)).toBe(
        true,
      );

      const bytes = readFileSync(join(EVIDENCE_DIR, capture.file));
      expect(bytes.length).toBe(capture.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        capture.sha256,
      );
      expect(pngSize(bytes)).toEqual(capture.viewportPx);
      expect(capture.png).toEqual(capture.viewportPx);

      const names = capture.assertions.map((assertion) => assertion.name);
      if (capture.phase === 'after') {
        if (!capture.scrolled) {
          for (const name of REQUIRED_AFTER_ASSERTIONS) {
            expect(names).toContain(name);
          }
          expect(
            names.some((name) => name.startsWith('after-reachable:')),
          ).toBe(true);
        }
      } else {
        const baselineAssertion = capture.viewportPx.width <= 860 ||
          capture.viewportPx.height <= 720
          ? 'baseline-fixed-layer'
          : 'baseline-in-stage-overlay';
        expect(names).toContain(baselineAssertion);
      }
    }
  });

  it('documents the same pinned numbers and files it reports', () => {
    for (const value of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_CSS_SHA256,
      AFTER_CSS_SHA256,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      'before-product-tree.json',
      'after-product-tree.json',
    ]) {
      expect(README).toContain(value);
      expect(CAPTURE_SCRIPT).toContain(value);
    }
    for (const capture of report.captures) {
      expect(README).toContain(`./${capture.file}`);
    }
    for (const viewport of REQUIRED_VIEWPORTS) {
      expect(README).toContain(viewport.replace('x', '×'));
    }
  });
});
